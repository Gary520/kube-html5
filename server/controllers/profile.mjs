// Page publique d'un joueur (joueur?u=pseudo), comme la fiche d'origine (kube.muxxu.com/user/N) : statistiques, récompenses,
// équipement, collection, zones louées et photos ; JAMAIS sa position ni son inventaire.
import { fail } from '../core/context.mjs';
import { jdec, int, float, obj, vals, ts } from '../core/values.mjs';
import { foundGet, discoveredGet } from '../game/anticheat.mjs';
import { rentalsAll } from '../game/zones.mjs';
import { avatarUrl, me as meOf, rewardPoints, chatColorOf } from '../game/players.mjs';

export async function playerPage(ctx) {
	const p = await ctx.db.one('SELECT * FROM players WHERE LOWER(pseudo) = LOWER(?) AND banned = 0', [ctx.str('u', 30)]);
	if (!p) fail('Ce joueur n\'existe pas.', 404);
	const s = obj(jdec(p.state, {})), st = obj(s.stats);
	const admin = !!p.is_admin;
	const [nPhotos, photos, rentals] = await Promise.all([
		ctx.db.val('SELECT COUNT(*) FROM photos WHERE player_id = ? AND hidden = 0', [p.id]),
		ctx.db.all(`SELECT ph.id, ph.title, ph.zx, ph.zy, ph.private, ph.created_at,
			(SELECT COUNT(*) FROM photo_likes l WHERE l.photo_id = ph.id AND l.player_id <> ph.player_id) AS likes,
			(SELECT COUNT(*) FROM photo_comments c WHERE c.photo_id = ph.id AND c.hidden = 0) AS comments
			FROM photos ph WHERE ph.player_id = ? AND ph.hidden = 0 ORDER BY ph.id DESC LIMIT 200`, [p.id]),
		rentalsAll(ctx),
	]);
	// les compteurs du serveur quand il les tient (un admin garde ceux de son jeu)
	const stats = {
		playTime: int(st.playTime ?? 0), distance: float(st.distance ?? 0), farthest: float(st.farthest ?? 0),
		taken: admin ? int(st.taken ?? 0) : p.kubes_taken, placed: admin ? int(st.placed ?? 0) : p.kubes_placed,
		chests: admin ? int(st.chests ?? 0) : p.chests_total, megakubes: admin ? int(st.megakubes ?? 0) : p.mk_total,
		teleports: int(st.teleports ?? 0), rentDays: int(st.rentDays ?? 0), drowned: int(st.drowned ?? 0), waters: int(st.waters ?? 0),
		photos: nPhotos,
	};
	return {
		player: { pseudo: p.pseudo, avatar: avatarUrl(p), admin, guest: !!p.is_guest, points: rewardPoints(p),
			...(c => c ? { color: c[2], colorName: c[3] } : {})(chatColorOf(p)) },   // points de récompenses, couleur du pseudo (un kube)
		state: {
			created: ts(p.created_at), stats,
			found: admin ? vals(s.found).map(int) : await foundGet(ctx, p),
			discovered: (admin ? vals(s.discovered) : discoveredGet(p)).length,
			items: jdec(p.items, { bag: 0, camera: 0 }),
		},
		rewards: jdec(p.rewards_paid ?? null, []),
		// zones « secrètes » : jamais
		rentals: rentals.filter(r => r.ownerId === p.id && !r.secret).map(r => ({ zx: r.zx, zy: r.zy, name: r.name ?? '' })),
		// photos privées : sans leurs coordonnées (comme photo_list)
		photos: photos.map(r => ({
			id: r.id, title: r.title, zx: r.private ? null : r.zx, zy: r.private ? null : r.zy,
			date: ts(r.created_at), thumb: `uploads/photos/${r.id}_t.jpg`, likes: r.likes, comments: r.comments,
		})),
	};
}

