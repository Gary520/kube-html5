// Temps réel (WebSocket) du monde partagé, dans le même processus que l'API.
//
// - Les joueurs s'y connectent depuis le jeu (adresse <base>ws, ou le port WSS_PORT derrière le serveur web) avec un jeton signé
//   par l'API (actions « play » / « rt_token ») : identité, pseudo et jeton de partie.
// - Positions : chaque joueur envoie la sienne ~10 fois par seconde ; le relais renvoie à chacun celles des joueurs à moins de
//   NEAR kubes, 10 fois par seconde (seulement ce qui a changé, et tout une fois par seconde).
// - Kubes posés / pris, chat, messages effacés : l'API valide (anti-triche, modération) et enregistre, puis publie ici (publish) ;
//   le relais le diffuse aussitôt.
// - Une seule partie par compte : une nouvelle connexion avec un autre jeton de partie ferme l'ancienne.
// - Vitesse : vérifiée à chaque position reçue (speedOk). Trop rapide : signalé à l'anti-triche (onTooFast, rtTooFast dans
//   game/anticheat.mjs), qui revérifie, note l'infraction et renvoie le joueur à sa dernière position acceptée (paquet « fix »).
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { cfg } from './config.mjs';
import { CHAT_PROX } from './game/constants.mjs';

const NEAR = 160;        // kubes : distance à laquelle on voit les autres joueurs (au plus : la vision du joueur, jeton « v »)
const EDIT_NEAR = 700;   // kubes : distance à laquelle un admin reçoit les kubes posés / pris (un joueur : sa vision, jeton « v »)
const TICK = 100;        // ms entre deux envois de positions
const MAX_SEEN = 40;     // au plus 40 joueurs envoyés à chacun (les plus proches) : dans une foule, le volume reste borné
const CHAT_NEAR = 48;    // kubes : le chat de zone arrive aussi aux joueurs proches de l'auteur (zone voisine)
// Dernière position acceptée par l'anti-triche (action poll, toutes les 2 s) : pid -> [x, y, instant]. Les positions que le jeu
// envoie au relais doivent en rester proches : un programme ne peut pas s'afficher n'importe où chez les autres.
const ANCHOR_SLACK = 40;   // kubes de marge (retards, course)
const ANCHOR_SPEED = 25;   // kubes par seconde depuis la dernière position du serveur
const ANCHOR_AGE = 6;      // secondes comptées au plus : sans limite, un programme qui n'envoyait plus rien à l'API allait voir n'importe où

// Vitesse en temps réel. Une réserve de kubes se remplit à la vitesse maximale du joueur (donnée par l'API avec chaque position
// acceptée : marche ou course selon ses Baskets, en diagonale, + 3 %) et se vide de la distance parcourue entre deux positions.
// Elle vaut au plus RT_BANK secondes de déplacement. Après un blocage du réseau (rien pendant 3 s, puis toutes les positions en
// retard d'un coup), le plafond est relevé du temps du blocage pendant RT_GAP_KEEP secondes : la rafale passe, un joueur normal
// n'est jamais pris. Un grand saut d'un coup (kube Téléport, réveil après noyade, déplacé par un admin) n'est pas de la vitesse :
// laissé au contrôle de l'API (toutes les 2 s), RT_JUMPS fois par 10 s au plus (au-delà, compté comme un déplacement).
const RT_BANK = 2;       // secondes
const RT_DEBT = 4;       // kubes de marge
const RT_JUMP = 6;       // kubes de plus que la vitesse maximale entre deux positions : un saut
const RT_JUMPS = 8;
// Direction : le jeu va √2 fois plus vite en diagonale (avancer + se décaler) que tout droit. La vitesse maximale v (donnée par l'API)
// est celle de la diagonale ; pour un pas tout droit (avant, côté, arrière, par rapport à l'angle de vue envoyé avec la position),
// seulement v / √2. Entre les deux, v / √2 / cos(écart), écart = angle entre le pas et la direction droite la plus proche, + la
// rotation de la vue pendant le pas, + RT_DIR_SLACK. Un pas le long d'un axe du monde (à RT_AXIS près) garde v : glissade contre un
// mur, aide aux ponts (le jeu remet alors le pas sur l'axe sans changer la vitesse).
const RT_DIR_SLACK = 8 * Math.PI / 180;
const RT_AXIS = 2 * Math.PI / 180;
const RT_GAP = 0.3;      // secondes sans position : un blocage du réseau
const RT_GAP_KEEP = 5;
const RT_WAIT = 3;       // secondes : après un signalement, positions ignorées jusqu'à la réponse (« fix »), au plus
const RT_JUMP_GAP = 0.3; // secondes au moins entre deux grands sauts (Téléports à la suite : ~0,4 s). Un programme de vitesse x10 fait
                         // un « saut » à chaque position : seul le premier passe, les suivants vident la réserve
