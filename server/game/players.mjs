// Joueurs : connexion (session), partie de visiteur, compte envoyé au jeu, jetons, récompenses, apparence, mots de passe.
import crypto from 'node:crypto';
import { BASE, etwinCfg } from '../config.mjs';
import { fail } from '../core/context.mjs';
import { jdec, jenc, int, bool, isObj, vals, ts, trim, mbSubstr, time, parisTz } from '../core/values.mjs';
import { REWARDS, CHAT_COLORS, rewardPts, LOOK_COLORS, LOOK_HATS, LOOK_PATS, LOOK_EQUIP } from './constants.mjs';
import { rewardsList, gameCfg } from './settings.mjs';
import { rentalsFor } from './zones.mjs';
import { invGet, invOut, foundGet, discoveredGet, energyPower, dtcLeftZone } from './anticheat.mjs';

// ------------------------------------------------------------------ session
// joueur connecté (ou null) ; un joueur banni, ou dont le mot de passe a changé depuis (players.sess_ver), est déconnecté
export async function me(ctx) {
	if (ctx.meDone) return ctx.mePlayer;
	ctx.meDone = true;
	const s = await ctx.session();
	let p = null;
	if (bool(s.get('pid'))) {
		p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [int(s.get('pid'))]);
		if (p && (p.banned || int(s.get('sv') ?? 0) !== int(p.sess_ver))) { s.clear(); p = null; }
		// jeton d'accès personnel (core/pat.mjs) d'un compte administrateur : refusé. Ses droits (béton, kubes de tout le monde,
		// modération, inventaire tenu par le jeu, pas d'anti-triche…) ne passent pas par un jeton qu'on peut perdre ou se faire voler
		if (p && ctx.pat && p.is_admin) fail('Un compte administrateur ne joue pas avec un jeton d\'accès : passez par le site.', 403, { code: 'site_only' });
	}
	return ctx.mePlayer = p;
}
// connecte cette session au joueur (nouvel identifiant de session : un identifiant connu avant ne sert plus à rien)
export async function logIn(ctx, p) {
	const s = await ctx.session();
	s.regenerate();
	s.set('pid', int(p.id));
	s.set('sv', int(p.sess_ver ?? 0));
}
export async function needMe(ctx) {
	const p = await me(ctx);
	if (!p) fail('Vous devez être connecté.', 401);
	// avec Eternaltwin, une partie de visiteur ne joue plus : elle doit d'abord être reliée à un compte Eternaltwin
	if (p.is_guest && etwinCfg()) fail('Reliez votre partie de visiteur à votre compte Eternaltwin pour continuer à jouer.', 403);
	p._acTest = await acTestOn(ctx, p);
	return p;
}
// admin en test de l'anti-triche (option « Anti-triche sur moi » du jeu, action ac_test, gardée dans la session) : ses déplacements,
// sa portée et sa cadence sont contrôlés comme ceux d'un joueur, temps réel compris (jeton sans « admin »). Noté dans me._acTest.
export async function acTestOn(ctx, p) { return !!p.is_admin && !!(await ctx.session()).get('ac_test'); }
// compte complet (pas un visiteur) : écrire dans le chat, le forum, enregistrer des photos
export async function needMember(ctx, why) {
	const p = await needMe(ctx);
	if (p.is_guest) fail('Créez votre compte (gratuit, votre partie est conservée) pour ' + why, 403, { code: 'guest' });
	return p;
}
export async function needAdmin(ctx) {
	const p = await needMe(ctx);
	if (!p.is_admin) fail('Réservé aux administrateurs.', 403);
	return p;
}
// joueur relu sous son verrou : les requêtes envoyées en même temps pour un même compte (deux onglets, deux connexions) passent
// l'une après l'autre et voient l'état à jour (sinon : kube posé deux fois, jetons doublés, récompense payée deux fois…)
export async function lockMe(ctx, p) {
	await lockPlayer(ctx, p.id);
	const r = await ctx.db.one('SELECT * FROM players WHERE id = ?', [p.id]);
	if (r) r._acTest = await acTestOn(ctx, r);
	return r;
}
// le verrou seul, sans relire le joueur
export async function lockPlayer(ctx, id) {
	if (!(await ctx.lock('kube_p' + id))) fail('Serveur occupé : réessayez dans un instant.', 503);
}
// monde partagé : deux joueurs qui prennent le même kube au même instant ne le gagnent plus tous les deux
export async function lockWorld(ctx) {
	if (!(await ctx.lock('kube_world'))) fail('Serveur occupé : réessayez dans un instant.', 503);
}
// anti-spam des messages (forum, forum de zone, commentaires) : un message toutes les sec secondes par joueur, vérifié en base,
// sous le verrou du joueur (sinon dix messages envoyés au même instant passaient tous)
export async function throttle(ctx, me, table, sec = 15) {
	if (me.is_admin) return;
	await lockPlayer(ctx, me.id);
	const last = ts(await ctx.db.val(`SELECT MAX(created_at) FROM ${table} WHERE player_id = ?`, [me.id]));
	if (last !== null && Math.floor(Date.now() / 1000) - Math.floor(last / 1000) < sec) fail('Doucement ! Attendez quelques secondes avant d\'écrire à nouveau.', 429);
}