// ------------------------------------------------------------------ classement (classement.html)
// Plusieurs catégories, sans récompense : chacun peut briller quelque part. Joueurs inscrits seulement (ni visiteurs, ni bannis,
// ni administrateurs : leur jeu n'est pas compté par le serveur). Liste complète gardée 5 minutes en mémoire par catégorie : une
// lecture de la table players toutes les 5 minutes au plus, quel que soit le nombre de visites.
// sauvegarde illisible pour la base (caractère nul, moitié d'émoji : retirés depuis, voir jencDb) : 0, sans faire échouer le classement
const NUM = "CASE WHEN state LIKE '{%' AND state !~ '\\\\u(0000|d[89a-f])' THEN COALESCE((state::jsonb #>> '{stats,distance}')::float, 0) ELSE 0 END";
const RANKS = {
	placed: 'kubes_placed', taken: 'kubes_taken',
	points: null,   // points de récompenses : comptés ici (rewardPoints), pas en SQL
	discovered: "CASE WHEN discovered LIKE '[%' THEN json_array_length(discovered::json) ELSE 0 END",
	distance: `FLOOR(${NUM})`, chests: 'chests_total', megakubes: 'mk_total',
	// ni ses propres « J'aime », ni ceux du même réseau ; plusieurs comptes d'un même réseau comptent pour un par photo
	likes: `(SELECT COUNT(DISTINCT (l.photo_id, COALESCE(l.ip, 'p' || l.player_id))) FROM photo_likes l JOIN photos ph ON ph.id = l.photo_id
		WHERE ph.player_id = players.id AND ph.hidden = 0 AND l.player_id <> players.id AND l.counted = 1)`,
};
const RANK_TTL = 5 * 60000, RANK_PAGE = 50;   // joueurs par page
const rankCache = new Map();   // catégorie -> { at, list: [{ id, pseudo, avatar, n, rank }] }

async function rankList(ctx, cat) {
	let c = rankCache.get(cat);
	if (!c || Date.now() - c.at > RANK_TTL) {
		const rows = cat === 'points'
			? (await ctx.db.all('SELECT id, pseudo, avatar, rewards_paid FROM players WHERE is_guest = 0 AND banned = 0 AND is_admin = 0'))
				.map(r => ({ ...r, n: rewardPoints(r) })).filter(r => r.n > 0).sort((a, b) => b.n - a.n || a.id - b.id)
			: await ctx.db.all(`SELECT id, pseudo, avatar, n FROM (SELECT id, pseudo, avatar, (${RANKS[cat]})::bigint AS n FROM players
			WHERE is_guest = 0 AND banned = 0 AND is_admin = 0) s WHERE n > 0 ORDER BY n DESC, id`);
		const list = [];
		let rank = 0, prev = null;
		rows.forEach((r, i) => {
			const n = Number(r.n);
			if (n !== prev) { rank = i + 1; prev = n; }   // ex aequo : même place
			list.push({ id: r.id, pseudo: r.pseudo, avatar: avatarUrl(r), n, rank });
		});
		c = { at: Date.now(), list };
		rankCache.set(cat, c);
	}
	return c;
}

export async function ranking(ctx) {
	const cat = ctx.str('cat', 20);
	if (!Object.hasOwn(RANKS, cat)) fail('Classement inconnu.');
	const [c, me] = await Promise.all([rankList(ctx, cat), meOf(ctx)]);
	const idx = me ? c.list.findIndex(r => r.id === me.id) : -1;
	const out = r => ({ pseudo: r.pseudo, avatar: r.avatar, n: r.n, rank: r.rank, me: !!me && r.id === me.id });
	// pages de RANK_PAGE joueurs ; sans page demandée : celle du joueur connecté (la première s'il n'est pas classé)
	const pages = Math.max(1, Math.ceil(c.list.length / RANK_PAGE)), mePage = idx >= 0 ? Math.floor(idx / RANK_PAGE) + 1 : 0;
	const page = Math.min(Math.max(1, ctx.int('page') || mePage || 1), pages);
	return { cat, total: c.list.length, at: c.at, page, pages, list: c.list.slice((page - 1) * RANK_PAGE, page * RANK_PAGE).map(out),
		me: idx >= 0 ? { ...out(c.list[idx]), page: mePage } : null };
}
