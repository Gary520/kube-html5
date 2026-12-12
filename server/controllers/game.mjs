// Partie en cours : ouverture du jeu, sauvegarde, position en direct (poll), kubes posés / pris, mégakubes, Dolmens.
import crypto from 'node:crypto';
import { fail } from '../core/context.mjs';
import { jdec, jenc, jencDb, int, float, bool, empty, isObj, isNumeric, obj, vals, looseEq, round, time, ymd, tsSec, parisDay, parisTz } from '../core/values.mjs';
import { POWER, B_WATER, B_CHEST, B_LAVA, B_DOLMEN, B_FIXED, B_TELEPORT, REACH, UNDO_REACH, RATE_MAX, ENERGY_SLACK, TP_CHAIN, MEGAKUBES, SWIM_MAX } from '../game/constants.mjs';
import { gameCfg, announceGet } from '../game/settings.mjs';
import { activeRental, zoneAllows, rentalsFor, isPublicZone } from '../game/zones.mjs';
import { worldBlock, worldBlocks, blockAt, blockNear, writeBlock, addrOf, forgetUndo } from '../game/world.mjs';
import { visCenter, visRange } from '../game/vision.mjs';
import { tileDist } from '../../src/js/vision.js';
import {
	playCheck, claimTake, claimSave, actPos, cheat, counters, energyCap, energyLeft, energyShown, energyPower, bagSize, invGet, invPut, invOut, foundGet,
	discoveredGet, discoveredAdd, startAllowed, checkPosition, acCols, chestRoll, placeRule, itemsOf, moveSpeed, acExempt,
	canRestart, startedToday, marksOf,
} from '../game/anticheat.mjs';
import { needMe, needAdmin, lockMe, lockWorld, accountOut, itemsOut, fixState, rewardsPay, addTokensDaily, gpsOk, gpsList } from '../game/players.mjs';
import { rtToken, publish } from '../realtime.mjs';
import { notifCount } from '../game/notifs.mjs';

// ouverture du jeu : nouveau jeton de partie (l'autre fenêtre éventuelle est arrêtée à son prochain envoi)
export async function play(ctx) {
	const me = await needMe(ctx);
	const token = crypto.randomBytes(12).toString('hex');
	const tz = parisTz();   // le jour change à minuit heure de Paris, quel que soit le fuseau de l'appareil
	// reprendre à sa dernière position : seulement le même jour (après minuit, on repart d'une île de départ ou d'une zone où l'on peut
	// dormir). pos_last : heure de la dernière position reçue, jamais effacée (pos_at est remis à NULL ici).
	// (journée commencée : un départ aujourd'hui ; une partie de la veille poursuivie après minuit repart d'un nouveau départ)
	const resume = me.pos_last !== null && parisDay(tsSec(me.pos_last.slice(0, 19))) === parisDay() && (me.start_day == null || startedToday(me));
	await ctx.db.q('UPDATE players SET play_token = ?, tz_offset = ?, pos_at = NULL, resume_ok = ? WHERE id = ?', [token, tz, resume ? 1 : 0, me.id]);
	me.tz_offset = tz; me.resume_ok = resume ? 1 : 0; me.pos_at = null;
	await counters(ctx, me);
	// avec le compte à jour : le jeu n'a pas à le redemander
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	return { ...(await accountOut(ctx, p)), ok: true, play: token, energy: await energyShown(ctx, me), energyCap: await energyCap(ctx, me), rt: rtToken(me, token, 'main', acExempt(me) ? 0 : await visRange(ctx, me)), announce: await announceGet(ctx) };
}
// musée : jeton du relais dans le monde « museum » (sans jeton de partie : la partie normale n'est pas touchée)
export async function rtMuseum(ctx) {
	const me = await needMe(ctx);
	return { rt: rtToken(me, 'museum-' + crypto.randomBytes(6).toString('hex'), 'museum') };
}
// nouveau jeton pour se reconnecter au relais temps réel
export async function rtTokenAction(ctx) {
	const me = await needMe(ctx);
	playCheck(me, ctx.in, true);   // sans jeton de partie, le jeton du relais aurait coupé la vraie partie
	return { rt: rtToken(me, typeof ctx.in.play === 'string' ? ctx.in.play : String(ctx.in.play ?? ''), 'main', acExempt(me) ? 0 : await visRange(ctx, me)) };
}