// ------------------------------------------------------------------ mots de passe (bcrypt, dans des threads à part)
export { hashPassword, verifyPassword } from '../core/passwords.mjs';
// essais limités : 10 échecs en 15 minutes par connexion, 30 par pseudo (sinon n'importe qui bloquait le compte d'un autre). Un essai à
// la fois par connexion et par pseudo, jusqu'à la fin de la requête : envoyés au même instant, ils passaient tous avant d'être comptés
export async function loginLimit(ctx, pseudo) {
	const one = async name => { if (!(await ctx.lock(name))) fail('Serveur occupé : réessayez dans un instant.', 503); };
	const much = () => fail('Trop d\'essais : réessayez dans un quart d\'heure.', 429);
	await one('kube_login_ip ' + ctx.ip);
	if (await ctx.db.val("SELECT COUNT(*) FROM login_fails WHERE ip = ? AND at > CURRENT_TIMESTAMP - INTERVAL '15' MINUTE", [ctx.ip]) >= 10) much();
	await one('kube_login_nom ' + pseudo.toLowerCase());
	if (await ctx.db.val("SELECT COUNT(*) FROM login_fails WHERE LOWER(pseudo) = LOWER(?) AND at > CURRENT_TIMESTAMP - INTERVAL '15' MINUTE", [pseudo]) >= 30) much();
}
// création de comptes : une à la fois par connexion (la limite par heure se compte en base)
export async function lockSignup(ctx) {
	if (!(await ctx.lock('kube_signup ' + ctx.ip))) fail('Serveur occupé : réessayez dans un instant.', 503);
}
// compte sans mot de passe utilisable (créé par Eternaltwin, ou visiteur) : aucune chaîne ne lui correspond
export const NO_PASSWORD = '!';

// ------------------------------------------------------------------ clé de reprise d'une partie de visiteur
// Un visiteur n'a pas de mot de passe : sa partie est liée à ce navigateur par un cookie KUBEGUEST = "<id>.<64 hex>" (256 bits),
// illisible par le JavaScript de la page. Le serveur ne garde que son empreinte SHA-256 (players.guest_key) et la compare en temps
// constant. Elle sert à relier la partie à un compte Eternaltwin (bouton « Relier ma partie »), et disparaît alors.
const GUEST_COOKIE = 'KUBEGUEST';
const guestOpts = ctx => ({ path: BASE, httpOnly: true, sameSite: 'lax', secure: ctx.secure, maxAge: 365 * 86400 * 1000 });
export async function guestCookieIssue(ctx, id) {
	const token = crypto.randomBytes(32).toString('hex');
	await ctx.db.q('UPDATE players SET guest_key = ? WHERE id = ? AND is_guest = 1', [crypto.createHash('sha256').update(token).digest('hex'), id]);
	ctx.setCookie(GUEST_COOKIE, `${id}.${token}`, guestOpts(ctx));
}
// le visiteur de ce navigateur (ou null) : clé valable, compte toujours visiteur et pas banni
export async function guestCookiePlayer(ctx) {
	const m = /^(\d{1,10})\.([0-9a-f]{64})$/.exec(String(ctx.cookie(GUEST_COOKIE) ?? ''));
	if (!m) return null;
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ? AND is_guest = 1 AND banned = 0', [int(m[1])]);
	if (!p || !p.guest_key) return null;
	const a = Buffer.from(p.guest_key), b = Buffer.from(crypto.createHash('sha256').update(m[2]).digest('hex'));
	return a.length === b.length && crypto.timingSafeEqual(a, b) ? p : null;
}
export function guestCookieClear(ctx) { if (ctx.cookie(GUEST_COOKIE) !== undefined) ctx.setCookie(GUEST_COOKIE, null, guestOpts(ctx)); }

