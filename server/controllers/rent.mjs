// Location de zones 32 x 32 : louer, prolonger, droits donnés aux autres joueurs, exil (mégakube de 27 Téléports).
import { fail } from '../core/context.mjs';
import { jdec, jenc, int, bool, isObj, vals, trim, str, mbSubstr, tsSec, time, ymdhis } from '../core/values.mjs';
import { EXILE_REACH, B_TELEPORT } from '../game/constants.mjs';
import { activeRental, rentalRight, rentNear, canRent, rentalsFor, isPublicZone, exileReachOk, zoneAllows } from '../game/zones.mjs';
import { specialOk, worldBlocks, writeBlock, forgetUndo } from '../game/world.mjs';
import { playCheck, actPos } from '../game/anticheat.mjs';
import { needMe, lockMe, lockWorld, addTokens, rewardPoints } from '../game/players.mjs';
import { gameCfg, rentOffers } from '../game/settings.mjs';

// nouvelle location (ou exil) d'une zone : la ligne d'une ancienne location d'un AUTRE joueur, finie, est remise à neuf (nom,
// description, droits, photo, secret) ; prolonger sa propre zone garde tout
// une zone obtenue est d'abord cachée de la fiche publique (secret = 1) ; le locataire peut décocher la case dans louer
const RENT_UPSERT = `INSERT INTO rentals (zx, zy, player_id, until, exile, secret) VALUES (?, ?, ?, ?, ?, 1)
	ON CONFLICT (zx, zy) DO UPDATE SET until = EXCLUDED.until,
		exile = CASE WHEN EXCLUDED.exile = 1 THEN 1 WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.exile ELSE 0 END,
		name = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.name ELSE '' END,
		descr = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.descr ELSE '' END,
		rights = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.rights ELSE NULL END,
		secret = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.secret ELSE 1 END,
		photo_id = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.photo_id ELSE NULL END,
		player_id = EXCLUDED.player_id`;

// date de fin + n mois (comme strtotime('+n month') : le 31 janvier + 1 mois tombe début mars)
function addMonths(sec, n) {
	const d = new Date(sec * 1000);
	d.setUTCMonth(d.getUTCMonth() + n);
	return Math.floor(d.getTime() / 1000);
}

// limites de location (réglages du jeu rent_*) : un nouveau joueur (moins de rent_pts points de récompenses) loue ou prolonge au plus
// rent_new_days jours à l'avance et a au plus rent_new_zones zones en même temps ; tout le monde : rent_max_days jours à l'avance au plus.
// Les admins n'ont pas de limite. owner : le locataire (pas le gérant qui prolonge pour lui) ; newZone : zone qu'il n'a pas encore ;
// self : c'est lui qui paie (sinon un gérant). Les locations déjà payées ne changent pas.
async function rentLimits(ctx, owner, zx, zy, until, newZone, self) {
	if (owner.is_admin) return;
	const c = await gameCfg(ctx), need = int(c.rent_pts), pts = rewardPoints(owner), isNew = pts < need;
	const days = isNew ? int(c.rent_new_days) : int(c.rent_max_days);
	if (until > time() + days * 86400 + 60) {
		if (!isNew) fail(`Une zone ne se loue pas plus de ${days} jours à l'avance.`);
		fail(self ? `Nouveau joueur : une zone se loue ou se prolonge ${days} jours à l'avance au plus, tant que vous avez moins de ${need} points (vous en avez ${pts}). Choisissez une offre plus courte, ou prolongez plus tard.`
			: `Le locataire de cette zone est un nouveau joueur : sa location ne peut pas aller plus de ${days} jours à l'avance.`);
	}
	if (isNew && newZone) {
		const n = int(await ctx.db.val('SELECT COUNT(*) FROM rentals WHERE player_id = ? AND until > ? AND NOT (zx = ? AND zy = ?)', [owner.id, ymdhis(time()), zx, zy]));
		if (n >= int(c.rent_new_zones)) fail(`Nouveau joueur : ${c.rent_new_zones} zones louées au plus en même temps, tant que vous avez moins de ${need} points (vous en avez ${pts}).`);
	}
}