// ============================================================ sauvegarde (toutes les quelques secondes pendant le jeu)
export async function save(ctx) {
	const input = ctx.in;
	let me = await lockMe(ctx, await needMe(ctx));
	// jeton de partie obligatoire, sauf depuis le menu « choisir » (zone de départ) : aucune partie n'y est ouverte
	playCheck(me, input, empty(input.menu));
	// sauvegarde restée dans le navigateur d'un autre compte (connexion sans déconnexion) : ignorée
	if (input.owner !== undefined && input.owner !== null && int(input.owner) !== me.id) fail('Cette sauvegarde appartient à un autre compte.', 409);
	if (!isObj(input.state)) fail('Sauvegarde invalide.');
	let s = obj(input.state);
	// ~1 Ko d'habitude ; les zones découvertes (Dolmens) sont comptées à part : elles dépassent 64 Ko chez les grands explorateurs
	// (« Sauvegarde trop grosse » au retour du Dématérialisateur) et, pour un joueur, le serveur les remplace par les siennes
	const disc = s.discovered;
	delete s.discovered;
	if (Buffer.byteLength(jenc(s)) > 65536 || (disc !== undefined && Buffer.byteLength(jenc(disc)) > 4 << 20)) fail('Sauvegarde trop grosse.');
	if (disc !== undefined) s.discovered = disc;
	delete s.items; delete s.rentals; delete s.pins;   // gérés par le serveur
	const admin = !!me.is_admin;
	const old = isObj(jdec(me.state, {})) ? jdec(me.state, {}) : {};
	let menuPos = false;
	// administrateur : position libre, mais un départ choisi dans le menu consomme aussi le Dématérialisateur
	if (admin && !empty(input.menu) && me.dtc_from !== null) {
		await ctx.db.q('UPDATE players SET dtc_from = NULL, dtc_until = 0 WHERE id = ?', [me.id]); me.dtc_from = null; me.dtc_until = 0;
	}
	if (!admin) {
		delete s.infinite; delete s.infiniteAir; delete s.fly; delete s.noCeiling;
		if (!looseEq(s.walkSpeed ?? 1, 1)) s.walkSpeed = 1;
		// la position vient du suivi en direct : une sauvegarde ne peut pas déplacer le joueur... sauf depuis le menu « choisir »
		// (Dématérialisateur, nouveau jour) vers un lieu où une partie peut commencer : la position choisie remplace l'ancienne,
		// et devient aussi le réveil du jour
		menuPos = !empty(input.menu) && isNumeric(s.px) && isNumeric(s.py) && isNumeric(s.pz)
			&& Number.isFinite(float(s.px)) && Number.isFinite(float(s.py)) && float(s.pz) >= 0 && float(s.pz) <= 32
			&& (me.px === null || Math.hypot(float(s.px) - me.px, float(s.py) - me.py) > 0.5)
			&& await startAllowed(ctx, me, float(s.px), float(s.py));
		// nouveau départ choisi : le Dématérialisateur est consommé (zone quittée et autorisation ensemble)
		if (!menuPos && !empty(input.menu) && !canRestart(me))
			fail('Vous avez déjà commencé votre journée : pour changer de zone de départ, utilisez le Dématérialisateur Tri-Chromé (boutique). Vous continuez là où vous étiez.');
		if (menuPos && me.dtc_from !== null) { await ctx.db.q('UPDATE players SET dtc_from = NULL, dtc_until = 0 WHERE id = ?', [me.id]); me.dtc_from = null; me.dtc_until = 0; }
		if (me.pos_at !== null && !menuPos) { s.px = me.px; s.py = me.py; s.pz = me.pz; }
		// Réveil du jour : noté par le serveur au départ (setWake, game/anticheat.mjs), celui du jeu ne le remplace jamais.
		// Effacé par le menu « choisir » seulement, s'il peut repartir (nouveau jour, Dématérialisateur) ou s'il vient de choisir un
		// nouveau départ autorisé (menuPos) : le Dématérialisateur vient d'être consommé juste au-dessus, canRestart serait faux et
		// l'ancien réveil restait (noyé, on réapparaissait dans la zone quittée).
		// Le serveur n'en a pas : celui du jeu, avant la première position s'il est près d'un lieu de départ autorisé (la page peut être
		// rechargée entre les deux), ou à la toute première sauvegarde d'un compte, près de lui.
		const ds = isObj(s.dayStart) ? s.dayStart : null;
		if (!empty(old.dayStart)) s.dayStart = !ds && !empty(input.menu) && (menuPos || canRestart(me)) ? null : old.dayStart;
		else {
			const dx = float(ds?.x), dy = float(ds?.y), dz = float(ds?.z);
			const good = ds && [dx, dy, dz].every(Number.isFinite) && (me.pos_at === null ? await startAllowed(ctx, me, dx, dy)
				: me.state === null && Math.hypot(dx - me.px, dy - me.py) <= 8);
			s.dayStart = good ? { x: dx, y: dy, z: Math.max(0, Math.min(32, dz)), d: me.pos_at === null ? parisDay() : me.start_day ?? parisDay() } : null;
		}
		// inventaire, kubes et zones découverts : ceux du serveur (le navigateur ne peut pas en inventer)
		s.inv = invOut(await invGet(ctx, me));
		s.found = await foundGet(ctx, me);
		s.discovered = discoveredGet(me);
		// statistiques qui donnent des récompenses en jetons : jamais plus que ce que le serveur a vu. Distance : le serveur mesure en
		// ligne droite entre deux positions, le jeu suit le vrai chemin (+50 % de marge).
		const st = obj(s.stats);
		st.distance = Math.min(float(st.distance ?? 0), me.st_dist * 1.5 + 50);
		st.teleports = Math.min(int(st.teleports ?? 0), me.st_tp);
		st.playTime = Math.min(float(st.playTime ?? 0), float(me.st_play) * 1.1 + 600);   // temps de jeu : celui du serveur, +10 % et 10 min de marge
		st.drowned = Math.min(int(st.drowned ?? 0), me.st_drown);
		st.burned = Math.min(int(st.burned ?? 0), Math.max(0, me.st_drown - st.drowned));   // le serveur compte noyades + lave ensemble
		// Eau Vitale bue (récompenses « Buveur ») : comptée par la boutique (action buy), jamais par le jeu. Avant, la valeur envoyée
		// était gardée : une sauvegarde avec waters = 10000 payait les trois récompenses d'un coup.
		st.waters = int((isObj(old.stats) ? old.stats.waters : 0) ?? 0);
		// kubes pris / posés, Coffres, mégakubes, jours de location : comptés par le serveur
		st.taken = me.kubes_taken; st.placed = me.kubes_placed;
		st.chests = me.chests_total; st.megakubes = me.mk_total;
		st.rentDays = me.st_rent;
		s.stats = st;
		// énergie : celle que le serveur a comptée, ni plus ni moins
		await counters(ctx, me);
		s.power = await energyPower(ctx, me);
	}
	s = fixState(s);
	// position choisie dans le menu : remplace l'ancienne ; sinon seulement si le serveur n'en a pas encore, et pour un joueur là où une
	// partie peut commencer (sinon un compte tout neuf se plaçait où il voulait : carte, zones à louer, chat d'ailleurs)
	if (!admin && !menuPos && me.px === null && !(Number.isFinite(float(s.px)) && Number.isFinite(float(s.py)) && await startAllowed(ctx, me, float(s.px), float(s.py))))
		s.px = s.py = s.pz = null;
	const pos = menuPos ? 'px = ?, py = ?, pz = ?' : 'px = COALESCE(px, ?), py = COALESCE(py, ?), pz = COALESCE(pz, ?)';
	const coord = v => v === undefined || v === null ? null : float(v);
	await ctx.db.q(`UPDATE players SET state = ?, ${pos}, kubes_found = ?, power = ?, last_seen = CURRENT_TIMESTAMP WHERE id = ?`, [
		jencDb(s), coord(s.px), coord(s.py), coord(s.pz), vals(s.found ?? []).length, int(s.power ?? POWER), me.id]);
	const pending = jdec(me.pending);
	if (!empty(pending)) await ctx.db.q('UPDATE players SET pending = NULL WHERE id = ?', [me.id]);
	let p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	const rewards = await rewardsPay(ctx, p);   // récompenses atteintes : payées en jetons
	if (rewards.length) p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);   // jetons changés : relus
	return {
		ok: true, items: itemsOut(p), tokens: p.tokens, admin: !!p.is_admin, pending, rentals: await rentalsFor(ctx, p), rewards,
		inv: p.is_admin ? null : invOut(await invGet(ctx, p)), found: p.is_admin ? null : await foundGet(ctx, p), discovered: p.is_admin ? null : discoveredGet(p),
		energyCap: await energyCap(ctx, p),
	};
}

