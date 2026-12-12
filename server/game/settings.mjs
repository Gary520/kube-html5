// Réglages modifiables dans l'admin (table settings, valeurs JSON) : règles du jeu, prix de la boutique, jetons des récompenses,
// kubes rachetés. Gardés en mémoire (une minute au plus, effacés dès que l'admin les change) : la plupart des actions en lisent.
import { jdec, jenc, int, isObj } from '../core/values.mjs';
import { GAME_DEFAULTS, REWARDS, SHOP, RARE_SELL_LIST, SELL_DAY_CAP, RENT_OFFERS } from './constants.mjs';

const TTL = 60000;
const cache = new Map();   // clé -> { raw (texte JSON ou null), at }

export async function setting(ctx, k, def = null) {
	let c = cache.get(k);
	if (!c || Date.now() - c.at > TTL) {
		c = { raw: await ctx.db.val('SELECT v FROM settings WHERE k = ?', [k]), at: Date.now() };
		cache.set(k, c);
	}
	return c.raw === null ? def : jdec(c.raw, def);   // relu à chaque fois : l'appelant peut modifier ce qu'il reçoit
}
export async function setSetting(ctx, k, v) {
	await ctx.db.upsert('settings', { k, v: jenc(v) }, ['k'], ['v']);
	cache.delete(k);
	delete ctx.cache.gameCfg; delete ctx.cache.shopPrices; delete ctx.cache.rareShop;
}

// offres de location avec les loyers réglés dans l'admin (réglages rent_special, rent_week, rent_month, rent_six)
export async function rentOffers(ctx) {
	const c = await gameCfg(ctx), o = {};
	for (const [k, v] of Object.entries(RENT_OFFERS)) o[k] = { ...v, price: Math.trunc(Number(c['rent_' + k] ?? v.price)) };
	return o;
}
// règles du jeu : valeurs de l'admin (seulement les clés connues), sinon celles d'origine
export async function gameCfg(ctx) {
	if (!ctx.cache.gameCfg) {
		const set = await setting(ctx, 'game', {}), c = { ...GAME_DEFAULTS };
		if (isObj(set)) for (const k of Object.keys(GAME_DEFAULTS)) if (Object.hasOwn(set, k)) c[k] = set[k];
		ctx.cache.gameCfg = c;
	}
	return ctx.cache.gameCfg;
}

// kubes rachetés par la boutique : [{ id, price, desc }, …] (par défaut RARE_SELL_LIST)
export async function rareShop(ctx) {
	if (!ctx.cache.rareShop) {
		let list = await setting(ctx, 'rare_shop', null);
		if (!Array.isArray(list)) list = RARE_SELL_LIST.map(([id, price]) => ({ id, price, desc: '' }));
		ctx.cache.rareShop = list;
	}
	return ctx.cache.rareShop;
}
// kube -> jetons par kube
export async function rareSell(ctx) {
	const m = new Map();
	for (const r of await rareShop(ctx)) m.set(int(r.id), int(r.price));
	return m;
}
export async function sellCap(ctx) { return int(await setting(ctx, 'sell_cap', SELL_DAY_CAP)); }

// prix d'achat : "objet:niveau" -> jetons (réglés dans l'admin, sinon ceux de SHOP)
export async function shopPrices(ctx) {
	if (!ctx.cache.shopPrices) {
		const set = await setting(ctx, 'shop_prices', {}), m = {};
		for (const [id, levels] of Object.entries(SHOP))
			for (const [lv, p] of Object.entries(levels)) m[`${id}:${lv}`] = isObj(set) && set[`${id}:${lv}`] !== undefined && set[`${id}:${lv}`] !== null ? int(set[`${id}:${lv}`]) : p;
		ctx.cache.shopPrices = m;
	}
	return ctx.cache.shopPrices;
}

// récompenses avec les jetons réglés dans l'admin ("stat:seuil" -> jetons)
export async function rewardsList(ctx) {
	const set = await setting(ctx, 'rewards', {});
	return REWARDS.map(([k, n, tok, label]) => {
		const key = `${k}:${n}`, v = isObj(set) ? set[key] : undefined;
		return { key, label, tokens: v !== undefined && v !== null ? int(v) : tok, default: tok };
	});
}


// annonce générale de l'admin, montrée sur le site et en jeu
// { text, until (ms, 0 = sans fin), at (ms : sert à ne la montrer qu'une fois aux joueurs qui l'ont fermée) }
export async function announceGet(ctx) {
	const a = await setting(ctx, 'announce', null);
	if (!isObj(a) || !a.text || (a.until && a.until < Date.now())) return null;
	return { text: a.text, at: Number(a.at) || 0 };
}