export async function rent(ctx) {
	const me = await lockMe(ctx, await needMe(ctx));
	const zx = ctx.int('zx'), zy = ctx.int('zy'), offer = ctx.str('offer', 10);
	const offers = await rentOffers(ctx);
	const o = Object.hasOwn(offers, offer) ? offers[offer] : null;
	if (!o) fail('Offre inconnue.');
	await lockWorld(ctx);   // une location à la fois : deux joueurs qui louaient la même zone au même instant payaient tous les deux
	// nouvelle location : seulement sur place, depuis la zone ou une des 8 autour. Prolonger sa zone : d'où l'on veut. Vérifié AVANT
	// tout le reste : de loin, la réponse est la même que la zone soit libre, louée ou publique (pas de sondage).
	// Un joueur qui a le droit « Gérer » prolonge aussi la location, avec ses jetons : la zone reste à son locataire.
	const cur = await activeRental(ctx, zx, zy);
	const mine = !!cur && cur.player_id === me.id;
	const manager = !!cur && !mine && rentalRight(cur, me, 'manage');
	if (!mine && !manager && !rentNear(me, zx, zy)) fail('Pour louer une zone, il faut être dessus dans le jeu, ou sur une zone juste à côté.');
	if (!manager && !(await canRent(ctx, me.id, zx, zy))) fail('Cette zone ne peut pas être louée : elle doit toucher une zone publique ou une zone déjà louée.');
	if (offer === 'special' && !(await specialOk(ctx, zx, zy))) fail('L\'offre spéciale est réservée aux zones de moins de 200 kubes (130 au sol).');
	if (me.tokens < o.price) fail('Pas assez de jetons.');
	const from = cur ? tsSec(cur.until) : time();
	const until = o.days ? from + o.days * 86400 : addMonths(from, o.months);
	await rentLimits(ctx, manager ? await ctx.db.one('SELECT * FROM players WHERE id = ?', [cur.player_id]) : me, zx, zy, until, !mine && !manager, !manager);
	if (manager) await ctx.db.q('UPDATE rentals SET until = ? WHERE zx = ? AND zy = ?', [ymdhis(until), zx, zy]);
	else await ctx.db.q(RENT_UPSERT, [zx, zy, me.id, ymdhis(until), 0]);
	await addTokens(ctx, me.id, -o.price, `Kube : location de la zone [${zx}][${zy}]`);
	const days = Math.round((until - from) / 86400);
	await ctx.db.q('UPDATE players SET st_rent = st_rent + ? WHERE id = ?', [days, me.id]);   // récompenses « jours de location »
	return { ok: true, until: until * 1000, days, rentals: await rentalsFor(ctx, me, true) };
}

export async function rentUpdate(ctx) {
	const me = await lockMe(ctx, await needMe(ctx));
	const zx = ctx.int('zx'), zy = ctx.int('zy'), r = await activeRental(ctx, zx, zy);
	const owner = !!r && r.player_id === me.id;
	if (!owner && !(r && rentalRight(r, me, 'manage'))) fail('Cette zone n\'est pas à vous.');
	// Droits : poser, prendre, dormir, gérer. Un gérant change les trois premiers, mais seul le locataire donne ou retire « Gérer » :
	// les gérants déjà nommés restent tels quels, et un gérant ne peut pas en nommer d'autres.
	const managers = new Map();
	if (!owner) for (const g of vals(jdec(r.rights))) if (isObj(g) && bool(g.manage)) managers.set(str(g.name).toLowerCase(), g);
	const rights = [];
	for (const g of vals(ctx.in.rights).slice(0, 50)) {
		if (!isObj(g)) continue;
		const name = mbSubstr(trim(str(g.name)), 0, 20);
		if (name === '') continue;
		const key = name.toLowerCase();
		if (managers.has(key)) { rights.push(managers.get(key)); managers.delete(key); continue; }
		if (name === '*') { if (!rights.some(x => x.name === '*')) rights.push({ name, put: bool(g.put), take: bool(g.take), sleep: false, manage: false }); continue; }   // Tout le monde : poser et prendre seulement
		rights.push({ name, put: bool(g.put), take: bool(g.take), sleep: bool(g.sleep), manage: owner && bool(g.manage) });
	}
	const list = [...rights, ...managers.values()].slice(0, 60);
	// secret : la zone n'apparaît pas sur la fiche publique du locataire ; absent = inchangé. Réservé au locataire.
	const secret = owner && Object.hasOwn(ctx.in, 'secret') ? (bool(ctx.in.secret) ? 1 : 0) : int(r.secret);
	// photo de la zone : une de SES photos (locataire ou gérant), prise dans cette zone, visible ; 0 = aucune ; absente = inchangée
	let photo = r.photo_id;
	if (Object.hasOwn(ctx.in, 'photo')) {
		photo = ctx.int('photo') || null;
		if (photo && !(await ctx.db.val('SELECT 1 FROM photos WHERE id = ? AND player_id = ? AND zx = ? AND zy = ? AND hidden = 0', [photo, me.id, zx, zy])))
			fail('Choisissez une de vos photos prises dans cette zone.');
	}
	await ctx.db.q('UPDATE rentals SET name = ?, descr = ?, rights = ?, secret = ?, photo_id = ? WHERE zx = ? AND zy = ?',
		[ctx.text('name', 40), ctx.text('desc', 300), jenc(list), secret, photo, zx, zy]);
	return { ok: true, rentals: await rentalsFor(ctx, me, true) };
}