// Laisse : une fois la triche confirmée par l'anti-triche (« fix » : le jeu revient à sa dernière position acceptée), pendant RT_LEASH
// secondes, toute nouvelle infraction (vitesse, vol, nage) y renvoie aussitôt le jeu, sans repasser par l'anti-triche ni la noter de
// nouveau : un programme de vitesse ou de vol n'avance plus (avant : 3 s de libre après chaque signalement, 6 s pour le vol, et les
// positions trop loin de la dernière position du serveur étaient seulement ignorées, sans renvoi). Après un renvoi, les positions
// sont refusées jusqu'à ce que le jeu y soit revenu (RT_HOLD secondes au plus), puis contrôlées depuis là, avec RT_LEASH_BANK
// secondes de réserve et sans grand saut permis pendant RT_LEASH_NOJUMP secondes. Une position plus près du point de renvoi que
// l'endroit d'où il a été renvoyé (ou que les positions refusées depuis), mais trop loin pour la vitesse permise depuis le renvoi :
// le jeu y est revenu et en repart trop vite, renvoyé aussitôt.
const RT_LEASH = 10;
const RT_HOLD = 0.25;
const RT_LEASH_BANK = 0.5;
const RT_LEASH_NOJUMP = 2;
// Position du serveur : l'API renvoie aussi le jeu (contrôle toutes les 2 s : position refusée, retour à la dernière acceptée ou au
// dernier sol) et donne ce point au relais (paquet sp, anchors). Un grand pas qui arrive sur ce point (depuis moins de RT_ANCHOR_FRESH s,
// à 3 kubes + RT_ANCHOR_NEAR s de déplacement près) n'est pas de la triche : contrôlé depuis là (et point de renvoi de la laisse), sinon les deux renvois
// (relais et API) se renvoyaient le joueur l'un à l'autre.
const RT_ANCHOR_FRESH = 3;
const RT_ANCHOR_NEAR = 0.3;   // secondes à la vitesse permise (+ 3 kubes) : le pas qui suit la correction
// Vol en temps réel. Au sol, le jeu pose les pieds sur une hauteur entière (z = 5, pas 5,3). En l'air (z pas entier, sans nager
// ni être dans la lave), un saut dure au plus ~2 s (Ressort lancé du plafond puis chute jusqu'en bas) et monte d'au plus ~8,8 kubes
// (Ressort). Plus longtemps en l'air, ou plus haut que le dernier sol + RT_RISE : signalé à l'anti-triche (k = 'vol'), qui regarde le terrain
// (Ressort en dessous qui fait rebondir, eau, sol juste sous les pieds) avant de noter et de renvoyer le joueur sur le dernier sol.
// Les positions restent montrées aux autres (un joueur qui rebondit sur un Ressort est signalé sans être puni).
// Loin de la terre : depuis le dernier sol (pieds sur une hauteur entière, sans nager), le jeu ne laisse aller que
//  - en l'air, avant de toucher l'eau : un saut de Ressort ou une chute de falaise, RT_LEAP secondes à la vitesse maximale au plus ;
//  - une fois dans l'eau (bit 2 : nage, sauts hors de l'eau compris) : la nage, SWIM_MAX kubes (le double avec le Slip, « sm » donné
//    par l'API avec chaque position acceptée), + 15 % + 5. Au-delà : noyé dans le jeu, donc programme modifié (k = 'nage').
// Le décollage depuis l'eau garde le bit « nage » : le temps en l'air est compté quand même (z pas entier).
// Gravité : dans le jeu, en l'air, la vitesse de chute augmente de 0,03 kube par image (40 images/s), jusqu'à 0,9 : après le
// sommet d'un saut, on retombe d'au moins 24 t² kubes en t secondes (13,5 + 36 (t - 0,75) au-delà de 0,75 s), et on ne monte jamais
// plus de 0,6 s (Ressort). Avec RT_FALL_SLACK secondes de marge (positions qui arrivent en retard) : rester à la même hauteur ou
// monter plus longtemps, c'est voler (repéré en moins d'une seconde).
const RT_FALL_SLACK = 0.5;
const RT_RISE_T = 1.1;     // secondes de montée au plus (Ressort : 0,6) + marge
const RT_AIR = 3;          // secondes en l'air (le plus long saut légal : ~2 s)
const RT_LEAP = 2;         // secondes à la vitesse maximale : distance en l'air depuis la terre avant de toucher l'eau
const RT_SWIM = 64;        // kubes de nage tant que l'API n'a pas donné « sm » (avec le Slip)
const RT_AIR_STEP = 0.3;   // secondes comptées au plus entre deux positions (blocage du réseau, onglet en arrière-plan)
const RT_RISE = 10;        // kubes au-dessus du dernier sol
const RT_AIR_WAIT = 6;     // secondes entre deux signalements de vol
let tooFast = null;
// fn(r) : r.k = 'vitesse' { pid, play, x, y, d, t, max, v } (d kubes en t secondes, max : distance permise, v : vitesse maximale)
// ou 'vol' { pid, play, x, y, z, air, rise } (secondes en l'air, kubes au-dessus du dernier sol)
export function onTooFast(fn) { tooFast = fn; }
// fn(d) -> vrai si ce jeton vaut encore (rtAllowed, game/anticheat.mjs) : pas banni depuis, toujours admin s'il l'était, même partie.
// La signature seule ne suffisait pas : un jeton vaut 12 heures, un joueur banni se reconnectait avec le sien
let allowed = null;
export function onHello(fn) { allowed = fn; }
const RT_SAME = 3;         // connexions au plus par compte et par monde (une reconnexion peut arriver avant la fin de l'ancienne)
const report = r => { if (tooFast) Promise.resolve().then(() => tooFast(r)).catch(e => console.error('Kube temps réel (anti-triche) :', e.message)); };

