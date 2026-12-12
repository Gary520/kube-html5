// Monde partagé : tuiles envoyées au jeu (à portée de vue seulement), grandes zones entières (admins), carte du site.
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fail, Binary } from '../core/context.mjs';
import { int, vals, bool, sameName, jenc } from '../core/values.mjs';
import { needMe, itemsOut, pinsOf, pinsColors, pinsAllowed, compassLvl, GPS_MAX, gpsOk, gpsOf, gpsList } from '../game/players.mjs';
import { mapZones, acExempt, marksOf } from '../game/anticheat.mjs';
import { canRent, rentNear, rentalsAll } from '../game/zones.mjs';
import { worldChunk, worldTile, worldTop, specialOk, generated } from '../game/world.mjs';
import { visCenter, visRange, claimOf } from '../game/vision.mjs';
import { rentOffers } from '../game/settings.mjs';
import { tileDist } from '../../src/js/vision.js';

const gzip = promisify(zlib.gzip);
const NO_STORE = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' };

// ------------------------------------------------------------------ tuiles (src/js/vision.js)
// t : [tx0, ty0, tx1, ty1, …] tuiles voulues (TILES_MAX au plus) ; p : [x, y] position du joueur ; d : distance de vue (admin).
// Réponse binaire (petit-boutiste) : f64 rev (dernière modification comptée), u16 n, puis pour chaque tuile demandée :
//   i32 tx, i32 ty, u8 0 = refusée (trop loin : le jeu la redemandera)
//                   u8 1, u32 taille, tuile compressée (voir world.mjs), u32 m, m x u16 case (x | y << 4 | z << 8), m x u8 kube
// Les kubes posés / pris sont ceux de world_edits au moment de rev ; les suivants arrivent par le polling et le temps réel.
const TILES_MAX = 256;
export async function tiles(ctx) {
	const me = await needMe(ctx);
	const want = vals(ctx.in.t).slice(0, TILES_MAX * 2).map(int);
	const free = acExempt(me);
	const c = free ? null : await visCenter(ctx, me, claimOf(ctx.in.p));
	const range = free ? Infinity : await visRange(ctx, me);
	const list = [], byZone = new Map();   // "bx,by" -> numéros des tuiles accordées
	for (let i = 0; i + 1 < want.length; i += 2) {
		const tx = want[i], ty = want[i + 1];
		const ok = free || (c !== null && tileDist(tx, ty, c[0], c[1]) <= range);
		const it = { tx, ty, ok, bx: tx >> 4, by: ty >> 4, t: (tx & 15) | ((ty & 15) << 4), edits: null, data: null };
		list.push(it);
		if (!ok) continue;
		const k = it.bx + ',' + it.by;
		if (!byZone.has(k)) byZone.set(k, new Set());
		byZone.get(k).add(it.t);
	}
	// la dernière modification est lue AVANT les kubes posés : un kube posé entre les deux arrivera aussi par le polling
	const rev = Number(await ctx.db.val('SELECT COALESCE(MAX(id), 0) FROM edit_log'));
	const edits = new Map();   // "bx,by,t" -> [cases..., kubes...]
	for (const [k, ts] of byZone) {
		const [bx, by] = k.split(',').map(Number), nums = [...ts];
		const rows = await ctx.db.rows(`SELECT addr, block FROM world_edits WHERE gx = ? AND gy = ?
			AND (((addr >> 4) & 15) | ((addr >> 8) & 240)) IN (${nums.map(() => '?').join(', ')})`, [bx, by, ...nums]);
		for (const [a, b] of rows) {
			const key = k + ',' + (((a >> 4) & 15) | ((a >> 8) & 240));
			let e = edits.get(key);
			if (!e) edits.set(key, e = []);
			e.push((a & 15) | (((a >> 8) & 15) << 4) | ((a >> 16) << 8), b);
		}
	}
	await ctx.db.release();   // la 1re génération d'une grande zone prend ~1 s : la connexion à la base sert à d'autres pendant ce temps
	let size = 10;
	await Promise.all(list.map(async it => {
		size += 9;
		if (!it.ok) return;
		// grande zone impossible à générer : tuile refusée (le jeu la redemandera), les autres partent quand même
		try { it.data = await worldTile(it.bx, it.by, it.t, free); } catch (e) { it.ok = false; return; }
		it.edits = edits.get(`${it.bx},${it.by},${it.t}`) || [];
		size += 8 + it.data.length + it.edits.length / 2 * 3;
	}));
	const out = Buffer.allocUnsafe(size);
	let o = out.writeDoubleLE(rev, 0);
	o = out.writeUInt16LE(list.length, o);
	for (const it of list) {
		o = out.writeInt32LE(it.tx, o);
		o = out.writeInt32LE(it.ty, o);
		o = out.writeUInt8(it.ok ? 1 : 0, o);
		if (!it.ok) continue;
		o = out.writeUInt32LE(it.data.length, o);
		o += it.data.copy(out, o);
		const e = it.edits, m = e.length / 2;
		o = out.writeUInt32LE(m, o);
		for (let i = 0; i < m; i++) o = out.writeUInt16LE(e[2 * i], o);
		for (let i = 0; i < m; i++) o = out.writeUInt8(e[2 * i + 1], o);
	}
	return new Binary(out, NO_STORE);
}

