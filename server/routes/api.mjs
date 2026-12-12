// API JSON du jeu et du site : POST <base>api/<action> avec un corps JSON (en-tête X-Kube: 1). Réponse JSON ({ error } en cas de
// refus), ou binaire pour les grandes zones du monde et la carte. Connexion Eternaltwin : GET <base>auth/etwin.
import express from 'express';
import pg from 'pg';
import { Ctx, HttpError, Binary, fail } from '../core/context.mjs';
import { publish } from '../realtime.mjs';
import { needAdmin } from '../game/players.mjs';
import * as account from '../controllers/account.mjs';
import * as game from '../controllers/game.mjs';
import * as shop from '../controllers/shop.mjs';
import * as world from '../controllers/world.mjs';
import * as chat from '../controllers/chat.mjs';
import * as rent from '../controllers/rent.mjs';
import * as forum from '../controllers/forum.mjs';
import * as photos from '../controllers/photos.mjs';
import * as profile from '../controllers/profile.mjs';
import * as notifs from '../controllers/notifs.mjs';
import * as messages from '../controllers/messages.mjs';
import { etwinAuth, etwinNew, etwinClaim } from '../controllers/etwin.mjs';
import { devLogin, devLoginOn } from '../controllers/devlogin.mjs';
import * as dashboard from '../controllers/admin/dashboard.mjs';
import * as act from '../controllers/admin/act.mjs';
import * as settings from '../controllers/admin/settings.mjs';
import * as moderation from '../controllers/admin/moderation.mjs';
import * as gifts from '../controllers/admin/gifts.mjs';
import * as tools from '../controllers/admin/tools.mjs';
import * as journal from '../controllers/admin/journal.mjs';
import * as patchnotes from '../controllers/patchnotes.mjs';
import * as pat from '../controllers/pat.mjs';

// ------------------------------------------------------------------ actions
const ADMIN = {
	stats: dashboard.stats, gfx: dashboard.gfx, players: dashboard.players, player: dashboard.player, positions: dashboard.positions,
	act: act.act,
	shop: settings.shop, shop_set: settings.shopSet, prices: settings.prices, prices_set: settings.pricesSet,
	game: settings.game, game_set: settings.gameSet, rewards: settings.rewards, rewards_set: settings.rewardsSet,
	cheats: moderation.cheats, cheat_clear: moderation.cheatClear, mod_list: moderation.modList, mod_set: moderation.modSet,
	msg_reports: moderation.msgReports, msg_report_thread: moderation.msgReportThread, msg_report_done: moderation.msgReportDone,
	gifts: gifts.gifts, gifts_land: gifts.giftsLand, gifts_gen: gifts.giftsGen, gifts_drop: gifts.giftsDrop, gifts_clear: gifts.giftsClear,
	rollback: tools.rollback, rentals: tools.rentals, rental_set: tools.rentalSet, status: tools.status,
	tokens_all: tools.tokensAll, activity: dashboard.activity,
	log: journal.log, zone_who: journal.zoneWho, announce: journal.announce, announce_set: journal.announceSet,
	patchnotes: patchnotes.adminList, patchnote_save: patchnotes.adminSave, patchnote_delete: patchnotes.adminDelete,
};
const ACTIONS = {
	// comptes
	me: account.meAction, register: account.register, guest: account.guest, login: account.login, logout: account.logout,
	etwin_new: etwinNew, etwin_claim: etwinClaim,
	// jetons d'accès personnels des applications (Ma page)
	pat_list: pat.patList, pat_create: pat.patCreate, pat_revoke: pat.patRevoke,
	rename: account.rename, avatar_set: account.avatarSet, avatar_remove: account.avatarRemove, password: account.password,
	// partie
	play: game.play, rt_museum: game.rtMuseum, rt_token: game.rtTokenAction, ac_test: game.acTest, save: game.save, poll: game.poll, set: game.set,
	mk: game.mk, dolmen: game.dolmen, dolmen_del: game.dolmenDel,
	// jetons, boutique, apparence
	bonus: shop.bonus, bonus5: shop.bonus5, history: shop.historyPage, look_set: shop.lookSet, looks: shop.looks, buy: shop.buy, dtc: shop.dtc, defaults: shop.defaults,
	shop_prices: shop.shopPricesAction, rewards: shop.rewards, chat_color: shop.chatColorSet, rare: shop.rare, sell: shop.sell,
	// monde et carte
	chunk: world.chunk, zone: world.zone, tiles: world.tiles, maptop: world.maptop, map_zones: world.mapZonesAction, pins: world.pinsAction, gps: world.gpsAction, zone_info: world.zoneInfo,
	// chat, locations, forums, photos, page publique d'un joueur
	chat_send: chat.chatSend, chat_history: chat.chatHistory, chat_death: chat.chatDeath,
	rent: rent.rent, rent_update: rent.rentUpdate, exile: rent.exile,
	forum_list: forum.forumList, forum_thread: forum.forumThread, forum_new: forum.forumNew, forum_reply: forum.forumReply, forum_read_all: forum.forumReadAll,
	forum_delete: forum.forumDelete, forum_edit: forum.forumEdit, player_search: forum.playerSearch, zforum: forum.zforum, zforum_post: forum.zforumPost, zforum_delete: forum.zforumDelete,
	photo_add: photos.photoAdd, photo_gallery: photos.photoGallery, photo_list: photos.photoList, photo_get: photos.photoGet,
	photo_like: photos.photoLike, photo_comment: photos.photoComment, photo_uncomment: photos.photoUncomment,
	photo_rename: photos.photoRename, photo_delete: photos.photoDelete,
	player_page: profile.playerPage, ranking: profile.ranking,
	// notifications (enveloppe de la barre du haut)
	notifs: notifs.notifs, notif_read: notifs.notifReadAction, notif_prefs: notifs.notifPrefsAction,
	// patchnotes (page nouveautes)
	patchnotes: patchnotes.patchnotes,
	// messagerie entre joueurs (enveloppe)
	msg_list: messages.msgList, msg_thread: messages.msgThread, msg_new: messages.msgNew, msg_reply: messages.msgReply,
	msg_delete: messages.msgDelete, msg_blocks: messages.msgBlocks, msg_report: messages.msgReport,
};
// chaque action admin qui change quelque chose est notée dans le journal des admins (admin_log)
// (jamais avec un jeton d'accès personnel : seulement connecté au site)
for (const [k, fn] of Object.entries(ADMIN)) ACTIONS['admin_' + k] = async ctx => {
	const me = await needAdmin(ctx);
	if (ctx.pat) fail('Réservé au site.', 403, { code: 'site_only' });
	const target = await journal.adminTarget(ctx, k);
	const out = await fn(ctx, me);
	await journal.adminLog(ctx, me, k, target, out);
	return out;
};