// ------------------------------------------------------------------ ce que le jeu reçoit
const ITEMS_DEFAULT = () => ({ bag: 0, camera: 0 });
// Boussole (page Carte) : niveau 2 = positions d'avant minuit, d'avant le DTC et de la dernière mort ; niveau 3 = 3 repères ; niveau 4 = balise GPS (gpsList). { x, y } en kubes, t (pose, ms) et
// c (couleur, indice de PIN_COLORS dans src/js/save.js, au choix du joueur) ; des flèches de leur couleur sur la mini-carte
export const PINS_MAX = 3, PINS_COLORS = 8;
export const compassLvl = items => items.compass === true ? 1 : int(items.compass);
export const pinsAllowed = items => [0, 0, 0, PINS_MAX, PINS_MAX][Math.min(4, compassLvl(items))] || 0;

// Balise GPS (Boussole niveau 4) : chacun ajoute des amis par leur pseudo (players.gps, GPS_MAX au plus, sans Boussole aussi :
// c'est son accord pour être vu). On ne voit la dernière position d'un ami que s'il nous a ajouté lui aussi (réciproque), et
// seulement avec la Boussole niveau 4, et seulement pendant qu'il joue (position de moins de GPS_LIVE secondes, comme les autres
// joueurs dans le jeu) : sur la page Carte et par des flèches sur la mini-carte. Jamais une ancienne position.
export const GPS_MAX = 20, GPS_LIVE = 12;
export const gpsOk = items => compassLvl(items) >= 4;
export function gpsOf(p) {
	const l = jdec(p.gps ?? null, []);
	return [...new Set((Array.isArray(l) ? l : []).map(int).filter(i => i > 0))].slice(0, GPS_MAX);
}
// amis de la liste : [{ id, pseudo, mutual }] et, avec pos, pour un ami réciproque en train de jouer : x, y (kubes). Jamais un
// joueur banni, ni un joueur caché (case « Joueurs » décochée : personne ne le voit), ni un admin invisible.
export async function gpsList(ctx, me, pos) {
	const ids = gpsOf(me);
	if (!ids.length) return [];
	const rows = await ctx.db.all(`SELECT id, pseudo, gps, px, py, banned, is_admin, hide,
		EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP(3) - pos_at)) AS age FROM players WHERE id = ANY(?::int[])`, [ids]);
	const byId = new Map(rows.map(r => [int(r.id), r]));
	const out = [];
	for (const id of ids) {
		const r = byId.get(id);
		if (!r) continue;
		const f = { id, pseudo: r.pseudo, mutual: gpsOf(r).includes(int(me.id)) };
		if (pos && f.mutual && !int(r.banned) && !int(r.hide) && r.px !== null && r.age !== null && Number(r.age) <= GPS_LIVE)
			Object.assign(f, { x: Math.round(Number(r.px)), y: Math.round(Number(r.py)) });
		out.push(f);
	}
	return out;
}
export function pinsOf(p) {
	const l = jdec(p.pins ?? null, []);
	return (Array.isArray(l) ? l : []).filter(q => isObj(q) && Number.isFinite(q.x) && Number.isFinite(q.y)).slice(0, PINS_MAX)
		.map(q => ({ x: q.x, y: q.y, t: int(q.t), c: int(q.c) }));
}
// couleur inconnue : la première qu'aucun autre repère n'a
export function pinsColors(l) {
	for (const q of l) if (!(q.c >= 0 && q.c < PINS_COLORS)) q.c = -1;
	for (const q of l) if (q.c < 0) q.c = Math.max(0, [...Array(PINS_COLORS).keys()].findIndex(i => !l.some(o => o.c === i)));
	return l;
}
export const itemsOut = p => { const i = jdec(p.items, null); return isObj(i) && !Array.isArray(i) ? i : ITEMS_DEFAULT(); };