// ============================================================ position en direct et modifications des autres
// rev : dernière modification connue du jeu (0 : aucune, il commence) ; pos : [x, y, z, angle] ; vd : distance de vue (admin)
// Les kubes posés / pris depuis rev, seulement dans la vision du joueur (game/vision.mjs) : vis = [x, y, rayon] la décrit, le jeu
// oublie les tuiles qu'il avait hors d'elle (elles ne reçoivent plus les changements) et les redemandera.
export async function poll(ctx) {
	const input = ctx.in;
	const withPos = isObj(input.pos);
	const me = withPos ? await lockMe(ctx, await needMe(ctx)) : await needMe(ctx);   // position : une à la fois (compteurs anti-triche)
	playCheck(me, input, withPos);   // position envoyée : seulement par la partie ouverte
	let players = [], correct = null, center = null;
	const pos = withPos ? vals(input.pos) : null;
	if (pos && pos.length >= 4) {
		let [x, y, z] = pos.slice(0, 3).map(float);
		const ang = float(pos[3]);
		if (![x, y, z, ang].every(Number.isFinite)) fail('Position invalide.');
		const old = me.pos_at !== null ? [me.px, me.py] : null;
		// téléportations comptées par le serveur (récompenses) : seulement s'il y a bien un kube Téléport à l'arrivée annoncée
		// (au plus 3 par position ; il faut être parti d'ailleurs, pas rester posé sur un Téléport en le répétant)
		const tpIn = isObj(input.tp) ? vals(input.tp) : null;
		const tp = tpIn && tpIn.length >= 3 ? tpIn.slice(0, 3).map(float) : null;
		const tpd = tp && old ? Math.hypot(tp[0] - old[0], tp[1] - old[1]) : 0;
		const tpn = tpd >= 2 && tpd <= TP_CHAIN && await blockNear(ctx, B_TELEPORT, tp[0], tp[1], tp[2], 1, 2, 1) ? Math.max(1, Math.min(3, ctx.int('tpn', 1))) : 0;
		correct = await checkPosition(ctx, me, x, y, z, tp);   // vitesse, vol, nage, murs (anticheat.mjs)
		if (correct) [x, y, z] = correct;
		const gfx = Number.isInteger(input.g) && input.g >= 8 && input.g < 16 ? input.g : null;   // rendu, s'il a changé
		const hide = !empty(input.hide) ? 1 : 0;   // case « Joueurs » décochée : il ne voit personne et personne ne le voit
		// distance comptée par le serveur : un pas normal accepté (pas un téléport, pas une correction)
		const d = old ? Math.hypot(x - old[0], y - old[1]) : 0;
		const walk = !correct && old && d < 50 ? d : 0;
		const [acSql, acArgs] = acCols(me);
		// temps de jeu compté par le serveur : le temps depuis la position d'avant (envoyée toutes les 2 s), 30 s au plus ; rien à
		// l'ouverture du jeu (pos_at est alors vide), ni quand le joueur ne touche plus à rien depuis 5 min (idle, envoyé par le jeu).
		// Placé avant pos_at = ... (MariaDB lit les colonnes déjà changées).
		const idle = empty(input.idle) ? 0 : 1;
		await ctx.db.q(`UPDATE players SET st_play = st_play + CASE WHEN pos_at IS NULL OR ? = 1 THEN 0 ELSE LEAST(30, GREATEST(0, EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP(3) - pos_at)))) END,
			px = ?, py = ?, pz = ?, pa = ?, hide = ?, gfx = COALESCE(CAST(? AS SMALLINT), gfx), pos_at = CURRENT_TIMESTAMP(3), pos_last = CURRENT_TIMESTAMP(3), last_seen = CURRENT_TIMESTAMP,
			vis_x = ?, vis_y = ?, vis_at = CURRENT_TIMESTAMP(3),
			st_dist = st_dist + ?, st_tp = st_tp + ?, ${acSql} WHERE id = ?`, [idle, x, y, z, ang, hide, gfx, x, y, walk, tpn, ...acArgs, me.id]);
		center = [x, y];
		// le relais n'affiche que près d'elle, et contrôle la vitesse avec v (realtime.mjs, speedOk)
		if (!acExempt(me)) publish({ t: 'sp', pid: me.id, x: round(x, 2), y: round(y, 2), v: round(moveSpeed(me), 3), sm: SWIM_MAX * (bool(itemsOf(me).swimsuit) ? 2 : 1) });
		// caché aux autres : un joueur ne voit alors personne non plus ; seul un admin (option « Invisible ») voit sans être vu
		// autres joueurs : dans sa vision seulement (160 kubes au plus)
		const near = acExempt(me) ? 160 : Math.min(160, await visRange(ctx, me) + 16);
		if (!hide || me.is_admin)
			players = (await ctx.db.all(`SELECT id, pseudo, px, py, pz, pa, is_admin FROM players WHERE id <> ? AND banned = 0 AND (hide = 0 OR (? AND is_admin = 0))
				AND pos_at > CURRENT_TIMESTAMP(3) - INTERVAL '12' SECOND AND px BETWEEN ? AND ? AND py BETWEEN ? AND ? LIMIT 50`, [me.id, !!me.is_admin, x - near, x + near, y - near, y + near]))
				.map(r => [r.id, r.pseudo, round(float(r.px), 2), round(float(r.py), 2), round(float(r.pz), 2), round(float(r.pa), 3), 0, 0, r.is_admin]);
	}
	// kubes posés / pris : depuis rev, dans la vision (la dernière modification est lue AVANT la liste : un kube posé entre les deux
	// sera donné la fois suivante)
	if (!center) center = await visCenter(ctx, me, null);
	const range = await visRange(ctx, me, input.vd);
	let rev = Number(await ctx.db.val('SELECT COALESCE(MAX(id), 0) FROM edit_log'));
	const from = Math.max(0, Number(input.rev) || 0);
	let res = [];
	if (center && from > 0 && from < rev) {
		const [cx, cy] = center;
		res = await ctx.db.rows(`SELECT id, gx, gy, addr, block, player_id FROM edit_log WHERE id > ? AND id <= ?
			AND gx BETWEEN ? AND ? AND gy BETWEEN ? AND ? ORDER BY id LIMIT 3000`,
			[from, rev, Math.floor((cx - range) / 256), Math.floor((cx + range) / 256), Math.floor((cy - range) / 256), Math.floor((cy + range) / 256)]);
		if (res.length === 3000) rev = Number(res[res.length - 1][0]);   // la suite la prochaine fois
		res = res.filter(r => tileDist(r[1] * 16 + ((r[3] & 255) >> 4), r[2] * 16 + (((r[3] >> 8) & 255) >> 4), cx, cy) <= range);
	}
	await counters(ctx, me);
	// 6e champ = 1 : révélation d'un filon (modification sans joueur)
	const out = {
		edits: res.map(r => [Number(r[0]), r[1], r[2], r[3], r[4], r[5] === null ? 1 : 0]), rev,
		vis: center ? [round(center[0], 2), round(center[1], 2), range] : null, players, correct, energy: await energyShown(ctx, me),
	};
	if (input.nf && !me.is_guest) out.nf = await notifCount(ctx, me);   // notifications (enveloppe, rappel en jeu), toutes les ~20 s
	// balise GPS (Boussole niveau 4) : amis réciproques en train de jouer [id, pseudo, x, y], pour la mini-carte, toutes les ~10 s
	if (input.gps && gpsOk(itemsOut(me))) out.gps = (await gpsList(ctx, me, true)).filter(f => f.x !== undefined).map(f => [f.id, f.pseudo, f.x, f.y]);
	return out;
}