// mégakube de 27 téléports : zone louée 100 jours, même isolée
export async function exile(ctx) {
	const me = await lockMe(ctx, await needMe(ctx));
	playCheck(me, ctx.in, true);
	await lockWorld(ctx);
	const ox = ctx.int('x'), oy = ctx.int('y'), oz = ctx.int('z');
	if (!me.is_admin) {
		const c = await actPos(ctx, me, ctx.in);
		if (!c || Math.hypot(ox + 1.5 - c[0], oy + 1.5 - c[1]) > 40) fail('Trop loin.');
	}
	const zx = Math.floor((ox + 1) / 32), zy = Math.floor((oy + 1) / 32);
	// tous les refus AVANT de retirer les 27 Téléports
	if (isPublicZone(zx, zy)) fail('Un exil est impossible sur une zone publique.');
	const r = await activeRental(ctx, zx, zy);
	if (r && r.player_id !== me.id) fail(`Cette zone est déjà louée par ${r.pseudo}.`);
	if (!(await exileReachOk(ctx, zx, zy))) fail(`Trop loin : un exil ne peut se faire qu'à ${EXILE_REACH} zones au plus d'une zone louée ou publique.`);
	const cells = [];
	for (let i = 0; i < 27; i++) cells.push([ox + i % 3, oy + Math.trunc(i / 3) % 3, oz + Math.trunc(i / 9)]);
	// les Téléports d'une zone voisine louée par un autre
	for (const [cx, cy] of cells) if (!(await zoneAllows(ctx, me, Math.floor(cx / 32), Math.floor(cy / 32), false))) fail('Zone louée par un autre joueur.');
	if (!me.is_admin) for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== B_TELEPORT) fail('Il faut 27 kubes Téléport.');
	// tout ou rien : si la location ne peut pas être enregistrée, les Téléports ne sont pas retirés
	const until = (r ? tsSec(r.until) : time()) + 100 * 86400;
	await rentLimits(ctx, me, zx, zy, until, !r, true);
	await ctx.transaction(async () => {
		for (const [x, y, z] of cells) await writeBlock(ctx, me, x, y, z, 0);
		await ctx.db.q(RENT_UPSERT, [zx, zy, me.id, ymdhis(until), 1]);
		await ctx.db.q('UPDATE players SET exiles_total = exiles_total + 1 WHERE id = ?', [me.id]);   // récompenses « Exils »
	});
	forgetUndo(await ctx.session(), cells);   // les Téléports retirés : U ne défait plus la pose du dernier
	// pas de jours de location comptés pour les récompenses : l'exil ne donne pas « Jour de location » (Twinpedia)
	return { ok: true, zone: [zx, zy], until: until * 1000, rentals: await rentalsFor(ctx, me, true) };
}
