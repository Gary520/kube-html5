// Admin : réglages du jeu (table settings) — kubes rachetés par la boutique, prix des objets, règles et affichage par défaut,
// jetons des récompenses.
import { fail } from '../../core/context.mjs';
import { int, str, bool, isObj, vals, trim, mbSubstr } from '../../core/values.mjs';
import { SHOP, RARE_SELL, SELL_DAY_CAP, GAME_DEFAULTS, shopHas } from '../../game/constants.mjs';
import { setSetting, rareShop, sellCap, shopPrices, gameCfg, rewardsList } from '../../game/settings.mjs';
import { BONUS5_HOURS } from '../../game/players.mjs';

const entries = v => isObj(v) ? Object.entries(v) : [];

export async function shop(ctx) {
	return { list: await rareShop(ctx), cap: await sellCap(ctx), defaults: RARE_SELL, defaultCap: SELL_DAY_CAP };
}
// kubes rachetés par la boutique : liste, prix, descriptions, plafond par jour
export async function shopSet(ctx) {
	const list = [], seen = new Set();
	for (const r of vals(ctx.in.list).slice(0, 77)) {
		if (!isObj(r)) continue;
		const id = int(r.id ?? 0), price = int(r.price ?? 0);
		if (id < 1 || id > 77 || seen.has(id)) continue;
		if (price < 1 || price > 100000) fail(`Prix invalide pour le kube n° ${id} (1 à 100 000 jetons).`);
		seen.add(id);
		list.push({ id, price, desc: mbSubstr(trim(str(r.desc)), 0, 200) });
	}
	const cap = ctx.int('cap');
	if (cap < 0 || cap > 1000000) fail('Plafond invalide.');
	await setSetting(ctx, 'rare_shop', list);
	await setSetting(ctx, 'sell_cap', cap);
	return { ok: true };
}

// prix d'achat des objets : actuels et d'origine
export async function prices(ctx) {
	const defaults = {};
	for (const [id, levels] of Object.entries(SHOP)) for (const [lv, p] of Object.entries(levels)) defaults[`${id}:${lv}`] = p;
	return { prices: await shopPrices(ctx), defaults };
}
export async function pricesSet(ctx) {
	const set = {};
	for (const [k, v] of entries(ctx.in.prices)) {
		const [id, lv = ''] = k.split(':');
		if (!shopHas(id, int(lv))) continue;
		const n = int(v);
		if (n < 0 || n > 1000000) fail('Prix invalide (0 à 1 000 000 jetons).');
		set[`${id}:${int(lv)}`] = n;
	}
	await setSetting(ctx, 'shop_prices', set);
	return { ok: true };
}

export async function game(ctx) { return { cfg: await gameCfg(ctx), defaults: GAME_DEFAULTS }; }
// réglages du jeu : affichage par défaut des joueurs, règles
const LIMITS = { welcome: [0, 100000], bonus: [0, 100000], bonus5: [0, 100000], bonus5h: [1, 24], energy: [1, 10000], chests: [0, 10000], megakubes: [0, 10000], dolmen_mk: [0, 100000], dolmen_touch: [0, 100000],
	rent_pts: [0, 100000], rent_new_days: [1, 3650], rent_new_zones: [1, 1000], rent_max_days: [7, 3650],
	rent_special: [0, 1000000], rent_week: [0, 1000000], rent_month: [0, 1000000], rent_six: [0, 1000000] };
export async function gameSet(ctx) {
	const v = isObj(ctx.in.cfg) ? ctx.in.cfg : {}, c = {};
	for (const k of ['hd', 'players', 'names', 'mouse']) c[k] = bool(v[k]);
	const fov = int(v.fov ?? 0), dist = int(v.viewdist ?? 96), zoom = str(v.zoom ?? '1');
	c.fov = [0, 70, 90, 110].includes(fov) ? fov : 0;
	c.viewdist = [96, 160, 256, 384, 512].includes(dist) ? dist : 96;
	c.zoom = ['1', '1.25', '1.5', '1.75', '2', 'fit'].includes(zoom) ? zoom : '1';
	for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
		const n = int(v[k] ?? GAME_DEFAULTS[k]);
		if (n < lo || n > hi) fail(`Valeur invalide pour « ${k} » (${lo} à ${hi}).`);
		c[k] = n;
	}
	if (!BONUS5_HOURS.includes(c.bonus5h)) fail('Intervalle du bonus régulier : 1, 2, 3, 4, 6, 8, 12 ou 24 heures.');
	await setSetting(ctx, 'game', c);
	return { ok: true };
}

export async function rewards(ctx) { return { list: await rewardsList(ctx) }; }
// jetons donnés pour chaque récompense ("stat:seuil" -> jetons ; 0 = rien)
export async function rewardsSet(ctx) {
	const keys = new Set((await rewardsList(ctx)).map(r => r.key)), set = {};
	for (const [k, v] of entries(ctx.in.tokens)) {
		if (!keys.has(k)) continue;
		const n = int(v);
		if (n < 0 || n > 100000) fail('Jetons invalides (0 à 100 000).');
		set[k] = n;
	}
	await setSetting(ctx, 'rewards', set);
	return { ok: true };
}