// ============================================================ kubes posés / pris : [[x, y, z, kube, _, coffre?, px, py, pz], …]
const VIOLATIONS = {
	portee: 'kube(s) hors de portée', cadence: 'kube(s) au-delà de la cadence maximale', kofre: 'Coffre(s) inexistants ou au-delà du plafond du jour',
	energie: 'kube(s) sans énergie', prise: 'kube(s) pris dans une case vide ou interdite', occupe: 'kube(s) posés sur une case déjà occupée',
	inventaire: 'kube(s) posés sans les avoir dans l\'inventaire', flottant: 'kube(s) posés dans le vide, sans kube à côté',
	lave: 'kube(s) de lave pris sans Protection Kraft',
	beton: 'kube(s) béton pris hors d\'une zone louée, posés sans être collés à un béton, ou kubes posés sur un béton',
};
export async function set(ctx) {
	const input = ctx.in;
	const me = await lockMe(ctx, await needMe(ctx));
	playCheck(me, input, true);
	await lockWorld(ctx);
	await counters(ctx, me);
	const sess = await ctx.session();
	const admin = !!me.is_admin;
	const refused = [], viol = {};
	let undoRec = sess.get('undo') ?? null;   // dernière action annulable (touche U) : [case, kube d'avant, heure, kube mis]
	let taken = 0, placed = 0, chests = 0, dry = false;
	const inv = admin ? null : await invGet(ctx, me);
	const bag = bagSize(me), cap = await energyCap(ctx, me);
	const chestCap = int((await gameCfg(ctx)).chests);
	// admin : son énergie est comptée comme celle des autres, sauf avec l'option « Énergie illimitée » (envoyée par le jeu)
	const adminInf = admin && !empty(input.inf);
	const loot = [];
	let last = null;   // dernière position annoncée acceptée (plusieurs kubes sans bouger : vérifiée une fois) ; le joueur y est placé (claimTake)
	const now = Date.now() / 1000;
	let rate = Array.isArray(sess.get('rate')) ? sess.get('rate') : [now, 0];
	if (now - rate[0] > 10) rate = [now, 0];
	const note = k => { viol[k] = (viol[k] ?? 0) + 1; };
	for (const e0 of vals(input.edits).slice(0, 200)) {
		if (!isObj(e0)) continue;
		const e = vals(e0);
		if (e.length < 4) continue;
		let undo = false;
		const rec0 = undoRec;   // dernière action annulable avant ce kube (récompense « Bâtisseur »)
		const [x, y, z] = e.slice(0, 3).map(int);
		let b = int(e[3]);
		const chest = bool(e[5]);
		if (z < 1 || z > 31 || b < 0 || b > 255) continue;
		const zx = Math.floor(x / 32), zy = Math.floor(y / 32);
		if (!(await zoneAllows(ctx, me, zx, zy, b !== 0 && !chest))) { refused.push([x, y, z, 'zone']); continue; }   // ouvrir un Coffre = prendre
		let cur = 0;
		if (admin && me._acTest) {   // admin en test de l'anti-triche : portée et cadence comme un joueur (pas les règles de l'inventaire)
			const c = e.length >= 9 ? e.slice(6, 9).map(float) : null;
			const gap = c && c.every(Number.isFinite) ? await claimTake(ctx, me, c) : Infinity;
			const far = c ? Math.sqrt((x + 0.5 - c[0]) ** 2 + (y + 0.5 - c[1]) ** 2 + (z - c[2]) ** 2) : Infinity;
			if (gap > 0 || far > REACH) { refused.push([x, y, z, 'portee']); if (gap > 20 || far > REACH + 3) note('portee'); continue; }
			if (++rate[1] > RATE_MAX) { refused.push([x, y, z, 'cadence']); note('cadence'); continue; }
		}
		if (!admin) {
			// annulation (touche U) du dernier kube posé / pris, déjà vérifié par le serveur (règles de pose non revues : un U après un
			// kube posé sur un béton ou dans l'eau est accepté)
			const key = `${x},${y},${z}`;
			const isUndo = !chest && !!undoRec && undoRec[0] === key && undoRec[1] === b && time() - undoRec[2] < 60;
			// portée : le jeu envoie sa position avec chaque kube ; elle doit être plausible (claimTake), et la case à REACH kubes au plus.
			// Annulation : à UNDO_REACH kubes au plus, au sol, comme dans le jeu (un ascenseur ou un Ressort fait monter bien plus haut
			// sans qu'on s'éloigne). Sans ce contrôle, un jeu modifié annulait de n'importe où.
			const c = e.length >= 9 ? e.slice(6, 9).map(float) : null;
			let gap = Infinity;
			if (c && c.every(Number.isFinite)) {
				const ck = c.join(',');
				gap = ck === last ? 0 : await claimTake(ctx, me, c);
				if (gap <= 0) last = ck;
			}
			const reach = isUndo ? UNDO_REACH : REACH;
			const far = !c ? Infinity : isUndo ? Math.hypot(x + 0.5 - c[0], y + 0.5 - c[1])
				: Math.sqrt((x + 0.5 - c[0]) ** 2 + (y + 0.5 - c[1]) ** 2 + (z - c[2]) ** 2);
			if (gap > 0 || far > reach) {
				// refusé dans tous les cas ; noté seulement si c'est bien plus loin qu'un décalage du réseau : position annoncée à plus de
				// 20 kubes de ce qui est accessible, ou case à plus de 3 kubes au-delà de la portée
				refused.push([x, y, z, 'portee']);
				if (gap > 20 || far > reach + 3) note('portee');
				continue;
			}
			if (++rate[1] > RATE_MAX) { refused.push([x, y, z, 'cadence']); note('cadence'); continue; }
			// ce qu'il y a vraiment dans la case (terrain d'origine généré par le serveur, ou modification d'un joueur)
			cur = await worldBlock(ctx, x, y, z);
			let why = null;
			if (isUndo) {
				// la case doit contenir encore ce que la dernière action y a mis ; un décalage n'est pas une triche (refus sans note)
				const put = undoRec[3] ?? null;   // kube mis dans la case par l'action annulée (0 : c'était une prise)
				// la case a changé depuis (autre joueur...) : l'action ne peut plus être défaite, elle est oubliée (le clic suivant dans
				// cette case est une action normale, pas une annulation refusée pendant le reste de la minute)
				if (cur !== put) { refused.push([x, y, z, 'annulation']); undoRec = null; continue; }
				if (put !== 0 && (inv[put] ?? 0) >= bag) { refused.push([x, y, z, 'sac']); continue; }
				if (put === 0 && (inv[b] ?? 0) < 1) why = 'inventaire';   // kube pris (Eau comprise) puis annulé : il doit être rendu
			} else if (chest) {
				if (cur !== B_CHEST) why = 'kofre'; else b = chestRoll();   // le contenu du Coffre est tiré ici, pas par le jeu
			} else if (b === 0) {
				// l'Eau se prend, comme dans l'original (seuls le Coffre et le Dolmen s'activent au lieu d'être pris)
				if (cur === 0 || cur === B_CHEST || cur === B_DOLMEN) why = 'prise';
				else if ((inv[cur] ?? 0) >= bag) { refused.push([x, y, z, 'sac']); continue; }   // sac plein (décalage possible, pas une triche)
				else if (cur === B_FIXED && !(await activeRental(ctx, zx, zy))) why = 'beton';   // béton : ne se prend que dans une zone louée
				else if (cur === B_LAVA && !bool(itemsOf(me).lava)) why = 'lave';   // lave sans Protection Kraft : le jeu fait mourir
			} else {
				if (cur !== 0 && cur !== B_WATER) why = 'occupe';
				else if ((inv[b] ?? 0) < 1) why = 'inventaire';
				else if (b === B_FIXED && !admin && isPublicZone(zx, zy)) why = 'beton';   // pas de béton posé dans une zone publique
				else why = await placeRule(ctx, x, y, z, b, { rented: !!(await activeRental(ctx, zx, zy)), admin });   // collé à un kube, règles du béton (comme Game.click)
			}
			if (why) {
				// case changée par un joueur : le jeu reçoit ce qu'elle contient vraiment et se corrige (terrain d'origine : jamais, ce
				// serait un moyen de voir les filons à travers les kubes)
				const real = why === 'prise' || why === 'occupe' ? await blockAt(ctx, x, y, z) : null;
				refused.push(real === null ? [x, y, z, why] : [x, y, z, why, real]);
				note(why); continue;
			}
			if (chest) {
				if (me.chests_day >= chestCap) { refused.push([x, y, z, 'kofre']); note('kofre'); continue; }
				me.chests_day++;
			} else if (isUndo) {
				me.energy_used = Math.max(0, me.energy_used - 1);   // annulation du dernier kube : l'énergie est rendue
				undo = (undoRec[3] ?? 0) !== 0 ? 'placed' : 'taken';   // l'action défaite : une pose ou une prise
				undoRec = null;
			} else if (me.energy_used >= cap + ENERGY_SLACK) {
				refused.push([x, y, z, 'energie']); note('energie'); continue;
			} else {
				me.energy_used++;
				undoRec = [key, cur, time(), b];   // ce que U pourra défaire
			}
			if (isUndo) {
				if (cur !== 0) inv[cur] = (inv[cur] ?? 0) + 1;   // pose annulée : le kube posé revient dans le sac
				else inv[b]--;                                    // prise annulée : le kube pris retourne dans le monde
			} else if (!chest) { if (b === 0) inv[cur] = (inv[cur] ?? 0) + 1; else inv[b]--; }
			// récompense « Bâtisseur » : kubes béton posés, sans compter ceux qu'on a repris dans le monde (beton_recup : béton pris et
			// pas encore reposé). Prendre puis reposer le même béton ne fait donc rien gagner. La dernière action (touche U) garde ce
			// qu'elle a compté (rec[4]) : son annulation le défait.
			if (!chest) {
				const f = isUndo ? rec0?.[4] : null;
				if (f === 'bp') me.beton_placed = Math.max(0, int(me.beton_placed) - 1);         // pose comptée, annulée
				else if (f === 'br') me.beton_recup = int(me.beton_recup) + 1;                  // pose d'un béton repris, annulée
				else if (f === 'bt') me.beton_recup = Math.max(0, int(me.beton_recup) - 1);     // prise d'un béton, annulée
				else if (!isUndo && b === 0 && cur === B_FIXED) { me.beton_recup = int(me.beton_recup) + 1; undoRec[4] = 'bt'; }
				else if (!isUndo && b === B_FIXED && int(me.beton_recup) > 0) { me.beton_recup = int(me.beton_recup) - 1; undoRec[4] = 'br'; }
				else if (!isUndo && b === B_FIXED) { me.beton_placed = int(me.beton_placed) + 1; undoRec[4] = 'bp'; }
			}
		}
		// admin : pas de contrôle, mais le contenu d'un Coffre est aussi tiré ici
		if (admin && chest) { if ((await worldBlock(ctx, x, y, z)) !== B_CHEST) { refused.push([x, y, z, 'kofre']); continue; } b = chestRoll(); }
		// admin : l'énergie (sans note de triche), sauf « Énergie illimitée » ; la touche U (même case, kube d'avant remis) la rend
		if (admin && !chest && !adminInf) {
			const key = `${x},${y},${z}`;
			if (undoRec && undoRec[0] === key && undoRec[1] === b && time() - undoRec[2] < 60) {
				me.energy_used = Math.max(0, me.energy_used - 1); undoRec = null;
			} else if (me.energy_used >= cap + ENERGY_SLACK) { refused.push([x, y, z, 'energie']); continue; }
			else { me.energy_used++; undoRec = [key, await worldBlock(ctx, x, y, z), time(), b]; }
		}
		await writeBlock(ctx, me, x, y, z, b);
		// Coffre ouvert : la dernière action dans cette case (sa pose) ne peut plus être annulée. Sinon, dans la minute, prendre le
		// kube sorti du Coffre (la case revient vide, comme avant la pose) était pris pour une annulation de la pose, et refusé.
		if (chest && undoRec && undoRec[0] === `${x},${y},${z}`) undoRec = null;
		if (!admin && (b || cur) !== B_WATER) dry = true;
		if (chest) { chests++; loot.push([x, y, z, b]); }
		// une annulation (touche U) défait l'action précédente : son compteur redescend
		else if (undo) { if (undo === 'placed') placed--; else taken--; }
		else if (b === 0) taken++; else placed++;
	}
	sess.set('rate', rate);
	await claimSave(ctx, me, dry);   // le joueur est là où il a dit être pour ces kubes
	if (undoRec) sess.set('undo', undoRec); else sess.del('undo');
	if (!admin) await invPut(ctx, me, inv);
	// un kube posé ou pris à portée de main : il y a de quoi s'appuyer tout près, la distance loin de la terre repart de zéro
	await ctx.db.q(`UPDATE players SET energy_used = ?, chests_day = ?, chests_total = chests_total + ?, kubes_taken = kubes_taken + ?, kubes_placed = kubes_placed + ?,
		beton_placed = ?, beton_recup = ?${dry ? ', ac_swim = 0' : ''} WHERE id = ?`,
		[me.energy_used, me.chests_day, chests, taken, placed, int(me.beton_placed), int(me.beton_recup), me.id]);
	// prise / occupe : un autre joueur a changé la case juste avant (le jeu se corrige avec le vrai kube) : refusé, pas noté.
	// cadence : quelques kubes de trop arrivent avec un clic gardé et un envoi groupé ; noté à partir de 5
	for (const [k, n] of Object.entries(viol)) {
		if (k === 'prise' || k === 'occupe' || (k === 'cadence' && n < 5)) continue;
		await cheat(ctx, me, k, `${n} ${VIOLATIONS[k]}`, k === 'cadence' ? n / 10 : 1);
	}
	return { ok: true, refused, loot, energy: adminInf ? cap : await energyLeft(ctx, me), inv: admin ? null : invOut(inv) };
}