// compte complet du joueur connecté (actions me et play) : profil, historique des jetons, sauvegarde, objets, locations
export async function accountOut(ctx, p) {
	return {
		logged: true, player: playerOut(p, int((await gameCfg(ctx)).bonus5h)), history: await history(ctx, p.id), state: await stateOut(ctx, p),
		items: itemsOut(p), rentals: await rentalsFor(ctx, p), pins: pinsOf(p),
		dtcFrom: dtcLeftZone(p),   // zone quittée avec le Dématérialisateur, tant que le nouveau départ n'est pas choisi
	};
}
// « toutes les 2 heures », « toutes les heures »
export const bonusEvery = h => h === 1 ? 'toutes les heures' : `toutes les ${h} heures`;
export function playerOut(p, bonusHours = 2) {
	return { id: p.id, pseudo: p.pseudo, admin: !!p.is_admin, acTest: !!p._acTest, guest: !!p.is_guest, tokens: p.tokens, avatar: avatarUrl(p), bonusDay: p.bonus_day, bonus5Next: bonus5Next(p.bonus5_at, bonusHours), created: ts(p.created_at),
		// serveur local de test (KUBE_DEV_LOGIN, voir controllers/devlogin.mjs) : options de triche affichées pour un joueur normal
		...(process.env.KUBE_DEV_LOGIN === '1' && !p.is_admin ? { dev: true } : {}) };
}
// bonus régulier à heures fixes, heure de Paris (réglage bonus5h, diviseur de 24 : 2 -> 00h00, 02h00, 04h00…) : une fois par créneau.
// Renvoie l'heure (secondes Unix) du prochain créneau si le bonus a déjà été pris dans le créneau en cours ; 0 = disponible
export const BONUS5_HOURS = [1, 2, 3, 4, 6, 8, 12, 24];
const parisLocal = s => s - parisTz(s) * 60;   // secondes « à l'heure de Paris » : les créneaux tombent sur les heures pleines de Paris
export function bonus5Next(at, hours) {
	at = Number(at) || 0;
	if (!at) return 0;
	const h = (BONUS5_HOURS.includes(hours) ? hours : 2) * 3600, now = time();
	const slot = Math.floor(parisLocal(at) / h);
	if (Math.floor(parisLocal(now) / h) !== slot) return 0;
	return (slot + 1) * h + parisTz(now) * 60;
}
// avatar personnalisé : uploads/avatars/<id>.jpg (110 x 110), version dans players.avatar (0 = aucun)
export const avatarUrl = p => p.avatar ? `uploads/avatars/${int(p.id)}.jpg?v=${int(p.avatar)}` : null;
export async function history(ctx, pid) {
	return (await ctx.db.all('SELECT * FROM wallet_history WHERE player_id = ? ORDER BY id DESC LIMIT 30', [pid]))
		.map(h => ({ date: ts(h.created_at), n: h.n, label: h.label }));
}
// objets attendus par le jeu : jamais une liste vide à leur place (sauvegardes écrites par l'ancien serveur PHP)
export function fixState(s) {
	for (const k of ['inv', 'stats', 'messages', 'items', 'rentals']) if (Array.isArray(s[k]) && !s[k].length) s[k] = {};
	return s;
}
// état du jeu renvoyé au client : la sauvegarde + les objets, l'inventaire, les découvertes, l'énergie et la position du serveur
export async function stateOut(ctx, p) {
	const s = jdec(p.state, null);
	if (!isObj(s)) return null;
	const o = Array.isArray(s) ? Object.assign({}, s) : s;
	o.items = itemsOut(p);
	o.pins = pinsOf(p);   // repères (Boussole niveau 2) : seulement par l'action pins, jamais par la sauvegarde
	if (!p.is_admin && (p.inv ?? null) !== null) o.inv = invOut(await invGet(ctx, p));
	if (!p.is_admin) { o.found = await foundGet(ctx, p); o.discovered = discoveredGet(p); }
	o.power = await energyPower(ctx, p);   // énergie : comptée par le serveur, admins compris
	// position : la dernière suivie par le serveur (players.px, toutes les 2 s), pas celle de la dernière sauvegarde
	if (!p.is_admin && (p.px ?? null) !== null && !bool(o.spawn)) { o.px = p.px; o.py = p.py; o.pz = p.pz; }
	return fixState(o);
}