// secret des jetons : KUBE_RT_SECRET, sinon tiré du secret du monde, sinon au hasard (les jetons ne survivent alors pas à un
// redémarrage : le jeu en redemande un tout seul)
const SECRET = cfg('rt_secret')
	|| (cfg('world_secret') ? crypto.createHmac('sha256', String(cfg('world_secret'))).update('kube-rt').digest('hex') : crypto.randomBytes(32).toString('hex'));
const sign = data => crypto.createHmac('sha256', String(SECRET)).update(data).digest('hex');
const sameSig = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const now = () => performance.now() / 1000;   // secondes, horloge monotone

// jeton de connexion au relais : identité signée. world : 'main' (monde partagé) ou 'museum' (Monde d'origine)
// vision : rayon de vision du joueur (server/game/vision.mjs), 0 pour un admin (pas de limite)
export function rtToken(me, play, world = 'main', vision = 0) {
	const body = Buffer.from(JSON.stringify({ pid: me.id, pseudo: me.pseudo, admin: !!me.is_admin && !me._acTest, inv: !!me.is_admin, play, w: world, v: vision, exp: Math.floor(Date.now() / 1000) + 43200 })).toString('base64url');
	return body + '.' + sign(body);
}
function checkToken(tok) {
	try {
		const i = tok.lastIndexOf('.');
		if (i < 0) return null;
		const body = tok.slice(0, i), sig = tok.slice(i + 1);
		if (!sameSig(sign(body), sig)) return null;
		const d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
		return (d.exp || 0) > Date.now() / 1000 ? d : null;
	} catch { return null; }
}

const clients = new Map();   // websocket -> état du joueur
const anchors = new Map();