const DOLMEN_PUBLIC = 'Pas de Dolmen dans une zone publique.';   // même texte dans src/js/game.js (checkMegakube)
// ============================================================ mégakube : 27 kubes identiques en 3 x 3 x 3, transformés par le serveur
export async function mk(ctx) {
	const me = await lockMe(ctx, await needMe(ctx));
	playCheck(me, ctx.in, true);
	await lockWorld(ctx);
	await counters(ctx, me);
	const ox = ctx.int('x'), oy = ctx.int('y'), oz = ctx.int('z'), id = ctx.int('id');
	if (!Object.hasOwn(MEGAKUBES, id) || oz < 1 || oz + 2 > 31) fail('Mégakube invalide.');
	if (!me.is_admin) {
		if (me.mk_day >= int((await gameCfg(ctx)).megakubes)) { await cheat(ctx, me, 'megakube', 'Plafond de mégakubes du jour dépassé'); fail('Assez de mégakubes pour aujourd\'hui !'); }
		const c = await actPos(ctx, me, ctx.in);
		if (!c || Math.hypot(ox + 1.5 - c[0], oy + 1.5 - c[1]) > 40) { await cheat(ctx, me, 'megakube', 'Mégakube loin du joueur'); fail('Mégakube trop loin.'); }
	}
	const cells = [];
	for (let i = 0; i < 27; i++) {
		const [x, y, z] = [ox + i % 3, oy + Math.trunc(i / 3) % 3, oz + Math.trunc(i / 9)];
		cells.push([x, y, z]);
		const zx = Math.floor(x / 32), zy = Math.floor(y / 32);
		// prend 27 kubes et en pose : les deux droits
		if (!(await zoneAllows(ctx, me, zx, zy, true)) || !(await zoneAllows(ctx, me, zx, zy, false))) fail('Zone louée par un autre joueur.');
	}
	// les 27 kubes tels que le serveur les connaît (posés par les joueurs OU naturels). Incomplet = décalage, pas une triche.
	for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== id) fail('Mégakube incomplet.');
	const [res, n] = MEGAKUBES[id];
	// pas de Dolmen dans une zone publique (zone de départ) ; les admins, si. Rien n'est changé : les 27 kubes restent.
	if (res === B_DOLMEN && !me.is_admin && isPublicZone(Math.floor((ox + 1) / 32), Math.floor((oy + 1) / 32))) fail(DOLMEN_PUBLIC);
	for (const [x, y, z] of cells) await writeBlock(ctx, me, x, y, z, 0);
	forgetUndo(await ctx.session(), cells);
	// Dolmen posé là où aucun autre ne révèle déjà la carte (5 x 5 zones autour) : des jetons, regardé avant de le poser
	const won = res === B_DOLMEN && !(await dolmenNear(ctx, ox + 1, oy + 1)) ? int((await gameCfg(ctx)).dolmen_mk) : 0;
	for (let k = 0; k < n; k++) await writeBlock(ctx, me, ox + 1, oy + 1, oz + k, res);
	await ctx.db.q('UPDATE players SET mk_day = mk_day + 1, mk_total = mk_total + 1 WHERE id = ?', [me.id]);
	if (won > 0) {
		await addTokensDaily(ctx, me.id, won, 'Dolmens posés dans une zone vierge');
		return { ok: true, won, tokens: int(await ctx.db.val('SELECT tokens FROM players WHERE id = ?', [me.id])) };
	}
	return { ok: true };
}