// ------------------------------------------------------------------ jetons et récompenses
// nom d'objet ou de kube envoyé par le jeu pour l'historique des jetons : lettres, chiffres et ponctuation simple seulement
export function labelClean(s) {
	const r = trim(s.replace(/[^\p{L}\p{N} '’.-]/gu, ''));
	return r === '' || r === '0' ? 'objet' : r;
}
export async function addTokens(ctx, pid, n, label) {
	await ctx.db.q('UPDATE players SET tokens = tokens + ? WHERE id = ?', [n, pid]);
	await ctx.db.q('INSERT INTO wallet_history (player_id, n, label) VALUES (?, ?, ?)', [pid, n, mbSubstr(label, 0, 120)]);
}
// jetons gagnés souvent (Dolmens) : une seule ligne par jour dans l'historique, « libellé (×N) », mise à jour à chaque fois
export async function addTokensDaily(ctx, pid, n, base) {
	await ctx.db.q('UPDATE players SET tokens = tokens + ? WHERE id = ?', [n, pid]);
	// tant qu'elle est sur la première page de l'historique (10 dernières lignes) : plus bas, on ne la verrait plus changer, une nouvelle ligne repart en haut
	const row = await ctx.db.one(`SELECT id, label FROM wallet_history WHERE player_id = ? AND created_at >= CURRENT_DATE AND (label = ? OR label LIKE ?)
		AND id IN (SELECT id FROM (SELECT id FROM wallet_history WHERE player_id = ? ORDER BY id DESC LIMIT 10) t) ORDER BY id DESC LIMIT 1`, [pid, base, base + ' (×%', pid]);
	if (!row) { await ctx.db.q('INSERT INTO wallet_history (player_id, n, label) VALUES (?, ?, ?)', [pid, n, mbSubstr(base, 0, 120)]); return; }
	const k = (Number((/\(×(\d+)\)$/.exec(row.label) || [])[1]) || 1) + 1;
	await ctx.db.q('UPDATE wallet_history SET n = n + ?, label = ? WHERE id = ?', [n, mbSubstr(`${base} (×${k})`, 0, 120), row.id]);
}
// paie les récompenses atteintes et pas encore payées ; renvoie [[libellé, jetons], …]
export async function rewardsPay(ctx, p) {
	const s = isObj(jdec(p.state, {})) ? jdec(p.state, {}) : {};
	const st = isObj(s.stats) ? s.stats : {};
	const count = v => vals(v).length;
	const v = {
		discovered: p.is_admin ? count(s.discovered) : discoveredGet(p).length,   // zones : liste du serveur
		found: Math.min(75, p.is_admin ? count(s.found) : (await foundGet(ctx, p)).length),   // kubes découverts : liste du serveur
		edits: p.kubes_taken + p.kubes_placed, chests: p.chests_total, megakubes: p.mk_total,
		photos: await ctx.db.val('SELECT COUNT(*) FROM photos WHERE player_id = ?', [p.id]),
		rentDays: int(st.rentDays ?? 0), drowned: int(st.drowned ?? 0), teleports: int(st.teleports ?? 0), distance: int(st.distance ?? 0), waters: int(st.waters ?? 0),
		playTime: Math.floor(Number(st.playTime ?? 0) / 60) || 0,   // en minutes
		posts: await ctx.db.val('SELECT COUNT(*) FROM forum_posts WHERE player_id = ? AND hidden = 0', [p.id]),
		exiles: int(p.exiles_total ?? 0),
		beton: int(p.beton_placed ?? 0),   // Bâtisseur : kubes béton posés (sans ceux repris dans le monde)
		sold: int(await ctx.db.val("SELECT COALESCE(SUM(n), 0) FROM wallet_history WHERE player_id = ? AND label LIKE 'Vente :%'", [p.id])),   // jetons gagnés en vendant des kubes
	};
	const paid = vals(jdec(p.rewards_paid ?? null, []));
	const tokens = Object.fromEntries((await rewardsList(ctx)).map(r => [r.key, r.tokens]));
	const add = [];
	for (const [k, n, , label] of REWARDS) {
		const key = `${k}:${n}`;
		if (paid.includes(key) || v[k] < n) continue;
		paid.push(key); add.push([label, int(tokens[key])]);
	}
	if (!add.length) return [];
	await ctx.db.q('UPDATE players SET rewards_paid = ? WHERE id = ?', [jenc(paid), p.id]);
	for (const [label, tok] of add) if (tok > 0) await addTokens(ctx, p.id, tok, 'Récompense : ' + label);
	return add.filter(r => r[1] > 0);
}

// points de récompenses : 1 point pour 10 jetons (prévus) de chaque récompense obtenue
const REWARD_PTS = Object.fromEntries(REWARDS.map(([k, n, tok]) => [`${k}:${n}`, rewardPts(tok)]));
export const rewardPoints = p => vals(jdec(p.rewards_paid ?? null, [])).reduce((a, k) => a + (REWARD_PTS[k] ?? 0), 0);
// couleur du pseudo dans le chat : celle choisie, si le joueur a (toujours) assez de points ; null = jaune, par défaut. Les admins gardent la leur
export function chatColorOf(p) {   // [clé, points, couleur, nom] ou null (blanc, par défaut)
	if (p.is_admin || !p.chat_color) return null;
	const c = CHAT_COLORS.find(x => x[0] === p.chat_color);
	return c && rewardPoints(p) >= c[1] ? c : null;
}
export const chatColor = p => chatColorOf(p)?.[2] ?? null;

// ------------------------------------------------------------------ apparence des personnages (mêmes listes que src/js/look.js)
// tenue choisie dans la Garde-robe (items.look), vérifiée : seulement ce que le joueur possède. -1 : couleur d'origine
export function lookClean(items, input) {
	const i = isObj(input) ? input : {};
	const l = {};
	for (const [k, n] of Object.entries(LOOK_COLORS)) {
		const v = i[k] !== undefined && i[k] !== null ? int(i[k]) : -1;
		const free = k === 'k' || bool(items.dye);   // la peau est gratuite, le reste demande le Teinturier
		l[k] = v >= 0 && v < n && free ? v : -1;
	}
	const hat = int(i.hat ?? 0); l.hat = LOOK_HATS[hat] && bool(items[LOOK_HATS[hat]]) ? hat : 0;
	const pat = int(i.pat ?? 0); l.pat = LOOK_PATS[pat] && bool(items[LOOK_PATS[pat]]) ? pat : 0;
	const h = i.hide ?? [];
	const hide = new Set((isObj(h) ? vals(h) : [h]).map(v => typeof v === 'string' ? v : String(v ?? '')));
	l.hide = LOOK_EQUIP.filter(k => hide.has(k));
	return l;
}
// ce que les autres voient : [t-shirt, pantalon, cheveux, peau, chapeau, motif, sac, baskets, gants, drapeaux, palmes]
// (drapeaux : 1 Montre Kwatch, 2 appareil photo, 4 maillot, 8 Protection Kraft) ; équipements cachés par le joueur : 0
export function lookOut(items) {
	const l = lookClean(items, items.look ?? []);
	const eq = k => l.hide.includes(k) ? 0 : int(items[k] ?? 0);
	const flags = (eq('kwatch') ? 1 : 0) | (eq('camera') ? 2 : 0) | (eq('swimsuit') ? 4 : 0) | (eq('lava') ? 8 : 0);
	return [l.s, l.p, l.h, l.k, l.hat, l.pat, eq('bag'), eq('baskets'), eq('gloves'), flags, eq('fins')];
}
