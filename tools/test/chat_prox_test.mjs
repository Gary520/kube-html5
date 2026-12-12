// Essai du chat de proximité (canal p : les joueurs à 50 zones au plus de l'auteur) : historique et relais temps réel, avec trois
// joueurs à 0, 40 et 60 zones de l'auteur. Serveur SANS Eternaltwin, base de TEST.
// usage : node tools/test/chat_prox_test.mjs [http://localhost:8081/kube/]
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8081/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
await db.query("UPDATE players SET created_at = created_at - INTERVAL '2 hours'");   // base de test : limite d'inscriptions
const tag = Math.random().toString(36).slice(2, 6);
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

async function player(name, zx, zy) {
	let cookie = '';
	const call = async (action, body = {}) => {
		const r = await fetch(SITE + 'api/' + action, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
		for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
		const j = await r.json();
		if (r.status >= 500) throw new Error(`${action} : ${r.status} ${JSON.stringify(j)}`);
		return j;
	};
	const pseudo = name + tag;
	const reg = await call('register', { pseudo, pass: 'motdepasse123' });
	if (reg.error) throw new Error('register : ' + reg.error);
	const id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
	const x = zx * 32 + 16, y = zy * 32 + 16;
	const p = { id, pseudo, call, x, y, got: [] };
	await db.query(`UPDATE players SET px = $1, py = $2, pz = 20, pos_at = now() AT TIME ZONE 'utc' WHERE id = $3`, [x, y, id]);
	const r = await call('play', { tz: -60 });
	p.play = r.play;
	await db.query(`UPDATE players SET px = $1, py = $2, pz = 20, pos_at = now() AT TIME ZONE 'utc' WHERE id = $3`, [x, y, id]);
	await call('poll', { rev: 0, play: p.play, pos: [x, y, 20, 0] });
	p.ws = new WebSocket(SITE.replace(/^http/, 'ws') + 'ws');
	await new Promise(res => p.ws.onopen = res);
	p.ws.send(JSON.stringify({ t: 'hello', token: r.rt }));
	p.ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'chat') p.got.push(m); };
	await wait(300);
	p.ws.send(JSON.stringify({ t: 'pos', x, y, z: 20, a: 0 }));
	return p;
}

const a = await player('Auteur', 100, 100), b = await player('Proche', 140, 100), c = await player('Loin', 160, 100);
await wait(500);

const text = 'Expé au nord ' + tag;
const r = await a.call('chat_send', { ch: 'p', text, play: a.play });
ok(r.ch === 'p' && r.zone?.[0] === 100 && r.zone?.[1] === 100, 'envoi sur le canal p, avec la zone de l\'auteur', r);
await wait(800);
const has = p => p.got.some(m => m.ch === 'p' && m.m?.text === text);
ok(has(a), 'relais : l\'auteur reçoit son message');
ok(has(b), 'relais : un joueur à 40 zones le reçoit', b.got);
ok(!has(c), 'relais : un joueur à 60 zones ne le reçoit pas', c.got);

const inHist = async p => ((await p.call('chat_history')).p || []).some(m => m.text === text);
ok(await inHist(a), 'historique : l\'auteur le voit');
ok(await inHist(b), 'historique : à 40 zones, il y est');
ok(!(await inHist(c)), 'historique : à 60 zones, il n\'y est pas');

// le canal de zone reste limité à la zone (et aux voisins tout près)
const tz = 'Zone seule ' + tag;
await a.call('chat_send', { ch: 'z', text: tz, play: a.play });
await wait(800);
ok(!b.got.some(m => m.m?.text === tz), 'le chat de zone n\'arrive pas à 40 zones');

// effacé par la modération : plus dans l'historique
await db.query('UPDATE chat_messages SET hidden = 1 WHERE id = $1', [r.m.id]);
ok(!(await inHist(b)), 'message caché : plus dans l\'historique');

for (const p of [a, b, c]) p.ws.close();
await db.query('DELETE FROM chat_messages WHERE player_id = ANY($1)', [[a.id, b.id, c.id]]);
await db.end();
console.log(fails ? `${fails} RATÉ(S)` : 'tout bon');
process.exit(fails ? 1 : 0);