// un Dolmen posé (par un joueur : il n'y en a pas dans le terrain d'origine) dans les 5 x 5 zones autour du point x, y ?
// skip : sans compter la colonne x, y elle-même (la tour du Dolmen que l'on regarde) ; r : zones autour (2 : 5 x 5, 0 : la zone seule)
async function dolmenNear(ctx, x, y, skip = false, r = 2) {
	const zx = Math.floor(x / 32), zy = Math.floor(y / 32), x0 = (zx - r) * 32, x1 = (zx + r + 1) * 32 - 1, y0 = (zy - r) * 32, y1 = (zy + r + 1) * 32 - 1;
	const rows = await ctx.db.rows('SELECT gx, gy, addr FROM world_edits WHERE block = ? AND gx BETWEEN ? AND ? AND gy BETWEEN ? AND ?',
		[B_DOLMEN, Math.floor(x0 / 256), Math.floor(x1 / 256), Math.floor(y0 / 256), Math.floor(y1 / 256)]);
	return rows.some(([gx, gy, a]) => {
		const bx = gx * 256 + (a & 255), by = gy * 256 + ((a >> 8) & 255);
		return bx >= x0 && bx <= x1 && by >= y0 && by <= y1 && !(skip && bx === x && by === y);
	});
}

// ============================================================ Dolmen en doublon supprimé (Maj + clic dans une zone louée)
// Règles : zone louée où le joueur peut poser et prendre ; un autre Dolmen dans la même zone (32 x 32 ; autre colonne ou empilé) ; 10 d'énergie ; le Dolmen touché (3 kubes) disparaît,
// rien ne va dans le sac. dry : vérifie seulement (le jeu demande ensuite confirmation).
const DOLMEN_DEL_ENERGY = 10;   // même valeur que DOLMEN_DEL_ENERGY dans src/js/game.js
export async function dolmenDel(ctx) {
	const me = await lockMe(ctx, await needMe(ctx));
	playCheck(me, ctx.in, true);
	const dry = !empty(ctx.in.dry);
	if (!dry) await lockWorld(ctx);
	await counters(ctx, me);
	const x = ctx.int('x'), y = ctx.int('y'), z = ctx.int('z');
	// la distance avant de lire la case (comme l'action dolmen : pas de sondage de la carte)
	const c = await actPos(ctx, me, ctx.in);
	if (z < 1 || z > 31 || (!me.is_admin && (!c || Math.hypot(x + 0.5 - c[0], y + 0.5 - c[1]) > 12))) fail('Dolmen trop loin.');
	const zx = Math.floor(x / 32), zy = Math.floor(y / 32);
	if (!(await activeRental(ctx, zx, zy))) fail('On ne peut supprimer un Dolmen que dans une zone louée.');
	if (!(await zoneAllows(ctx, me, zx, zy, true)) || !(await zoneAllows(ctx, me, zx, zy, false))) fail('Zone louée par un autre joueur : vous n\'avez pas le droit d\'y construire.');
	// les kubes Dolmen qui se suivent dans la colonne, au-dessus et en dessous de la case touchée
	const col = [];
	for (let k = 1; k <= 31; k++) col.push([x, y, k]);
	const w = await worldBlocks(ctx, col), at = k => w.get(`${x},${y},${k}`);
	if (at(z) !== B_DOLMEN) fail('Il n\'y a pas de Dolmen ici.');
	// un Dolmen fait toujours 3 kubes (mégakube de Sombre) : une colonne de 6, 9... kubes, ce sont des Dolmens posés les uns sur les
	// autres. La colonne est découpée par 3 depuis le bas ; seul le Dolmen de la case touchée est supprimé (s'il lui manque des kubes,
	// on enlève ce qui reste de lui : il ne reste jamais de kube seul)
	let b0 = z, b1 = z;
	while (b0 > 1 && at(b0 - 1) === B_DOLMEN) b0--;
	while (b1 < 31 && at(b1 + 1) === B_DOLMEN) b1++;
	const z0 = b0 + Math.floor((z - b0) / 3) * 3, z1 = Math.min(z0 + 2, b1);
	// en doublon : un autre Dolmen dans la même zone, empilé sur la même colonne ou dans une autre
	if (b1 - b0 <= z1 - z0 && !(await dolmenNear(ctx, x, y, true, 0))) fail('Ce Dolmen n\'est pas en doublon : aucun autre Dolmen dans cette zone.');
	const inf = me.is_admin && !empty(ctx.in.inf);
	if (!inf && (await energyLeft(ctx, me)) < DOLMEN_DEL_ENERGY) fail(`Pas assez d'énergie : il en faut ${DOLMEN_DEL_ENERGY} pour supprimer un Dolmen.`);
	const n = z1 - z0 + 1;
	if (dry) return { ok: true, n, z0, z1, cost: DOLMEN_DEL_ENERGY };
	for (let k = z0; k <= z1; k++) await writeBlock(ctx, me, x, y, k, 0);
	if (!inf) await ctx.db.q('UPDATE players SET energy_used = energy_used + ? WHERE id = ?', [DOLMEN_DEL_ENERGY, me.id]);
	// un Dolmen reposé plus tard au même endroit sera un nouveau Dolmen (jetons du premier contact)
	await ctx.db.q('DELETE FROM dolmen_touched WHERE x = ? AND y = ?', [x, y]);
	me.energy_used = int(me.energy_used) + (inf ? 0 : DOLMEN_DEL_ENERGY);
	return { ok: true, n, z0, z1, energy: inf ? await energyCap(ctx, me) : await energyLeft(ctx, me) };
}