// ------------------------------------------------------------------ grandes zones entières : admins seulement (carte de l'admin)
// une grande zone 256 x 256 (binaire : deflate brut de [biome 64 Ko][kubes 2 Mo])
export async function chunk(ctx) {
	const me = await needMe(ctx);
	const bx = ctx.int('bx'), by = ctx.int('by');
	if (!acExempt(me)) fail('Réservé aux admins.', 403);
	await ctx.db.release();   // la 1re génération d'une grande zone prend ~1 s : la connexion à la base sert à d'autres pendant ce temps
	return new Binary(await worldChunk(bx, by), NO_STORE);
}
// modifications des joueurs dans une grande zone 256 x 256 (admins, comme « chunk »)
export async function zone(ctx) {
	const me = await needMe(ctx);
	const bx = ctx.int('bx'), by = ctx.int('by');
	if (!acExempt(me)) fail('Réservé aux admins.', 403);
	const rev = await ctx.db.val('SELECT COALESCE(MAX(id), 0) FROM edit_log');   // lue avant la liste : rien ne peut tomber entre les deux
	const rows = await ctx.db.rows('SELECT addr, block FROM world_edits WHERE gx = ? AND gy = ?', [bx, by]);
	const edits = new Array(rows.length * 2);
	for (let i = 0; i < rows.length; i++) { edits[2 * i] = rows[i][0]; edits[2 * i + 1] = rows[i][1]; }
	return { edits, rev };
}
// carte du site : vue du dessus d'une grande zone, seulement pour les zones que le joueur connaît (binaire, compressé)
export async function maptop(ctx) {
	const me = await needMe(ctx);
	const bx = ctx.int('bx'), by = ctx.int('by');
	let zones;
	// carte de l'admin (have = 1) : seulement les grandes zones déjà générées (réponse vide sinon), pour que parcourir la
	// carte ne fasse pas générer tout le monde
	if (me.is_admin && ctx.int('have') && !generated(bx, by)) return new Binary(Buffer.alloc(0), NO_STORE);
	if (me.is_admin) {
		zones = new Set();
		for (let zy = 0; zy < 8; zy++) for (let zx = 0; zx < 8; zx++) zones.add(`${bx * 8 + zx},${by * 8 + zy}`);
	} else zones = await mapZones(ctx, me);
	const data = await gzip(await worldTop(ctx, bx, by, zones), { level: 6 });   // 192 Ko, surtout des zéros : quelques Ko compressés
	return new Binary(data, { ...NO_STORE, 'Content-Encoding': 'gzip' });
}
// zones 32 x 32 que la carte du site peut montrer à ce joueur
export async function mapZonesAction(ctx) {
	const me = await needMe(ctx);
	// positions passées (avant minuit, avant le DTC, dernière mort) : Boussole niveau 2, administrateurs compris
	const items = itemsOut(me);
	return { zones: me.is_admin ? null : [...(await mapZones(ctx, me))], marks: compassLvl(items) >= 2 ? marksOf(me) : {}, pins: pinsOf(me).slice(0, pinsAllowed(items)) };
}
// repères de la Boussole : { pins: [{ x, y, t, c }] } remplace la liste (niveau 3 : 1, niveau 4 : 3 ; coordonnées en kubes)
export async function pinsAction(ctx) {
	const me = await needMe(ctx);
	const max = pinsAllowed(itemsOut(me));
	if (!max) fail('Il faut la Boussole Club’Mer niveau 3 pour poser des repères.');
	const l = Array.isArray(ctx.in.pins) ? ctx.in.pins : [];
	if (l.length > max) fail(`${max} repères au plus avec votre Boussole.`);
	const LIM = 1 << 24, now = Date.now();
	const pins = pinsColors(l.map(q => ({ x: Number(q?.x), y: Number(q?.y), t: int(q?.t) || now, c: q?.c === undefined ? -1 : int(q.c) }))
		.filter(q => Number.isFinite(q.x) && Number.isFinite(q.y) && Math.abs(q.x) < LIM && Math.abs(q.y) < LIM)
		.map(q => ({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10, t: Math.min(q.t, now), c: q.c })));
	await ctx.db.q('UPDATE players SET pins = ? WHERE id = ?', [pins.length ? jenc(pins) : null, me.id]);
	return { ok: true, pins };
}
// Balise GPS : { add: pseudo } ajoute un ami, { rm: id } le retire ; sans rien, la liste. Réponse : { list, max, on } (on : Boussole
// niveau 4, les positions des amis réciproques sont dans la liste). Tout le monde peut tenir sa liste (pour être vu de ses amis).
export async function gpsAction(ctx) {
	const me = await needMe(ctx);
	let ids = gpsOf(me), changed = false;
	if (typeof ctx.in.add === 'string') {
		const pseudo = ctx.in.add.trim();
		if (!pseudo) fail('Indiquez le pseudo de votre ami.');
		const f = await ctx.db.one('SELECT id FROM players WHERE LOWER(pseudo) = LOWER(?) AND banned = 0 AND is_guest = 0', [pseudo.slice(0, 40)]);
		if (!f) fail(`Aucun joueur nommé « ${pseudo.slice(0, 40)} ».`);
		if (int(f.id) === int(me.id)) fail('Vous ne pouvez pas vous ajouter vous-même.');
		if (!ids.includes(int(f.id))) {
			if (ids.length >= GPS_MAX) fail(`${GPS_MAX} amis au plus : retirez-en un d'abord.`);
			ids.push(int(f.id)); changed = true;
		}
	}
	if (ctx.in.rm !== undefined) { const n = ids.length; ids = ids.filter(i => i !== int(ctx.in.rm)); changed ||= ids.length !== n; }
	if (changed) {
		me.gps = ids.length ? jenc(ids) : null;
		await ctx.db.q('UPDATE players SET gps = ? WHERE id = ?', [me.gps, me.id]);
	}
	const on = gpsOk(itemsOut(me));
	return { list: await gpsList(ctx, me, on), max: GPS_MAX, on };
}
// page « louer » : la zone remplit-elle les conditions de l'offre spéciale ? Seulement pour une zone qu'il peut louer et près de lui
// (sinon on pourrait sonder la carte, ou trouver les zones louées, même secrètes, par la réponse)
export async function zoneInfo(ctx) {
	const me = await needMe(ctx);
	const zx = ctx.int('zx'), zy = ctx.int('zy');
	// sa zone, ou une zone qu'il gère : il la prolonge de partout, avec la même offre où qu'il soit
	const r = (await rentalsAll(ctx)).find(r => r.zx === zx && r.zy === zy);
	const own = !!r && (r.ownerId === me.id || r.rights.some(g => g && bool(g.manage) && sameName(g.name ?? '', me.pseudo)));
	// prices : loyers réglés dans l'admin, affichés par la page
	const prices = Object.fromEntries(Object.entries(await rentOffers(ctx)).map(([k, o]) => [k, o.price]));
	return { special: (own || rentNear(me, zx, zy)) && await canRent(ctx, me.id, zx, zy) && await specialOk(ctx, zx, zy), prices };
}