// ------------------------------------------------------------------ exécution d'une requête
// jamais de détail (chemins, requêtes) dans la réponse : seulement dans le journal du serveur
function errorBody(e, what) {
	if (e instanceof HttpError) return [e.status, e.body];
	if (e?.type === 'entity.too.large') return [413, { error: 'Envoi trop gros.' }];
	console.error(`Kube ${what} :`, e?.stack || e);
	if (e instanceof pg.DatabaseError) return [500, { error: 'Erreur de base de données.' }];
	return [500, { error: 'Erreur du serveur.' }];
}

// fn(ctx) -> objet (JSON) ou Binary ; la session part avec la réponse, les kubes modifiés vont au temps réel après
async function run(req, res, fn, input, what) {
	const ctx = new Ctx(req, res, input);
	let status = 200, out;
	try {
		out = await fn(ctx);
	} catch (e) {
		[status, out] = errorBody(e, what);
		await ctx.db.release().catch(() => { });   // transaction éventuelle annulée avant d'enregistrer la session
	}
	try {
		await ctx.commit();
	} catch (e) {
		[status, out] = errorBody(e, what);
	}
	await ctx.close();
	// kubes modifiés pendant la requête : un envoi au temps réel par lot de 150
	for (let i = 0; i < ctx.rtEdits.length; i += 150) publish({ t: 'e', by: ctx.rtBy, l: ctx.rtEdits.slice(i, i + 150) });
	if (res.headersSent) return;
	if (out instanceof Binary) {
		res.status(out.status).set(out.headers).send(out.data);
		return;
	}
	res.status(status).set('Cache-Control', 'no-store').type('application/json; charset=utf-8').send(JSON.stringify(out));
}

// corps JSON ; illisible ou pas un objet : {}
function body(req) {
	if (!Buffer.isBuffer(req.body) || !req.body.length) return {};
	try {
		const v = JSON.parse(req.body.toString('utf8'));
		return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
	} catch { return {}; }
}

async function api(req, res, action) {
	// simple protection CSRF : en-tête ajouté par le client (un autre site ne peut pas l'envoyer sans permission)
	if (req.get('X-Kube') !== '1') return res.status(403).set('Cache-Control', 'no-store').json({ error: 'Requête refusée.' });
	const fn = typeof action === 'string' && Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
	if (!fn) return res.status(404).set('Cache-Control', 'no-store').json({ error: 'Action inconnue.' });
	await run(req, res, fn, body(req), 'API');
}

export function apiRouter() {
	const r = express.Router({ caseSensitive: true, strict: true });
	const raw = express.raw({ type: () => true, limit: '8mb' });   // photos et avatars envoyés par les joueurs
	// connexion Eternaltwin (et son ancienne adresse, peut-être encore déclarée chez Eternaltwin comme adresse de retour)
	const auth = (req, res) => run(req, res, etwinAuth, req.query, 'etwin');
	r.get('/auth/etwin', auth);
	r.get('/api/etwin.php', auth);
	// connexion de test comme joueur normal : seulement en local (KUBE_DEV_LOGIN=1, voir controllers/devlogin.mjs)
	if (devLoginOn()) r.get('/dev/login', (req, res) => run(req, res, devLogin, req.query, 'dev'));
	// anciennes adresses (api/index.php?a=…) : pages encore ouvertes pendant une mise à jour
	r.all('/api/index.php', raw, (req, res) => api(req, res, req.query.a));
	r.all('/api/:action', raw, (req, res) => api(req, res, req.params.action));
	// envoi refusé par express.raw (trop gros) : réponse JSON comme les autres refus
	r.use((err, req, res, next) => {
		if (res.headersSent) return next(err);
		const [status, out] = errorBody(err, 'API');
		res.status(err?.status && err.status < 500 ? err.status : status).set('Cache-Control', 'no-store').json(out);
	});
	return r;
}