// ============================================================ Dolmen touché : les zones autour (5 x 5) sont révélées sur la carte
export async function dolmen(ctx) {
	const me = await lockMe(ctx, await needMe(ctx));   // deux Dolmens touchés au même instant : les zones du premier étaient perdues
	playCheck(me, ctx.in, true);
	const x = ctx.int('x'), y = ctx.int('y'), z = ctx.int('z');
	// la distance d'abord, avant de lire la case : « trop loin » ne doit pas révéler s'il y a un Dolmen à cet endroit (sondage de la
	// carte), ni faire générer une grande zone pour chaque point demandé. Position : celle envoyée avec l'action si elle est
	// plausible, sinon la dernière connue du serveur (actPos).
	const c = await actPos(ctx, me, ctx.in);
	if (z < 1 || z > 31 || (!me.is_admin && (!c || Math.hypot(x + 0.5 - c[0], y + 0.5 - c[1]) > 12))) fail('Dolmen trop loin.');
	if ((await worldBlock(ctx, x, y, z)) !== B_DOLMEN) fail('Il n\'y a pas de Dolmen ici.');
	const added = await discoveredAdd(ctx, me, Math.floor(x / 32), Math.floor(y / 32));
	// premier contact avec ce Dolmen (une colonne x, y) : des jetons, sauf pour un Dolmen qu'on a posé soi-même, et seulement s'il
	// fait apparaître au moins une nouvelle zone sur la carte (added)
	const tok = int((await gameCfg(ctx)).dolmen_touch);
	if (tok > 0 && added > 0) {
		const [bx, by, a] = addrOf(x, y, z);
		const owner = await ctx.db.val('SELECT player_id FROM world_edits WHERE gx = ? AND gy = ? AND addr = ?', [bx, by, a]);
		if (owner === null || int(owner) !== me.id) {
			const r = await ctx.db.q('INSERT INTO dolmen_touched (player_id, x, y) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [me.id, x, y]);
			if (r.rowCount) {
				await addTokensDaily(ctx, me.id, tok, 'Nouveaux Dolmens touchés');
				return { ok: true, added, discovered: discoveredGet(me), won: tok, tokens: int(await ctx.db.val('SELECT tokens FROM players WHERE id = ?', [me.id])) };
			}
		}
	}
	return { ok: true, added, discovered: discoveredGet(me) };
}

// admin : se faire contrôler par l'anti-triche comme un joueur (pour l'essayer), le temps de la session
export async function acTest(ctx) {
	await needAdmin(ctx);
	const s = await ctx.session();
	if (ctx.int('on')) s.set('ac_test', 1); else s.del('ac_test');
	return { ok: true, on: !!s.get('ac_test') };
}