function send(ws, msg) {
	if (ws.readyState !== ws.OPEN) return;
	try { ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch { }
}
function kick(ws, why) {
	send(ws, why ? { t: 'kick', why } : '{"t":"kick"}');
	try { ws.close(); } catch { }
}
function num(v, lo, hi) {
	v = Number(v);
	if (!Number.isFinite(v)) throw new Error('nombre');
	return Math.max(lo, Math.min(hi, v));
}
const int = v => { const n = Number(v || 0); if (!Number.isFinite(n)) throw new Error('nombre'); return Math.trunc(n); };

const mod = (a, b) => ((a % b) + b) % b;
// part de la vitesse maximale (celle de la diagonale) permise pour ce pas : de 1 / √2 (tout droit) à 1 (diagonale)
function dirFactor(dx, dy, a0, a1) {
	if (dx * dx + dy * dy < 0.09) return 1;
	const q = Math.PI / 2, th = Math.atan2(dy, dx), m = mod(th, q);
	if (Math.min(m, q - m) < RT_AXIS) return 1;
	const turn = mod(a1 - a0 + Math.PI, 2 * Math.PI) - Math.PI;
	const off = mod(th - (a0 + turn / 2), q);
	const phi = Math.min(Math.PI / 4, Math.min(off, q - off) + Math.abs(turn) / 2 + RT_DIR_SLACK);
	return 1 / Math.cos(phi) / Math.SQRT2;
}

function mvNew(st, x, y, ang, n, v, bank = RT_BANK) {
	return st.mv = { x, y, a: ang, t: n, bank: v * bank, d: 0, t0: n, jumps: [], gap: 0, gapEnd: 0, nojump: 0 };
}

// true, ou le signalement : position trop loin pour la vitesse du joueur
function speedOk(st, x, y, ang) {
	const a = anchors.get(st.id), v = a ? a[3] : 0;
	if (!(v > 0)) return true;   // vitesse pas encore donnée par l'API (première position acceptée, dans les 2 s)
	const n = now();
	const mv = st.mv;
	if (!mv) {
		// début de la connexion : un blocage d'avant la première position ne se voit pas, marge de 3 s (pas après un renvoi « fix »)
		const first = !st.mvSeen;
		st.mvSeen = true;
		const m2 = mvNew(st, x, y, ang, n, v);
		if (first) { m2.gap = 3; m2.gapEnd = n + RT_GAP_KEEP; }
		return true;
	}
	const dt = n - mv.t, d = Math.hypot(x - mv.x, y - mv.y);
	const f = dirFactor(x - mv.x, y - mv.y, mv.a, ang);
	mv.x = x; mv.y = y; mv.a = ang; mv.t = n;
	while (mv.jumps.length && n - mv.jumps[0] > 10) mv.jumps.shift();
	if (d > v * dt + RT_JUMP && mv.jumps.length < RT_JUMPS && (!mv.jumps.length || n - mv.jumps.at(-1) > RT_JUMP_GAP) && n > mv.nojump) {
		mv.jumps.push(n);
		return true;
	}
	// nouveau blocage : le plus long des blocages en cours, gardé RT_GAP_KEEP secondes après celui-ci
	if (dt > RT_GAP) { mv.gap = n > mv.gapEnd ? dt : Math.max(dt, mv.gap); mv.gapEnd = n + RT_GAP_KEEP; }
	const cap = v * f * (RT_BANK + (n <= mv.gapEnd ? mv.gap : 0));   // en secondes de la vitesse permise dans cette direction
	if (mv.bank + v * f * dt >= cap) { mv.d = 0; mv.t0 = n - dt; }   // réserve pleine : la mesure (distance d, depuis t0) repart d'ici
	mv.bank = Math.min(cap, mv.bank + v * f * dt) - d;
	mv.d += d;
	if (mv.bank >= -RT_DEBT) return true;
	return { d: mv.d, t: n - mv.t0, max: mv.d + mv.bank + RT_DEBT, v };   // max : distance permise sur la mesure, marge comprise
}

// kubes de chute au moins, t secondes après le sommet d'un saut (physique du jeu)
const fallMin = t => t <= 0 ? 0 : t <= 0.75 ? 24 * t * t : 13.5 + 36 * (t - 0.75);
function airReport(a, n, k, z, info) {
	a.n = 0; a.gz = z; a.ad = 0; a.sd = 0; a.wait = n + RT_AIR_WAIT; a.zmax = z; a.nmax = 0;
	return [k, info];
}
// vol et nage : voir RT_AIR. null, ou le signalement [genre, détails]
function airCheck(st, x, y, z, s) {
	const n = now();
	const anc = anchors.get(st.id), v = anc ? anc[3] : 0, sm = anc && anc.length > 4 ? anc[4] : RT_SWIM;
	// n : secondes en l'air, gz : hauteur du dernier sol, ad : kubes en l'air depuis la terre (avant l'eau), sd : kubes depuis l'eau,
	// wet : touché l'eau depuis la terre
	// zmax / nmax : sommet du saut en cours et le temps en l'air à ce moment
	const a = st.air ??= { t: n, n: 0, gz: z, p: null, wait: 0, down: false, ad: 0, sd: 0, wet: false, zmax: z, nmax: 0 };
	const dt = n - a.t;
	a.t = n;
	const p = a.p;
	if (p && p[0] === x && p[1] === y && p[2] === z) return null;   // immobile (jeu en pause, menu ouvert) : ni compté ni remis à zéro
	a.p = [x, y, z];
	const step = p ? Math.hypot(x - p[0], y - p[1]) : 0;
	const swim = !!(s & 2), ground = Math.abs(z - Math.round(z)) < 0.002;
	let land = ground && !swim;
	// noyade (4), lave (8) : le jeu s'en occupe ; saut d'un coup (Téléport, réveil, déplacé par un admin) : on repart d'ici
	if (s & 12 || step > 20) { Object.assign(a, { n: 0, gz: z, down: false, ad: 0, sd: 0, wet: swim, zmax: z, nmax: 0 }); return null; }
	if (!ground && p) {
		// rebond : il descendait et remonte, il a touché le sol (ou l'eau) entre deux positions (sauts à la suite, Ressort) : nouveau
		// saut, le temps en l'air et le sommet repartent d'ici (le point bas n'est presque jamais envoyé : le jeu ne reste qu'une image
		// au sol, et un Ressort relance à 0,7 kube par image). Point bas près d'une hauteur entière (0,7 au-dessus au plus), sans
		// nager : retour sur la terre (distance en l'air remise à zéro)
		if (z > p[2] && a.down) {
			a.n = 0; a.zmax = z; a.nmax = 0;
			if (p[2] - Math.floor(p[2]) < 0.7) { a.gz = p[2]; land = !swim; }
		}
		if (z !== p[2]) a.down = z < p[2];
	}
	if (land) {
		Object.assign(a, { n: 0, gz: ground ? z : a.gz, ad: 0, sd: 0, wet: false, zmax: z, nmax: 0 });
		if (ground) a.down = false;
		return null;
	}
	if (swim) a.wet = true;
	if (a.wet) a.sd += step; else a.ad += step;
	let fall = 0, need = 0;
	if (ground) { a.n = 0; a.gz = z; a.down = false; a.zmax = z; a.nmax = 0; }   // à la surface de l'eau
	else {
		a.n += Math.min(dt, RT_AIR_STEP);
		if (z >= a.zmax) { a.zmax = z; a.nmax = a.n; }
		fall = a.zmax - z; need = fallMin(a.n - a.nmax - RT_FALL_SLACK);
	}
	if (a.wait > n) return null;
	const rise = z - a.gz;
	if (a.n > RT_AIR || rise > RT_RISE || a.nmax > RT_RISE_T || fall < need - 0.5)
		return airReport(a, n, 'vol', z, { air: a.n, rise, up: a.nmax, fall, need });
	if (v > 0 && a.ad > v * RT_LEAP + 4) return airReport(a, n, 'vol', z, { air: a.n, rise, ad: a.ad, admax: v * RT_LEAP + 4 });
	if (a.sd > sm * 1.15 + 5) return airReport(a, n, 'nage', z, { sd: a.sd, sdmax: sm * 1.15 + 5 });
	return null;
}

// renvoyé en (x, y, z) : positions refusées jusqu'à son retour, puis contrôlées depuis là (voir RT_LEASH)
function leash(st, n, x, y, z) {
	const anc = anchors.get(st.id), v = anc ? anc[3] : 0;
	const lp = st.lastp;   // dernière position reçue : d'où il est renvoyé
	Object.assign(st, { lp: [x, y, z], leash: n + RT_LEASH, hold: [x, y, n, v, lp ? Math.hypot(lp[0] - x, lp[1] - y) : 0], rep: 0, air: null, mvSeen: true });
	mvNew(st, x, y, st.a || 0, n, v, RT_LEASH_BANK).nojump = n + RT_LEASH_NOJUMP;
}

// infraction : renvoi aussitôt si l'anti-triche a déjà confirmé une triche il y a moins de RT_LEASH s, sinon signalée
function caught(ws, st, n, k, x, y, z, info) {
	if (st.leash > n && st.lp) {
		const [lx, ly, lz] = st.lp;
		send(ws, { t: 'fix', x: lx, y: ly, z: lz });
		leash(st, n, lx, ly, lz);
		return;
	}
	report({ k, pid: st.id, play: st.play, x, y, z, ...info });
	if (k === 'vitesse') st.rep = n + RT_WAIT;   // positions refusées jusqu'à la réponse de l'anti-triche
}

// contrôles en temps réel d'une position du monde partagé ; false : refusée (pas montrée aux autres)
function checkMove(ws, st, x, y, z, s, ang) {
	const n = now();
	st.lastp = [x, y];
	const h = st.hold;
	if (h) {
		const dd = Math.hypot(x - h[0], y - h[1]), dmax = 3 + h[3] * (n - h[2]);
		if (dd <= dmax) st.hold = null;   // revenu au point de renvoi
		else if (dd < h[4] - 2 && st.leash > n) {   // revenu, mais en repart trop vite
			caught(ws, st, n, 'vitesse', x, y, z, { d: dd, t: n - h[2], max: dmax, v: h[3] });
			return false;
		} else if (n < h[2] + RT_HOLD) {   // pas encore revenu (la correction est en route) : encore plus loin
			h[4] = Math.max(h[4], dd);
			return false;
		} else st.hold = null;   // toujours pas revenu : contrôlé depuis le point de renvoi (mv), donc renvoyé de nouveau
	}
	if (st.rep) {
		if (st.rep > n) return false;   // signalé : en attente de la réponse de l'anti-triche
		st.rep = 0; st.mv = null;       // rien renvoyé : on repart d'ici
	}
	const anc = anchors.get(st.id), mv = st.mv;
	if (anc && mv && anc[3] > 0 && n - anc[2] < RT_ANCHOR_FRESH && Math.hypot(x - mv.x, y - mv.y) > RT_JUMP
		&& Math.hypot(x - anc[0], y - anc[1]) <= 3 + anc[3] * RT_ANCHOR_NEAR) {
		const leashed = st.leash > n;
		if (leashed) st.lp = [x, y, z];
		mvNew(st, x, y, ang, n, anc[3], leashed ? RT_LEASH_BANK : RT_BANK).nojump = mv.nojump;
		st.air = null;
		return true;
	}
	const r = speedOk(st, x, y, ang);
	if (r !== true) { caught(ws, st, n, 'vitesse', x, y, z, r); return false; }
	const r2 = airCheck(st, x, y, z, s);
	if (r2) { caught(ws, st, n, r2[0], x, y, z, r2[1]); return !st.hold; }   // vol signalé : encore montré ; renvoyé : refusé
	return true;
}

// ---------------------------------------------------------------- WebSocket : joueurs
export const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
wss.on('connection', ws => {
	let st = null, asked = false;
	ws.alive = true;
	ws.on('pong', () => { ws.alive = true; });
	// connexion qui ne s'identifie pas (jeton) dans les 10 s : fermée
	const timer = setTimeout(() => { if (st === null) ws.close(); }, 10000);
	const enter = d => {
		// une seule partie par compte et par monde (le musée ne coupe pas la partie normale)
		const w = d.w || 'main', mine = [...clients].filter(([, o]) => o.id === +d.pid && o.w === w);
		for (const [other, o] of mine) if (o.play !== d.play) kick(other);
		for (const [other] of mine.slice(0, Math.max(0, mine.length + 1 - RT_SAME))) other.close();   // les plus anciennes
		// near / editNear : autres joueurs et kubes posés / pris, seulement dans sa vision
		const v = Math.max(0, +d.v || 0);
		st = { id: +d.pid, n: String(d.pseudo).slice(0, 20), play: d.play, adm: d.admin ? 1 : 0, inv: d.inv ? 1 : 0, w,
			near: v ? Math.min(NEAR, v + 16) : NEAR, editNear: v ? v + 8 : EDIT_NEAR,
			x: null, y: 0, z: 0, a: 0, p: 0, s: 0, b: 0, dirty: false, seen: new Set(), act: 0 };
		clients.set(ws, st);
		send(ws, { t: 'welcome', id: st.id });
	};
	ws.on('message', (raw, isBinary) => {
		if (isBinary || raw.length > 2000) return;
		let m;
		try { m = JSON.parse(raw.toString('utf8')); } catch { return; }
		if (!m || typeof m !== 'object') return;
		const t = m.t;
		if (st === null) {
			if (asked) return;   // réponse de la base en attente
			asked = true;
			const d = t === 'hello' ? checkToken(String(m.token ?? '')) : null;
			const no = () => { send(ws, '{"t":"denied"}'); ws.close(); };   // le jeu redemande un jeton
			if (!d) { no(); return; }
			Promise.resolve().then(() => allowed ? allowed(d) : true).catch(e => { console.error('Kube temps réel (connexion) :', e.message); return false; })
				.then(ok => { if (ws.readyState === ws.OPEN) { if (ok) enter(d); else no(); } });
			return;
		}
		if (t === 'act') {   // geste (pose / prise de kube) : relayé aux joueurs proches, 10 par seconde au plus
			const n = now();
			if (st.x === null || st.s & 32 || n - st.act < 0.1) return;
			st.act = n;
			const msg = JSON.stringify({ t: 'act', id: st.id });
			for (const [ws2, o] of clients)
				if (o !== st && o.w === st.w && o.x !== null && Math.abs(o.x - st.x) <= NEAR && Math.abs(o.y - st.y) <= NEAR) send(ws2, msg);
			return;
		}
		if (t === 'pos') {
			try {
				// s : 1 sneak, 2 nage, 4 noyade, 8 lave, 16 épuisé, 32 caché ; b : kube en main
				const x = num(m.x, -1e7, 1e7), y = num(m.y, -1e7, 1e7);
				const u = { x, y, z: num(m.z, -10, 100), a: num(m.a, -100, 100),
					p: num(m.p ?? 0, -3, 3), s: int(m.s) & 63, b: int(m.b) & 255 };
				if (st.w === 'main' && !st.adm) {
					// pas encore de position du serveur (connexion, relais redémarré : elle arrive avec le polling suivant, 2 s au plus) :
					// rien n'est pris, sinon une position inventée ferait recevoir les joueurs et les kubes posés d'ailleurs
					if (!anchors.has(st.id)) return;
					// vitesse, vol, nage (signalés à l'anti-triche, ou renvoi aussitôt : voir RT_LEASH)
					if (!checkMove(ws, st, x, y, u.z, u.s, u.a)) return;
					// loin de la dernière position du serveur (Téléport : jusqu'au contrôle suivant) : pas montrée aux autres
					if (anchors.has(st.id)) {
						const [ax, ay, at] = anchors.get(st.id);
						if (Math.hypot(x - ax, y - ay) > ANCHOR_SLACK + ANCHOR_SPEED * Math.min(ANCHOR_AGE, now() - at)) return;
					}
				}
				Object.assign(st, u, { dirty: true });
			} catch { }
		}
	});
	ws.on('close', () => { clearTimeout(timer); if (st !== null) clients.delete(ws); });
	ws.on('error', () => { });
});

// ---------------------------------------------------------------- positions, 10 fois par seconde
let tick = 0;
function broadcastPositions() {
	tick++;
	const full = tick % 10 === 0;   // une fois par seconde : tout le monde, même immobile
	const snap = [...clients].filter(([, c]) => c.x !== null);
	if (!snap.length) return;
	// grille de cases de NEAR kubes : chacun ne regarde que les 9 cases autour de lui, pas tous les joueurs connectés
	const grid = new Map();
	for (const [, o] of snap) {
		if (o.s & 32 && o.adm) continue;   // admin « Invisible » : vu de personne, même des autres admins
		const k = `${o.w},${Math.floor(o.x / NEAR)},${Math.floor(o.y / NEAR)}`;
		if (!grid.has(k)) grid.set(k, []);
		grid.get(k).push(o);
	}
	const r = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
	for (const [ws, c] of snap) {
		// caché (bit 32) : il ne reçoit personne non plus, sauf un admin (option « Invisible » : il voit sans être vu)
		// (inv : vrai admin, même en test anti-triche : « Invisible » le cache sans l'empêcher de voir)
		if (c.s & 32 && !c.adm && !c.inv) {
			if (c.seen.size) { send(ws, { t: 'ps', l: [], gone: [...c.seen] }); c.seen = new Set(); }
			continue;
		}
		const gx = Math.floor(c.x / NEAR), gy = Math.floor(c.y / NEAR);
		let cand = [];
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (const o of grid.get(`${c.w},${gx + dx},${gy + dy}`) || []) {
					if (o === c || o.id === c.id || Math.abs(o.x - c.x) > c.near || Math.abs(o.y - c.y) > c.near) continue;
					if (o.s & 32 && !c.adm) continue;   // joueur caché (case « Joueurs » décochée) : seuls les admins le voient
					cand.push(o);
				}
		if (cand.length > MAX_SEEN) {   // foule : seulement les plus proches
			cand.sort((a, b) => ((a.x - c.x) ** 2 + (a.y - c.y) ** 2) - ((b.x - c.x) ** 2 + (b.y - c.y) ** 2));
			cand = cand.slice(0, MAX_SEEN);
		}
		const near = [], ids = new Set();
		for (const o of cand) {
			ids.add(o.id);
			if (full || o.dirty || !c.seen.has(o.id))
				near.push([o.id, o.n, r(o.x, 2), r(o.y, 2), r(o.z, 2), r(o.a, 3), r(o.p, 3), o.s, o.adm, o.b]);
		}
		const gone = [...c.seen].filter(id => !ids.has(id));
		c.seen = ids;
		if (near.length || gone.length) send(ws, { t: 'ps', l: near, gone });
	}
	for (const [, c] of snap) c.dirty = false;
}

// ---------------------------------------------------------------- messages de l'API (kubes, chat, positions acceptées, renvois)
export function publish(m) {
	const t = m.t;
	if (t === 'e') {   // kubes posés / pris (déjà validés et enregistrés par l'API)
		const l = m.l || [];
		if (!l.length) return;
		const [x0, y0] = l[0];
		const msg = JSON.stringify({ t: 'e', l });
		for (const [ws, c] of clients)
			if (c.w === 'main' && c.id !== m.by && (c.x === null ? c.adm : Math.hypot(c.x - x0, c.y - y0) < c.editNear)) send(ws, msg);
	} else if (t === 'chat') {   // message du chat (général, ou d'une zone : seulement les joueurs qui s'y trouvent)
		const zone = m.zone, src = m.from;
		const msg = JSON.stringify({ t: 'chat', ch: m.ch, zone: zone ?? null, m: m.m ?? null });
		for (const [ws, c] of clients) {
			// salon du musée (m) : seulement les visiteurs du musée ; général et zone : seulement le vrai monde
			if ((c.w === 'museum') !== (m.ch === 'm')) continue;
			if (m.ch === 'm') { send(ws, msg); continue; }
			if (m.ch === 'p') {   // proximité : à 50 zones au plus de la zone de l'auteur
				if ((c.x !== null && zone && Math.abs(Math.floor(c.x / 32) - zone[0]) <= CHAT_PROX && Math.abs(Math.floor(c.y / 32) - zone[1]) <= CHAT_PROX)
					|| c.id === (m.m || {}).pid) send(ws, msg);
				continue;
			}
			if (m.ch === 'g' || (c.x !== null && zone && Math.floor(c.x / 32) === zone[0] && Math.floor(c.y / 32) === zone[1])
				|| (c.x !== null && src && Math.hypot(c.x - src[0], c.y - src[1]) <= CHAT_NEAR)
				|| c.id === (m.m || {}).pid) send(ws, msg);
		}
	} else if (t === 'sp') {   // position acceptée par l'anti-triche (voir anchors), avec la vitesse maximale du joueur (speedOk)
		if (Number.isFinite(m.x) && Number.isFinite(m.y)) anchors.set(m.pid, [m.x, m.y, now(), Number(m.v) || 0, Number(m.sm) || RT_SWIM]);
		if (anchors.size > 5000) {   // joueurs partis depuis longtemps
			const n = now();
			for (const [k, v] of anchors) if (n - v[2] > 600) anchors.delete(k);
		}
	} else if (t === 'fix') {   // trop rapide (confirmé par l'anti-triche) : le jeu revient à sa dernière position acceptée
		const msg = JSON.stringify({ t: 'fix', x: m.x, y: m.y, z: m.z });
		for (const [ws, c] of clients) {
			if (c.id !== m.pid || c.w !== 'main') continue;
			if ([m.x, m.y, m.z].every(Number.isFinite)) leash(c, now(), m.x, m.y, m.z);   // voir RT_LEASH
			else c.mv = c.air = null;
			send(ws, msg);
		}
	} else if (t === 'chatdel') {
		const msg = JSON.stringify({ t: 'chatdel', id: m.id ?? null });
		for (const ws of clients.keys()) send(ws, msg);
	} else if (t === 'relog') {   // droits changés : connexion fermée, le jeu se reconnecte avec un jeton neuf
		for (const [ws, c] of clients) if (c.id === m.pid) ws.close();
	} else if (t === 'kick') {   // compte banni, ou Dématérialisateur utilisé (why = 'dtc') : déconnexion
		const why = m.why === 'dtc' ? 'dtc' : null;
		for (const [ws, c] of clients) if (c.id === m.pid) kick(ws, why);
	}
}

// ---------------------------------------------------------------- démarrage / arrêt
let timers = [];
export function start() {
	timers.push(setInterval(broadcastPositions, TICK));
	// connexions mortes (pas de réponse au ping en 20 s) : fermées
	timers.push(setInterval(() => {
		for (const ws of wss.clients) {
			if (!ws.alive) { ws.terminate(); continue; }
			ws.alive = false;
			try { ws.ping(); } catch { }
		}
	}, 20000));
}
export function stop() {
	for (const t of timers) clearInterval(t);
	timers = [];
	for (const ws of wss.clients) try { ws.close(1001); } catch { }
}
// demande de connexion WebSocket (serveur HTTP, événement « upgrade »)
export function upgrade(req, socket, head) {
	wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
}
export const connected = () => clients.size;
