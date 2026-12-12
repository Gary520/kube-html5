// Panneau d'administration de Kube (admin.html, dans l'habillage du site) : tableau de bord, joueurs (fiche + actions), carte des positions, modération.
// Toutes les données viennent de l'API, actions admin_* (server/controllers/admin/, réservées aux comptes administrateurs).
import { api } from './net.js';
import { NAMES, LABELS, B as BLK, buildBlockTable, blockMapColors } from './blocks.js';
import { loadAtlas } from './site.js';
import { REWARDS, SHOP, formatPost } from './save.js';
import { snapshot } from './avatar3d.js';
import { esc } from './text.js';

const main = document.getElementById('main');
const tip = document.getElementById('tip');
const nf = n => Number(n).toLocaleString('fr-FR');
const dt = t => t ? new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const ago = t => {
	if (!t) return 'jamais';
	const s = (Date.now() - t) / 1000;
	if (s < 120) return 'à l\'instant';
	if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
	if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
	return `il y a ${Math.floor(s / 86400)} j`;
};
const zoneTxt = z => z ? `[${z[0]}][${z[1]}]` : '—';

// objets de la boutique (mêmes clés et niveaux que SHOP, server/game/constants.mjs)
const ITEMS = [
	['bag', 'Sac à dos Bekatlon', 6], ['camera', 'Appareil photo', 3], ['fins', 'Palmes', 3], ['baskets', 'Baskets', 3],
	['swimsuit', 'Maillot de bain', 0], ['lava', 'Protection Kraft', 0], ['compass', 'Boussole', 4], ['beton', 'Bétonneuse', 5], ['gloves', 'Gants de terrassier', 3],
];
const START_ZONES = [['Le Marais Rose', -25, 11], ['La Forêt d\'Automne', -1, -3], ['Le Parc Séquoia', -2, 25], ['Les Hautes Cîmes', 17, 7], ['Shinsekai', 66, 7]];

// vignette d'un objet de la Garde-robe (il n'a pas d'image) : le personnage qui le porte
function wardrobeThumb(it) {
	const [f, n] = it.wardrobe, a = [-1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0];
	if (f === 'hat') a[4] = n; else if (f === 'pat') a[5] = n; else Object.assign(a, { 0: 12, 1: 8, 2: 3 });
	try { return snapshot(1, a); } catch (e) { return ''; }
}

// ------------------------------------------------------------------ infobulle commune
function showTip(e, html) { tip.innerHTML = html; tip.hidden = false; moveTip(e); }
function moveTip(e) {
	const r = tip.getBoundingClientRect();
	let x = e.clientX + 14, y = e.clientY + 14;
	if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
	if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
	tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
function hideTip() { tip.hidden = true; }

// ------------------------------------------------------------------ accès
let me;
try {
	const r = await api('me');
	if (!r.logged) throw new Error('Connectez-vous d\'abord sur le site.');
	if (!r.player.admin) throw new Error('Cette page est réservée aux administrateurs.');
	me = r.player;
} catch (e) {
	main.innerHTML = `<div class="card"><p>${esc(e.message)}</p><p><a href="./#connexion">Aller au site</a></p></div>`;
	document.getElementById('tabs').hidden = true;
	throw e;
}

// ------------------------------------------------------------------ onglets
const TABS = { dashboard, players, map, moderation, cheats, degats, locations, annonce, patchnotes, shop, rewards, gifts, settings, journal, serveur };
let stopTab = null;
function route() {
	const tab = (location.hash.slice(1).split('/')[0]) || 'dashboard';
	document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
	if (stopTab) { stopTab(); stopTab = null; }
	document.querySelectorAll('.overlay').forEach(o => o.remove());
	hideTip();
	main.innerHTML = '<p class="muted">Chargement…</p>';
	(TABS[tab] || dashboard)().catch(e => { main.innerHTML = `<div class="msg">${esc(e.message)}</div>`; });
}
addEventListener('hashchange', route);

// ================================================================== tableau de bord
async function dashboard() {
	const s = await api('admin_stats');
	const tiles = [
		['Joueurs inscrits', nf(s.players), `+ ${nf(s.guests)} visiteur${s.guests > 1 ? 's' : ''} · ${nf(s.banned)} banni${s.banned > 1 ? 's' : ''}`],
		['En ligne', nf(s.online), 'en jeu en ce moment'],
		['Actifs aujourd\'hui', nf(s.today), `${nf(s.week)} sur 7 jours`],
		['Kubes modifiés', nf(s.edits), `${nf(s.editsToday)} aujourd'hui`],
		['Kubes pris / posés', `${nf(s.taken)} / ${nf(s.placed)}`, 'cumul des joueurs'],
		['Zones louées', nf(s.rentals), 'locations en cours'],
		['Photos', nf(s.photos), 'visibles'],
		['Messages', nf(s.posts), 'forum + forums de zone'],
		['Jetons en circulation', nf(s.tokens), 'somme des porte-monnaie'],
	];
	const CHARTS = [['inscriptions', 'Inscriptions'], ['actifs', 'Joueurs actifs (dernière visite)'], ['kubes', 'Kubes modifiés'], ['photos', 'Photos'], ['messages', 'Messages du forum']];
	main.innerHTML = `<h1>Tableau de bord</h1>
	<div class="grid tiles">${tiles.map(([l, v, sub]) => `<div class="card tile"><div class="label">${l}</div><div class="value">${v}</div><div class="sub">${sub}</div></div>`).join('')}</div>
	<div class="grid charts">${CHARTS.map(([k, l]) => `<div class="card chart" data-k="${k}"><div class="head"><h2>${l}</h2><span class="total"></span></div><svg></svg>
		<details><summary>Voir les valeurs</summary><table class="list"><tr><th>Jour</th><th class="num">Nombre</th></tr>
		${s.series[k].slice().reverse().filter(([, n]) => n).map(([d, n]) => `<tr><td>${d}</td><td class="num">${nf(n)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">Aucune donnée</td></tr>'}</table></details></div>`).join('')}</div>
	<div class="card"><h2>Les plus bâtisseurs (kubes pris + posés)</h2>
		<table class="list"><tr><th>#</th><th>Joueur</th><th class="num">Kubes</th></tr>
		${s.top.map((p, i) => `<tr class="click" data-id="${p.id}"><td>${i + 1}</td><td>${esc(p.pseudo)}</td><td class="num">${nf(p.n)}</td></tr>`).join('')}</table></div>`;
	for (const el of main.querySelectorAll('.chart')) {
		const data = s.series[el.dataset.k];
		el.querySelector('.total').textContent = `${nf(data.reduce((a, [, n]) => a + n, 0))} sur 30 jours`;
		barChart(el.querySelector('svg'), data, CHARTS.find(c => c[0] === el.dataset.k)[1]);
	}
	main.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => openPlayer(+tr.dataset.id));
	gfxCard(main.querySelector('.grid.tiles'));
}

// rendu des joueurs : mode shader de la montre Kwatch (et son moment de la journée), Mode HD. Noté avec la position du jeu
// (colonne players.gfx), donc sans aucune requête de plus pour les joueurs ; ici, une seule lecture quand l'admin regarde.
const GFX = ['Rendu d\'origine', 'Shader plein jour', 'Shader crépuscule', 'Shader nuit'];
async function gfxCard(after) {
	let r;
	try { r = await api('admin_gfx'); } catch (e) { return; }
	if (!main.contains(after)) return;   // autre onglet ouvert entre-temps
	const card = document.createElement('div');
	card.className = 'card';
	const row = (lbl, k) => `<tr><td>${lbl}</td><td class="num">${nf(r.online[k] || 0)}</td><td class="num">${nf(r.week[k] || 0)}</td></tr>`;
	const list = r.list.map(p => `<tr class="click" data-id="${p.id}"><td>${p.online ? '<b style="color:#2e9d4f">●</b> ' : ''}${esc(p.pseudo)}</td>
		<td>${GFX[p.gfx & 3]}</td><td>${p.gfx & 4 ? 'oui' : ''}</td><td class="muted">${p.online ? 'en jeu' : esc(new Date(p.seen).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))}</td></tr>`).join('');
	card.innerHTML = `<h2>Rendu des joueurs</h2>
		<p class="muted">Réglage de la montre Kwatch (shader et moment de la journée) et Mode HD, envoyé par le jeu avec la position.
		Joueurs vus sur 7 jours depuis la mise en place.</p>
		<table class="list"><tr><th>Rendu</th><th class="num">En jeu</th><th class="num">7 jours</th></tr>
		${GFX.map((l, i) => row(l, i)).join('')}${row('dont Mode HD', 'hd')}${row('Total', 'all')}</table>
		<details><summary>Voir les joueurs (${nf(r.list.length)})</summary><table class="list"><tr><th>Joueur</th><th>Rendu</th><th>HD</th><th>Vu</th></tr>
		${list || '<tr><td colspan="4" class="muted">Aucun joueur pour l\'instant</td></tr>'}</table></details>`;
	after.insertAdjacentElement('afterend', card);
	card.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => openPlayer(+tr.dataset.id));
}

// histogramme d'une seule série par jour : barres fines arrondies en haut, axe et grille discrets, infobulle par barre
function barChart(svg, data, label) {
	const W = svg.clientWidth || 380, H = 150, L = 34, B = 20, T = 6;
	const max = Math.max(1, ...data.map(d => d[1]));
	const step = niceStep(max), top = Math.ceil(max / step) * step;
	const bw = (W - L) / data.length, w = Math.max(2, bw - 2);
	const y = v => T + (H - T - B) * (1 - v / top);
	let g = '';
	for (let v = 0; v <= top; v += step) g += `<line class="gridline" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${nf(v)}</text>`;
	data.forEach(([d, n], i) => {
		const x = L + i * bw + 1, h = (H - T - B) - (y(n) - T);
		const r = Math.min(4, w / 2, h);
		const path = n ? `M${x},${H - B} V${y(n) + r} Q${x},${y(n)} ${x + r},${y(n)} H${x + w - r} Q${x + w},${y(n)} ${x + w},${y(n) + r} V${H - B} Z` : '';
		g += `<g data-i="${i}"><rect class="hit" x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}"/>${path ? `<path class="bar" d="${path}"/>` : ''}</g>`;
		if ((i % 7 === 0 && i < data.length - 4) || i === data.length - 1) g += `<text class="axis" x="${x + w / 2}" y="${H - 5}" text-anchor="middle">${d.slice(8, 10)}/${d.slice(5, 7)}</text>`;
	});
	svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
	svg.innerHTML = g;
	svg.querySelectorAll('g[data-i]').forEach(el => {
		const [d, n] = data[+el.dataset.i];
		el.onmouseenter = e => showTip(e, `${new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}<br>${esc(label)} : <b>${nf(n)}</b>`);
		el.onmousemove = moveTip;
		el.onmouseleave = hideTip;
	});
}
function niceStep(max) {
	const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
	return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p);
}

// ================================================================== joueurs
const pq = { q: '', filter: '', sort: 'seen', page: 0 };
async function players() {
	main.innerHTML = `<h1>Joueurs</h1>
	<div class="toolbar">
		<input type="search" id="q" placeholder="Rechercher un pseudo" value="${esc(pq.q)}">
		<div class="seg" id="filter">${[['', 'Tous'], ['online', 'En ligne'], ['member', 'Inscrits'], ['guest', 'Visiteurs'], ['admin', 'Admins'], ['banned', 'Bannis']].map(([v, l]) => `<button data-v="${v}" class="${pq.filter === v ? 'on' : ''}">${l}</button>`).join('')}</div>
		<div class="seg" id="filter2" title="Dernière visite">${ACTIVITY.map(([v, l]) => `<button data-v="${v}" class="${pq.filter === v ? 'on' : ''}">${l}</button>`).join('')}</div>
		<label>Tri <select id="sort">${[['seen', 'Dernière visite'], ['cheat', 'Suspicion'], ['new', 'Inscription'], ['kubes', 'Kubes'], ['tokens', 'Jetons'], ['pseudo', 'Pseudo']].map(([v, l]) => `<option value="${v}"${pq.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
	</div>
	<div class="grid tiles" id="activity"></div>
	<div class="card"><table class="list" id="plist"></table><div class="pager" id="pager"></div></div>
	<div class="card"><h2>Jetons pour tous</h2>
		<p class="muted">Donnés aux joueurs inscrits (ni visiteurs ni bannis). Ils les voient à leur prochaine sauvegarde, et dans l'historique de leurs jetons.</p>
		<div class="actions">
			<div class="row"><span>Jetons</span><input type="number" id="ta-n" value="100" min="1">
				<select id="ta-days"><option value="0">à tous les inscrits</option><option value="7">venus depuis 7 jours</option><option value="30">venus depuis 30 jours</option><option value="90">venus depuis 90 jours</option></select></div>
			<div class="row"><span>Motif</span><input id="ta-label" maxlength="120" style="flex:1" placeholder="Cadeau de l'administration"></div>
			<div class="row"><span>Message</span><input id="ta-text" maxlength="200" style="flex:1" placeholder="Facultatif : affiché en jeu (ex. « Joyeux Noël ! +100 jetons »)"></div>
			<div class="row"><span></span><button id="ta-go">Donner…</button><span id="ta-msg"></span></div>
		</div></div>`;
	const ta = s => main.querySelector(s);
	ta('#ta-go').onclick = async () => {
		const args = { n: Math.trunc(+ta('#ta-n').value), days: +ta('#ta-days').value, label: ta('#ta-label').value.trim(), text: ta('#ta-text').value.trim() };
		const out = ta('#ta-msg');
		try {
			const pre = await api('admin_tokens_all', args);
			if (!pre.count) { out.textContent = 'Aucun joueur concerné.'; return; }
			if (!confirm(`Donner ${nf(args.n)} jetons à ${nf(pre.count)} joueur${pre.count > 1 ? 's' : ''} (${nf(args.n * pre.count)} jetons en tout) ?`)) return;
			ta('#ta-go').disabled = true;
			const r = await api('admin_tokens_all', { ...args, go: 1 });
			out.textContent = `C'est fait : ${nf(r.count)} joueur${r.count > 1 ? 's' : ''}.`;
			load();
		} catch (e) { out.textContent = e.message; }
		ta('#ta-go').disabled = false;
	};
	async function activity() {
		const a = await api('admin_activity'), box = main.querySelector('#activity');
		if (!box) return;
		const pc = n => a.total ? `${Math.round(n * 100 / a.total)} % des inscrits` : '';
		box.innerHTML = [
			['member', 'Inscrits', a.total, `${nf(a.new7)} nouveaux sur 7 jours`], ['online', 'En ligne', a.online, 'en jeu en ce moment'],
			['day', 'Venus en 24 h', a.day, pc(a.day)], ['week', 'Actifs 7 jours', a.week, pc(a.week)], ['month', 'Actifs 30 jours', a.month, pc(a.month)],
			['idle', 'Inactifs + 30 jours', a.idle, pc(a.idle)], ['idle90', 'Inactifs + 90 jours', a.idle90, pc(a.idle90)], ['never', 'Jamais venus en jeu', a.never, pc(a.never)],
		].map(([f, l, n, sub]) => `<div class="card tile click" data-f="${f}" title="Voir ces joueurs"><div class="label">${l}</div><div class="value">${nf(n)}</div><div class="sub">${sub}</div></div>`).join('');
		box.querySelectorAll('[data-f]').forEach(el => el.onclick = () => {
			pq.filter = el.dataset.f; pq.page = 0;
			main.querySelectorAll('#filter button, #filter2 button').forEach(x => x.classList.toggle('on', x.dataset.v === pq.filter));
			load();
		});
	}
	activity().catch(() => { });
	let t;
	main.querySelector('#q').oninput = e => { clearTimeout(t); t = setTimeout(() => { pq.q = e.target.value.trim(); pq.page = 0; load(); }, 250); };
	main.querySelectorAll('#filter button, #filter2 button').forEach(b => b.onclick = () => {
		pq.filter = b.dataset.v; pq.page = 0;
		main.querySelectorAll('#filter button, #filter2 button').forEach(x => x.classList.toggle('on', x === b));
		load();
	});
	main.querySelector('#sort').onchange = e => { pq.sort = e.target.value; pq.page = 0; load(); };
	async function load() {
		const r = await api('admin_players', pq);
		const tb = main.querySelector('#plist');
		if (!tb) return;
		tb.innerHTML = `<tr><th>Joueur</th><th>Position</th><th class="num">Jetons</th><th class="num">Pris</th><th class="num">Posés</th><th class="num">Kubes trouvés</th><th class="num">Énergie</th><th>Dernière visite</th><th>Inscrit</th></tr>
		${r.players.map(p => `<tr class="click" data-id="${p.id}"><td>${esc(p.pseudo)}${badges(p)}</td><td>${zoneTxt(p.zone)}</td><td class="num">${nf(p.tokens)}</td>
			<td class="num">${nf(p.taken)}</td><td class="num">${nf(p.placed)}</td><td class="num">${p.found}</td><td class="num">${Math.round(p.power / 100)} %</td>
			<td title="${dt(p.seen)}">${ago(p.seen)}</td><td>${dt(p.created).split(' ')[0]}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Aucun joueur.</td></tr>'}`;
		tb.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => openPlayer(+tr.dataset.id, load));
		const pages = Math.max(1, Math.ceil(r.total / 50));
		const pg = main.querySelector('#pager');
		pg.innerHTML = `<span class="muted">${nf(r.total)} joueur${r.total > 1 ? 's' : ''} · page ${pq.page + 1} / ${pages}</span>
			<button class="ghost" id="prev"${pq.page ? '' : ' disabled'}>‹ Précédente</button><button class="ghost" id="next"${pq.page + 1 < pages ? '' : ' disabled'}>Suivante ›</button>`;
		pg.querySelector('#prev').onclick = () => { pq.page--; load(); };
		pg.querySelector('#next').onclick = () => { pq.page++; load(); };
	}
	await load();
	// la liste se rafraîchit toute seule (positions, présence)
	const iv = setInterval(() => { if (!document.querySelector('.overlay')) load().catch(() => { }); }, 15000);
	stopTab = () => clearInterval(iv);
}
const ACTIVITY = [['day', '24 h'], ['week', 'Actifs 7 j'], ['month', 'Actifs 30 j'], ['idle', 'Inactifs +30 j'], ['idle90', 'Inactifs +90 j'], ['never', 'Jamais venus']];
const badges = p => `${p.score ? `<span class="badge banned" title="Score anti-triche">⚠ ${p.score}</span>` : ''}${p.guest ? '<span class="badge">visiteur</span>' : ''}${p.online ? '<span class="badge online">en ligne</span>' : ''}${p.admin ? '<span class="badge admin">admin</span>' : ''}${p.banned ? '<span class="badge banned">banni</span>' : ''}`;

// fiche d'un joueur, avec les actions
// ================================================================== location d'une zone (fiche joueur, onglet Locations)
// prolonger (ou raccourcir : jours négatifs), donner à un autre joueur, terminer (la zone redevient libre). false : annulé
async function rentalAct(zx, zy, d, days) {
	const args = { zx, zy, do: d };
	if (d === 'extend') { args.days = Math.trunc(+days); if (!args.days) return false; }
	if (d === 'give') { const p = prompt(`Donner la zone [${zx}][${zy}] à quel joueur (pseudo) ?`); if (!p || !p.trim()) return false; args.pseudo = p.trim(); }
	if (d === 'end' && !confirm(`Terminer tout de suite la location de la zone [${zx}][${zy}] ? Elle redevient libre.`)) return false;
	await api('admin_rental_set', args);
	return true;
}

async function openPlayer(id, onChange) {
	const ov = document.createElement('div');
	ov.className = 'overlay';
	ov.innerHTML = '<div class="drawer"><p class="muted">Chargement…</p></div>';
	document.body.appendChild(ov);
	const close = () => { ov.remove(); removeEventListener('keydown', onKey); };
	const onKey = e => { if (e.key === 'Escape') close(); };
	addEventListener('keydown', onKey);
	ov.onclick = e => { if (e.target === ov) close(); };
	const dr = ov.querySelector('.drawer');
	let flash = '';
	const render = async () => {
		const { player: p } = await api('admin_player', { id });
		const st = p.stats || {};
		const inv = Object.entries(p.inv || {}).filter(([, n]) => n > 0);
		dr.innerHTML = `<button class="ghost close">Fermer</button>
		<h1>${esc(p.pseudo)}${badges(p)}</h1>
		${flash}
		<dl class="kv">
			<dt>Position</dt><dd>${p.x === null ? '—' : `zone ${zoneTxt(p.zone)} · x ${Math.round(p.x)}, y ${Math.round(p.y)}, z ${Math.round(p.z)}`}</dd>
			<dt>Dernière visite</dt><dd>${dt(p.seen)} (${ago(p.seen)})</dd>
			<dt>Inscription</dt><dd>${dt(p.created)}</dd>
			<dt>Dernière IP</dt><dd>${esc(p.lastIp || '—')}</dd>
			<dt>Jetons</dt><dd>${nf(p.tokens)}</dd>
			<dt>Énergie</dt><dd>${Math.round(p.power / 100)} %</dd>
			<dt>Kubes pris / posés</dt><dd>${nf(p.taken)} / ${nf(p.placed)} (${nf(p.edits)} modifications du monde)</dd>
			<dt>Collection</dt><dd>${p.found} / 75 kubes · ${nf(p.discovered)} zones découvertes</dd>
			<dt>Statistiques</dt><dd>${nf(st.chests || 0)} Coffres · ${nf(st.megakubes || 0)} mégakubes · ${nf(st.teleports || 0)} téléportations · ${nf(st.drowned || 0)} noyades · ${nf(Math.floor(st.distance || 0))} kubes parcourus</dd>
			<dt>Objets</dt><dd>${Object.entries(p.items || {}).filter(([, v]) => v).map(([k, v]) => esc((ITEMS.find(i => i[0] === k) || [k, k])[1]) + (v === true ? '' : ' niv. ' + v)).join(', ') || '—'}</dd>
			<dt>Inventaire</dt><dd>${inv.length ? inv.map(([b, n]) => `${esc(kubeName(+b))} × ${n}`).join(', ') : '—'}</dd>
			<dt>Zones louées</dt><dd>${p.rentals.map(r => `<div class="rental" data-z="${r.zx},${r.zy}">${zoneTxt([r.zx, r.zy])} ${esc(r.name)} (jusqu'au ${dt(r.until)})<br>
				<input type="number" value="30" data-days> j <button class="ghost" data-rdo="extend">Prolonger</button>
				<button class="ghost" data-rdo="give">Donner à…</button> <button class="danger" data-rdo="end">Terminer</button></div>`).join('') || '—'}</dd>
			<dt>Contenus</dt><dd>${p.photos} photo${p.photos > 1 ? 's' : ''} · ${p.posts} message${p.posts > 1 ? 's' : ''} au forum</dd>
		</dl>
		<h2>Actions</h2>
		<div class="actions">
			<div class="row"><span>Jetons</span><input type="number" id="a-n" value="100"><button data-do="tokens">Donner</button><button class="ghost" data-do="tokens-">Retirer</button></div>
			<div class="row"><span>Objet</span><select id="a-item">${ITEMS.map(([k, l, max]) => `<option value="${k}" data-max="${max}">${l}</option>`).join('')}</select>
				<select id="a-lv"></select><button data-do="item">Appliquer</button></div>
			<div class="row"><span>Inventaire</span><select id="a-kube">${NAMES.map((nm, b) => nm && b ? [b, kubeName(b)] : null).filter(Boolean).sort((a, b) => a[1].localeCompare(b[1], 'fr'))
				.map(([b, l]) => `<option value="${b}">${esc(l)}${p.inv && p.inv[b] ? ` (${p.inv[b]})` : ''}</option>`).join('')}</select>
				× <input type="number" id="a-kn" value="10" min="0" max="9999"><button data-do="inv">Mettre ce nombre</button><button class="ghost" data-do="inv0">Retirer</button></div>
			<div class="row"><span>Téléporter</span>zone [<input type="number" id="a-zx" value="${p.zone ? p.zone[0] : 0}">][<input type="number" id="a-zy" value="${p.zone ? p.zone[1] : 0}">]<button data-do="teleport">Téléporter</button></div>
			<div class="row"><span>Énergie</span><button data-do="energy">Remplir l'énergie</button></div>
			<div class="row"><span>Message</span><input id="a-msub" maxlength="60" style="flex:1" placeholder="Sujet (facultatif : « Message de l’administration »)"></div>
			<div class="row"><span></span><textarea id="a-msg" maxlength="2000" rows="3" style="flex:1" placeholder="Arrive dans sa messagerie (enveloppe en haut de la page), signé « Administration » ; sa réponse vous reviendra"></textarea><button data-do="message">Envoyer</button></div>
			<div class="row"><span>Photos</span>${p.photos ? `<a href="photos" target="_blank" rel="noopener">${p.photos} photo${p.photos > 1 ? 's' : ''}</a> <button class="danger" data-do="photos">Supprimer toutes ses photos</button>` : '<span class="muted">Aucune</span>'}</div>
			<div class="row"><span>Avatar</span>${p.avatar ? `<img src="${esc(p.avatar)}" alt="" style="width:32px;height:32px;border-radius:4px;vertical-align:middle"> <button class="danger" data-do="avatar">Retirer l'avatar</button>` : '<span class="muted">Aucun</span>'}</div>
			<div class="row"><span>Pseudo</span><input id="a-pseudo" maxlength="20" value="${esc(p.pseudo)}"><button data-do="rename">Renommer</button></div>
			<div class="row"><span>Mot de passe</span><input id="a-pass" type="text" placeholder="Nouveau mot de passe"><button data-do="password">Changer</button></div>
			<div class="row"><span>Rôle</span>${p.id === me.id ? '<span class="muted">C\'est vous.</span>' : `
				<button class="ghost" data-do="admin">${p.admin ? 'Retirer les droits admin' : 'Passer administrateur'}</button>
				<button class="${p.banned ? 'ghost' : 'danger'}" data-do="ban">${p.banned ? 'Lever le bannissement' : 'Bannir'}</button>
				<button class="danger" data-do="delete">Supprimer le compte</button>`}</div>
			<div class="row"><span>Dégâts</span><a href="#degats/${p.id}">Annuler ses kubes posés / pris…</a></div>
			<div class="row"><span>Journal</span><a href="#journal/${p.id}">Actions des admins sur ce joueur</a></div>
		</div>
		<h2>Historique des jetons</h2>
		<table class="list"><tr><th>Date</th><th class="num">Jetons</th><th>Motif</th></tr>
		${p.history.map(h => `<tr><td>${dt(h.date)}</td><td class="num">${h.n > 0 ? '+' : ''}${nf(h.n)}</td><td>${esc(h.label)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Aucun mouvement.</td></tr>'}</table>`;
		dr.querySelector('.close').onclick = close;
		const sel = dr.querySelector('#a-item'), lv = dr.querySelector('#a-lv');
		const fillLv = () => {
			const max = +sel.selectedOptions[0].dataset.max, cur = p.items[sel.value];
			lv.innerHTML = `<option value="0">Retirer</option>` + (max ? Array.from({ length: max }, (_, i) => `<option value="${i + 1}">Niveau ${i + 1}</option>`).join('') : '<option value="1">Possédé</option>');
			lv.value = String(cur === true ? 1 : cur || (max ? 1 : 1));
		};
		sel.onchange = fillLv; fillLv();
		// ses zones louées : prolonger, donner, terminer (comme l'onglet Locations)
		dr.querySelectorAll('[data-rdo]').forEach(b => b.onclick = async () => {
			const box = b.closest('.rental'), [zx, zy] = box.dataset.z.split(',').map(Number), d = b.dataset.rdo;
			b.disabled = true;
			try {
				if (!await rentalAct(zx, zy, d, box.querySelector('[data-days]').value)) { b.disabled = false; return; }
				flash = `<div class="msg ok">Zone [${zx}][${zy}] : ${{ extend: 'location prolongée', give: 'donnée', end: 'location terminée, elle est libre' }[d]}.</div>`;
				if (onChange) onChange();
			} catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			await render();
		});
		dr.querySelectorAll('[data-do]').forEach(b => b.onclick = async () => {
			const d = b.dataset.do, v = s => dr.querySelector(s).value;
			const args = {
				tokens: { do: 'tokens', n: Math.trunc(+v('#a-n')) },
				'tokens-': { do: 'tokens', n: -Math.trunc(+v('#a-n')) },
				item: { do: 'item', key: v('#a-item'), level: +v('#a-lv') },
				inv: { do: 'inv', kube: +v('#a-kube'), n: Math.trunc(+v('#a-kn')) },
				inv0: { do: 'inv', kube: +v('#a-kube'), n: 0 },
				teleport: { do: 'teleport', zx: Math.trunc(+v('#a-zx')), zy: Math.trunc(+v('#a-zy')) },
				energy: { do: 'energy' },
				message: { do: 'message', subject: v('#a-msub').trim(), text: v('#a-msg') },
				password: { do: 'password', pass: v('#a-pass') },
				avatar: { do: 'avatar' },
				photos: { do: 'photos' },
				rename: { do: 'rename', pseudo: v('#a-pseudo').trim() },
				delete: { do: 'delete' },
				admin: { do: 'admin', on: p.admin ? 0 : 1 },
				ban: { do: 'ban', on: p.banned ? 0 : 1 },
			}[d];
			if (d === 'ban' && !p.banned && !confirm(`Bannir ${p.pseudo} ? Il sera déconnecté et ne pourra plus se connecter.`)) return;
			if (d === 'delete' && !confirm(`Supprimer définitivement le compte de ${p.pseudo} ?

Ses photos, messages du forum et du chat, zones louées et son historique seront effacés. Les kubes qu'il a posés restent dans le monde. C'est irréversible.`)) return;
			if (d === 'photos' && !confirm(`Supprimer les ${p.photos} photo(s) de ${p.pseudo} ? Elles disparaissent du site, avec leurs commentaires et « J'aime ».`)) return;
			if (d === 'rename' && v('#a-pseudo').trim() === p.pseudo) return;
			if (d === 'admin' && !confirm(p.admin ? `Retirer les droits d'administration à ${p.pseudo} ?` : `Donner les droits d'administration à ${p.pseudo} ?`)) return;
			b.disabled = true;
			try {
				await api('admin_act', { id, ...args });
				if (d === 'delete') { if (onChange) onChange(); close(); return; }
				flash = `<div class="msg ok">C'est fait.${d === 'message' ? ' Le joueur le trouvera dans sa messagerie (enveloppe en haut de la page, bandeau s’il joue) ; sa réponse arrivera dans la vôtre.' : ['teleport', 'energy', 'item', 'inv', 'inv0'].includes(d) ? ' Le joueur le verra à sa prochaine sauvegarde (quelques secondes s\'il joue).' : ''}</div>`;
				if (onChange) onChange();
			} catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			await render();
		});
	};
	try { await render(); } catch (e) { dr.innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
}

// ================================================================== carte des positions
async function map() {
	main.innerHTML = `<h1>Carte des joueurs</h1>
	<div class="toolbar"><label><input type="checkbox" id="onlyon"> Seulement les joueurs en ligne</label><span class="muted" id="mapinfo"></span>
		<button class="ghost" id="recenter">Recentrer</button></div>
	<div class="mapwrap"><canvas id="mapc"></canvas></div>
	<div class="legend"><span><i style="background:var(--map-online)"></i>En ligne</span><span><i style="background:var(--map-muted);border:1px solid var(--text-muted)"></i>Hors ligne (30 derniers jours)</span>
		<span><i class="sq" style="background:color-mix(in srgb, var(--map-rent) 55%, transparent)"></i>Zone louée</span><span><i class="sq" style="border:2px solid var(--text-secondary)"></i>Zone de départ</span>
		<span class="muted">Molette : zoom · glisser : déplacer · clic sur un joueur : sa fiche</span></div>`;
	const c = main.querySelector('#mapc'), ctx = c.getContext('2d');
	let data = { players: [], rentals: [] };
	let cx = 0, cy = 0, scale = 16;  // centre en zones, pixels par zone
	// le vrai terrain, vu du dessus par le serveur (action maptop, comme la page Carte : monde en ligne et constructions des
	// joueurs ; sans brouillard, l'admin voit tout). Seulement les grandes zones déjà générées (have) : parcourir la carte ne
	// fait rien générer. Une image par grande zone de 256 x 256 kubes ; avant, tout le terrain était généré dans le navigateur
	// (3 processus à plein régime, et sans la graine du monde en ligne).
	const TERRAIN_MIN = 10;          // en dessous (pixels par zone), trop de terrain à charger : quadrillage seul
	const { buildBlockTable, blockMapColors } = await import('./blocks.js');
	const colors = blockMapColors(buildBlockTable(await fetch('tex/atlas.json').then(r => r.json())));
	const bigs = new Map();          // "bx,by" -> canvas 256 x 256, 'loading', ou 'none' (jamais générée)
	const queue = [];                // grandes zones à demander, les plus proches du centre d'abord
	let active = 0, alive = true;
	let queued = false;
	const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } };
	const pump = () => {
		queue.sort((a, b) => Math.hypot(b[0] * 8 + 4 - cx, b[1] * 8 + 4 - cy) - Math.hypot(a[0] * 8 + 4 - cx, a[1] * 8 + 4 - cy));
		while (alive && active < 3 && queue.length) {
			const [bx, by] = queue.pop(), k = bx + ',' + by;
			active++;
			fetch('api/maptop', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Kube': '1' }, body: JSON.stringify({ bx, by, have: 1 }) })
				.then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status)))
				.then(buf => {
					const u = new Uint8Array(buf);
					if (u.length < 131072) { bigs.set(k, 'none'); return; }
					const cv = document.createElement('canvas'); cv.width = cv.height = 256;
					const cc = cv.getContext('2d'), img = cc.createImageData(256, 256), d = img.data;
					for (let a = 0; a < 65536; a++) {
						const tid = u[a], th = u[65536 + a];   // kube du dessus (0 = rien que la mer) et sa hauteur
						const mc = colors[tid], f = mc && mc.soil ? 0.9 + 0.6 * (th >> 1) / 16 : 1, col = mc ? mc.c : [30, 60, 110], i = a * 4;
						d[i] = col[0] * f; d[i + 1] = col[1] * f; d[i + 2] = col[2] * f; d[i + 3] = 255;
					}
					cc.putImageData(img, 0, 0);
					bigs.set(k, cv);
					// mémoire : au-delà de 160 images, on oublie les plus éloignées du centre
					if (bigs.size > 160) {
						const far = [...bigs.entries()].filter(([, c]) => c !== 'loading').map(([kk]) => { const [x, y] = kk.split(',').map(Number); return [kk, Math.hypot(x * 8 - cx, y * 8 - cy)]; })
							.sort((a, b) => b[1] - a[1]).slice(0, bigs.size - 160);
						for (const [kk] of far) bigs.delete(kk);
					}
				})
				.catch(() => bigs.delete(k))   // redemandée au prochain dessin
				.finally(() => { active--; schedule(); pump(); });
		}
	};
	const bigTile = (bx, by) => {
		const k = bx + ',' + by, v = bigs.get(k);
		if (v) return v === 'loading' || v === 'none' ? null : v;
		bigs.set(k, 'loading');
		queue.push([bx, by]);
		pump();
		return null;
	};
	const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
	const size = () => { const r = c.getBoundingClientRect(); c.width = r.width * devicePixelRatio; c.height = r.height * devicePixelRatio; };
	const toScreen = (zx, zy) => [(zx - cx) * scale + c.width / devicePixelRatio / 2, (zy - cy) * scale + c.height / devicePixelRatio / 2];
	const shown = () => data.players.filter(p => !main.querySelector('#onlyon').checked || p.online);
	function draw() {
		const W = c.width / devicePixelRatio, H = c.height / devicePixelRatio;
		ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
		ctx.clearRect(0, 0, W, H);
		// terrain
		ctx.imageSmoothingEnabled = false;
		if (scale >= TERRAIN_MIN) {
			const bx0 = Math.floor((cx - W / 2 / scale) / 8), bx1 = Math.floor((cx + W / 2 / scale) / 8);
			const by0 = Math.floor((cy - H / 2 / scale) / 8), by1 = Math.floor((cy + H / 2 / scale) / 8);
			for (let bx = bx0; bx <= bx1; bx++)
				for (let by = by0; by <= by1; by++) {
					const cv = bigTile(bx, by);
					if (!cv) continue;
					const [x, y] = toScreen(bx * 8, by * 8);
					ctx.drawImage(cv, Math.floor(x), Math.floor(y), Math.ceil(scale * 8) + 1, Math.ceil(scale * 8) + 1);
				}
		} else {
			ctx.fillStyle = css('--map-muted'); ctx.font = '12px system-ui';
			ctx.fillText('Zoomez (molette) pour voir le terrain', 12, H - 12);
		}
		// quadrillage toutes les 8 ou 64 zones selon le zoom, axes 0 plus marqués
		const stepZ = scale >= 4 ? 8 : 64;
		ctx.lineWidth = 1;
		const x0 = Math.floor((cx - W / 2 / scale) / stepZ) * stepZ, y0 = Math.floor((cy - H / 2 / scale) / stepZ) * stepZ;
		ctx.font = '10px system-ui';
		ctx.fillStyle = css('--map-muted');
		for (let z = x0; z < cx + W / 2 / scale; z += stepZ) {
			const [x] = toScreen(z, 0);
			ctx.strokeStyle = css(z === 0 ? '--border' : '--grid');
			ctx.beginPath(); ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); ctx.stroke();
			if (x > 34) ctx.fillText(String(z), x + 3, 12);
		}
		for (let z = y0; z < cy + H / 2 / scale; z += stepZ) {
			const [, y] = toScreen(0, z);
			ctx.strokeStyle = css(z === 0 ? '--border' : '--grid');
			ctx.beginPath(); ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); ctx.stroke();
			if (y > 24) ctx.fillText(String(z), 3, y - 3);
		}
		// zones louées
		ctx.fillStyle = css('--map-rent');
		ctx.globalAlpha = .35;
		for (const r of data.rentals) { const [x, y] = toScreen(r.zx, r.zy); ctx.fillRect(x, y, Math.max(2, scale), Math.max(2, scale)); }
		ctx.globalAlpha = 1;
		// zones de départ
		ctx.strokeStyle = css('--map-label'); ctx.lineWidth = 2; ctx.fillStyle = css('--map-label');
		ctx.font = '11px system-ui';
		for (const [name, zx, zy] of START_ZONES) {
			const [x, y] = toScreen(zx, zy), s = Math.max(4, scale);
			ctx.strokeRect(x, y, s, s);
			if (scale >= 3) ctx.fillText(name, x, y + s + 13);
		}
		// joueurs : hors ligne d'abord, en ligne par-dessus, avec un anneau couleur du fond
		const list = shown().slice().sort((a, b) => a.online - b.online);
		for (const p of list) {
			const [x, y] = toScreen(p.x / 32, p.y / 32);
			ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
			ctx.fillStyle = css(p.online ? '--map-online' : '--map-muted'); ctx.fill();
			ctx.lineWidth = 2; ctx.strokeStyle = '#062f5b'; ctx.stroke();
		}
		// pseudos des joueurs en ligne : sur fond sombre, et décalés vers le haut quand ils se chevaucheraient
		ctx.font = '600 11px system-ui'; ctx.textAlign = 'center';
		const boxes = [];
		for (const p of list.filter(q => q.online).reverse()) {
			if (scale < 3) break;
			const [x, y] = toScreen(p.x / 32, p.y / 32), w = ctx.measureText(p.pseudo).width + 8, h = 15;
			let top = y - 10 - h;
			for (let n = 0; n < 6 && boxes.some(b => Math.abs(b.x - x) < (b.w + w) / 2 && Math.abs(b.top - top) < h); n++) top -= h + 1;
			boxes.push({ x, w, top });
			ctx.fillStyle = 'rgba(6, 22, 48, .78)'; ctx.fillRect(x - w / 2, top, w, h);
			ctx.fillStyle = p.admin ? '#ff8a7a' : '#ffffff'; ctx.fillText(p.pseudo, x, top + 11);
		}
		ctx.textAlign = 'start';
		main.querySelector('#mapinfo').textContent = `${data.players.filter(p => p.online).length} en ligne · ${data.players.length} joueurs placés · ${data.rentals.length} zones louées`;
	}
	const hit = e => {
		const r = c.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
		let best = null, bd = 12;
		for (const p of shown()) { const [x, y] = toScreen(p.x / 32, p.y / 32), d = Math.hypot(x - mx, y - my); if (d < bd) { bd = d; best = p; } }
		return best;
	};
	let drag = null, moved = false;
	c.onpointerdown = e => { drag = { x: e.clientX, y: e.clientY, cx, cy }; moved = false; c.setPointerCapture(e.pointerId); c.classList.add('drag'); };
	c.onpointermove = e => {
		if (drag) {
			if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) moved = true;
			cx = drag.cx - (e.clientX - drag.x) / scale; cy = drag.cy - (e.clientY - drag.y) / scale; draw(); return;
		}
		const p = hit(e);
		if (p) showTip(e, `<b>${esc(p.pseudo)}</b> ${p.online ? '· en ligne' : '· ' + ago(p.seen)}<br>Zone [${Math.floor(p.x / 32)}][${Math.floor(p.y / 32)}]`);
		else hideTip();
		c.style.cursor = p ? 'pointer' : '';
	};
	c.onpointerup = e => { c.classList.remove('drag'); const wasDrag = moved; drag = null; if (!wasDrag) { const p = hit(e); if (p) openPlayer(p.id); } };
	c.onpointerleave = hideTip;
	c.onwheel = e => {
		e.preventDefault();
		const r = c.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
		const wx = cx + mx / scale, wy = cy + my / scale;
		scale = Math.min(64, Math.max(.25, scale * (e.deltaY < 0 ? 1.25 : .8)));
		cx = wx - mx / scale; cy = wy - my / scale;
		draw();
	};
	const recenter = () => {
		const ps = data.players.length ? data.players : [{ x: 0, y: 0 }];
		cx = ps.reduce((a, p) => a + p.x / 32, 0) / ps.length; cy = ps.reduce((a, p) => a + p.y / 32, 0) / ps.length;
		draw();
	};
	main.querySelector('#recenter').onclick = recenter;
	main.querySelector('#onlyon').onchange = draw;
	const onResize = () => { size(); draw(); };
	addEventListener('resize', onResize);
	const load = async () => { data = await api('admin_positions'); draw(); };
	size();
	await load();
	recenter();
	const iv = setInterval(() => load().catch(() => { }), 5000);
	stopTab = () => { alive = false; queue.length = 0; clearInterval(iv); removeEventListener('resize', onResize); };
}

// ================================================================== modération
const mq = { type: 'forum', hidden: 0, page: 0 };
async function moderation() {
	const TYPES = [['chat', 'Chat du jeu'], ['forum', 'Forum'], ['zone', 'Forums de zone'], ['photos', 'Photos'], ['comments', 'Commentaires de photos'], ['reports', 'Messagerie : signalés']];
	const rep = mq.type === 'reports';
	main.innerHTML = `<h1>Modération</h1>
	<div class="toolbar">
		<div class="seg" id="mtype">${TYPES.map(([v, l]) => `<button data-v="${v}" class="${mq.type === v ? 'on' : ''}">${l}</button>`).join('')}</div>
		<div class="seg" id="mhid"><button data-v="0" class="${mq.hidden ? '' : 'on'}">${rep ? 'À traiter' : 'Visibles'}</button><button data-v="1" class="${mq.hidden ? 'on' : ''}">${rep ? 'Traités' : 'Masqués'}</button></div>
	</div>
	<div class="card"><table class="list" id="mlist"></table><div class="pager" id="mpager"></div></div><div id="mthread"></div>`;
	main.querySelectorAll('#mtype button').forEach(b => b.onclick = () => { mq.type = b.dataset.v; mq.page = 0; moderation(); });
	main.querySelectorAll('#mhid button').forEach(b => b.onclick = () => { mq.hidden = +b.dataset.v; mq.page = 0; moderation(); });
	if (rep) return msgReports();
	const r = await api('admin_mod_list', mq);
	const tb = main.querySelector('#mlist');
	const isPhoto = mq.type === 'photos';
	const link = it => mq.type === 'forum' ? `forums?t=${it.ctxId}` : (mq.type === 'photos' || mq.type === 'comments') ? `photo?id=${it.ctxId}` : null;
	tb.innerHTML = `<tr><th>Date</th><th>Auteur</th><th>${isPhoto ? 'Photo' : 'Contexte'}</th><th>${isPhoto ? 'Titre' : 'Message'}</th><th></th></tr>
	${r.items.map(it => `<tr class="moditem"><td>${dt(it.date)}</td><td><a href="#" data-pid="${it.authorId}">${esc(it.author)}</a></td>
		<td>${isPhoto ? `<a href="photo?id=${it.id}" target="_blank"><img src="${esc(it.thumb || `uploads/photos/${it.id}_t.jpg`)}" alt="" loading="lazy"></a><small>${esc(it.ctx)}</small>`
			: link(it) && !mq.hidden ? `<a href="${link(it)}" target="_blank">${esc(it.ctx)}</a>` : esc(it.ctx)}</td>
		<td class="text">${esc(it.text)}</td>
		<td><button class="${mq.hidden ? 'ghost' : 'danger'}" data-id="${it.id}">${mq.hidden ? 'Rétablir' : 'Masquer'}</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Rien à afficher.</td></tr>'}`;
	tb.querySelectorAll('[data-pid]').forEach(a => a.onclick = e => { e.preventDefault(); openPlayer(+a.dataset.pid); });
	tb.querySelectorAll('button[data-id]').forEach(b => b.onclick = async () => {
		b.disabled = true;
		try { await api('admin_mod_set', { type: mq.type, id: +b.dataset.id, hidden: mq.hidden ? 0 : 1 }); b.closest('tr').remove(); }
		catch (e) { b.disabled = false; alert(e.message); }
	});
	const pg = main.querySelector('#mpager');
	pg.innerHTML = `<span class="muted">page ${mq.page + 1}</span><button class="ghost" id="prev"${mq.page ? '' : ' disabled'}>‹ Précédente</button><button class="ghost" id="next"${r.items.length === 50 ? '' : ' disabled'}>Suivante ›</button>`;
	pg.querySelector('#prev').onclick = () => { mq.page--; moderation(); };
	pg.querySelector('#next').onclick = () => { mq.page++; moderation(); };
}

// messages signalés de la messagerie : les admins ne lisent que les discussions signalées
async function msgReports() {
	const r = await api('admin_msg_reports', { done: mq.hidden });
	const tb = main.querySelector('#mlist');
	main.querySelector('#mpager').remove();
	tb.innerHTML = `<tr><th>Date</th><th>Auteur</th><th>Signalé par</th><th>Message</th><th></th></tr>
	${r.reports.map(it => `<tr class="moditem"><td>${dt(it.date)}</td><td><a href="#" data-pid="${it.authorId}">${esc(it.author)}</a></td>
		<td>${esc(it.reporter)}${it.reason ? `<br><small class="muted">« ${esc(it.reason)} »</small>` : ''}</td>
		<td class="text"><b>${esc(it.subject)}</b><br>${it.hidden ? '<span class="muted">(masqué)</span> ' : ''}${esc(it.text)}<br><a href="#" data-th="${it.thread}" data-post="${it.post}">Lire la discussion</a></td>
		<td>${mq.hidden ? `<button class="ghost" data-id="${it.id}" data-hide="${it.hidden ? 0 : 1}">${it.hidden ? 'Rétablir' : 'Masquer'}</button>`
			: `<button class="danger" data-id="${it.id}" data-hide="1">Masquer</button> <button class="ghost" data-id="${it.id}">Rien à redire</button>`}</td></tr>`).join('')
		|| `<tr><td colspan="5" class="muted">${mq.hidden ? 'Aucun signalement traité.' : 'Aucun message signalé.'}</td></tr>`}`;
	tb.querySelectorAll('[data-pid]').forEach(a => a.onclick = e => { e.preventDefault(); openPlayer(+a.dataset.pid); });
	tb.querySelectorAll('button[data-id]').forEach(b => b.onclick = async () => {
		b.disabled = true;
		try { await api('admin_msg_report_done', { id: +b.dataset.id, ...(b.dataset.hide !== undefined ? { hide: +b.dataset.hide } : {}) }); moderation(); }
		catch (e) { b.disabled = false; alert(e.message); }
	});
	tb.querySelectorAll('[data-th]').forEach(a => a.onclick = async e => {
		e.preventDefault();
		const out = main.querySelector('#mthread');
		try {
			const t = (await api('admin_msg_report_thread', { thread: +a.dataset.th })).thread;
			out.innerHTML = `<h2>${esc(t.subject)} <small class="muted">— ${t.members.map(esc).join(', ')}</small></h2><div class="card"><table class="list">
				${t.posts.map(x => `<tr${x.id === +a.dataset.post ? ' style="background:#fff3cd"' : ''}><td>${dt(x.date)}</td><td><b>${esc(x.author)}</b>${x.reports ? `<br><small style="color:#a00c0c">${x.reports} signalement${x.reports > 1 ? 's' : ''}</small>` : ''}</td>
					<td class="text">${x.hidden ? '<span class="muted">(masqué)</span> ' : ''}${esc(x.text)}</td></tr>`).join('')}</table></div>`;
			out.scrollIntoView({ behavior: 'smooth' });
		} catch (err) { alert(err.message); }
	});
}

// ================================================================== annuler les dégâts d'un joueur
// d'après le journal des kubes (30 jours) : chaque case touchée par le joueur reprend ce qu'elle valait avant lui. Une case
// modifiée depuis par quelqu'un d'autre est laissée telle quelle. Toujours un aperçu avant d'appliquer.
const dq = { pseudo: '', player: 0, hours: 24, zx: '', zy: '', r: 0 };
async function degats() {
	const pre = +(location.hash.split('/')[1] || 0);
	if (pre && pre !== dq.player) {
		dq.player = pre;
		try { dq.pseudo = (await api('admin_player', { id: pre })).player.pseudo; } catch { dq.pseudo = ''; }
	}
	const PERIODS = [[1, '1 heure'], [6, '6 heures'], [24, '24 heures'], [72, '3 jours'], [168, '7 jours'], [720, '30 jours']];
	main.innerHTML = `<h1>Annuler des dégâts</h1>
	<p class="muted">Remet comme avant les kubes posés ou pris par un joueur, d'après le journal des kubes (30 jours au plus).
		Une case modifiée depuis par un autre joueur n'est pas touchée. Les kubes que le joueur a pris restent dans son inventaire.</p>
	<div class="card">
		<div class="row"><span>Joueur</span><input id="d-pseudo" maxlength="20" placeholder="Pseudo" value="${esc(dq.pseudo)}"></div>
		<div class="row"><span>Depuis</span><select id="d-hours">${PERIODS.map(([v, l]) => `<option value="${v}"${dq.hours === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
		<div class="row"><span>Zone</span>[<input type="number" id="d-zx" class="tp" value="${esc(String(dq.zx))}" placeholder="x">][<input type="number" id="d-zy" class="tp" value="${esc(String(dq.zy))}" placeholder="y">]
			± <input type="number" id="d-r" class="tp" min="0" max="10" value="${dq.r}"> zone(s) <span class="muted">(vide : partout)</span></div>
		<div class="toolbar" style="margin-top:10px"><button id="d-preview">Voir ce qui serait annulé</button></div>
		<div id="d-out"></div>
	</div>
	<h2>Qui a touché à cette zone ?</h2>
	<div class="card">
		<div class="row"><span>Zone</span>[<input type="number" id="w-zx" class="tp" value="${esc(String(dq.wx ?? ''))}" placeholder="x">][<input type="number" id="w-zy" class="tp" value="${esc(String(dq.wy ?? ''))}" placeholder="y">]
			<select id="w-hours">${PERIODS.map(([v, l]) => `<option value="${v}"${v === 720 ? ' selected' : ''}>depuis ${l}</option>`).join('')}</select>
			<button id="w-go">Chercher</button></div>
		<div id="w-out"></div>
	</div>`;
	const wout = main.querySelector('#w-out');
	main.querySelector('#w-go').onclick = async () => {
		const zx = main.querySelector('#w-zx').value.trim(), zy = main.querySelector('#w-zy').value.trim();
		if (zx === '' || zy === '') { wout.innerHTML = '<div class="msg">Numéro de zone ?</div>'; return; }
		dq.wx = zx; dq.wy = zy;
		wout.innerHTML = '<p class="muted">Recherche…</p>';
		try {
			const r = await api('admin_zone_who', { zx: +zx, zy: +zy, hours: +main.querySelector('#w-hours').value });
			wout.innerHTML = !r.players.length ? '<div class="msg ok">Personne n\'a posé ni pris de kube ici sur cette période.</div>' : `
			<table class="list"><tr><th>Joueur</th><th class="num">Posés</th><th class="num">Pris</th><th>Première fois</th><th>Dernière fois</th><th></th></tr>
			${r.players.map(p => `<tr><td>${p.id ? `<a href="#" data-pid="${p.id}">${esc(p.pseudo || '?')}</a>` : '<span class="muted">compte supprimé</span>'}</td>
				<td class="num">${nf(p.put)}</td><td class="num">${nf(p.taken)}</td><td>${dt(p.first)}</td><td>${dt(p.last)}</td>
				<td>${p.id ? `<button class="ghost" data-undo="${p.id}" data-name="${esc(p.pseudo || '')}">Annuler ses kubes ici…</button>` : ''}</td></tr>`).join('')}</table>
			<details><summary>Les ${r.last.length} dernières modifications</summary><table class="list"><tr><th>Date</th><th>Joueur</th><th>Case</th><th>Kube</th></tr>
			${r.last.map(e => `<tr><td>${dt(e.date)}</td><td>${esc(e.pseudo || '—')}</td><td>${e.x}, ${e.y}, ${e.z}</td><td>${e.block ? esc(kubeName(e.block)) + ' posé' : 'pris'}</td></tr>`).join('')}</table></details>`;
			wout.querySelectorAll('[data-pid]').forEach(a => a.onclick = e => { e.preventDefault(); openPlayer(+a.dataset.pid); });
			wout.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => {
				const set = (sel, v) => { main.querySelector(sel).value = v; };
				set('#d-pseudo', b.dataset.name); set('#d-zx', zx); set('#d-zy', zy); set('#d-r', 0);
				set('#d-hours', main.querySelector('#w-hours').value);
				main.querySelector('#d-preview').click();
				main.querySelector('#d-out').scrollIntoView({ behavior: 'smooth', block: 'center' });
			});
		} catch (e) { wout.innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
	};
	const out = main.querySelector('#d-out');
	const read = async () => {
		dq.pseudo = main.querySelector('#d-pseudo').value.trim();
		dq.hours = +main.querySelector('#d-hours').value;
		dq.zx = main.querySelector('#d-zx').value.trim(); dq.zy = main.querySelector('#d-zy').value.trim();
		dq.r = Math.max(0, Math.min(10, +main.querySelector('#d-r').value || 0));
		if (!dq.pseudo) throw new Error('Pseudo du joueur ?');
		const found = (await api('admin_players', { q: dq.pseudo })).players || [];
		const p = found.find(x => x.pseudo.toLowerCase() === dq.pseudo.toLowerCase());
		if (!p) throw new Error(`Aucun joueur « ${dq.pseudo} ».`);
		dq.player = p.id;
		const zone = dq.zx !== '' && dq.zy !== '';
		return { player: p.id, hours: dq.hours, ...(zone ? { zx: +dq.zx, zy: +dq.zy, r: dq.r } : {}) };
	};
	const summary = r => `<b>${nf(r.cells)}</b> kube(s) à remettre pour <b>${esc(r.pseudo)}</b>
		(${nf(r.taken)} pris par lui seront remis, ${nf(r.put)} posés par lui seront retirés ou remplacés)
		${r.others ? `<br><span class="muted">${nf(r.others)} case(s) modifiée(s) depuis par d'autres joueurs : laissées telles quelles.</span>` : ''}
		${r.natural ? `<br><span class="muted">${nf(r.natural)} case(s) sans état connu avant lui dans le journal : remises comme le terrain d'origine.</span>` : ''}`;
	main.querySelector('#d-preview').onclick = async () => {
		out.innerHTML = '<p class="muted">Recherche…</p>';
		try {
			const args = await read();
			const r = await api('admin_rollback', args);
			if (!r.cells) { out.innerHTML = `<div class="msg ok">Rien à annuler pour ${esc(r.pseudo)} sur cette période${args.zx !== undefined ? ' et cette zone' : ''}.</div>`; return; }
			out.innerHTML = `<div class="msg">${summary(r)}</div><div class="toolbar"><button class="danger" id="d-go">Annuler ces ${nf(r.cells)} kube(s)</button></div>`;
			out.querySelector('#d-go').onclick = async () => {
				if (!confirm(`Remettre ${r.cells} kube(s) comme avant ${r.pseudo} ?`)) return;
				out.innerHTML = '<p class="muted">En cours…</p>';
				try {
					const g = await api('admin_rollback', { ...args, go: 1 });
					out.innerHTML = `<div class="msg ok">Fait : ${nf(g.cells)} kube(s) remis comme avant ${esc(g.pseudo)}.</div>`;
				} catch (e) { out.innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
			};
		} catch (e) { out.innerHTML = `<div class="msg">${esc(e.message)}</div>`; }
	};
}

// ================================================================== annonce générale
async function annonce() {
	const { announce: a } = await api('admin_announce');
	const live = a && a.text && (!a.until || a.until > Date.now());
	const DUR = [[0, 'sans date de fin'], [24, '1 jour'], [72, '3 jours'], [168, '7 jours'], [720, '30 jours']];
	main.innerHTML = `<h1>Annonce générale</h1>
	<p class="muted">Affichée en haut de toutes les pages du site (chaque joueur peut la fermer) et rappelée en jeu au lancement de la partie.
		Une nouvelle annonce réapparaît même chez ceux qui avaient fermé la précédente.</p>
	<div class="card">
		<p>${live ? `<b>En ce moment :</b> « ${esc(a.text)} »${a.until ? ` — jusqu'au ${dt(a.until)}` : ''}` : '<span class="muted">Aucune annonce en ce moment.</span>'}</p>
		<div class="row"><span>Texte</span><textarea id="an-text" maxlength="300" rows="3" style="flex:1">${live ? esc(a.text) : ''}</textarea></div>
		<div class="row"><span>Durée</span><select id="an-h">${DUR.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
		<div class="toolbar" style="margin-top:10px"><button id="an-go">Publier</button>${live ? '<button class="danger" id="an-del">Retirer l\'annonce</button>' : ''}<span id="an-msg"></span></div>
	</div>`;
	const msg = main.querySelector('#an-msg');
	main.querySelector('#an-go').onclick = async () => {
		const text = main.querySelector('#an-text').value.trim();
		if (!text) { msg.textContent = 'Texte de l\'annonce ?'; return; }
		try { await api('admin_announce_set', { text, hours: +main.querySelector('#an-h').value }); await annonce(); } catch (e) { msg.textContent = e.message; }
	};
	const del = main.querySelector('#an-del');
	if (del) del.onclick = async () => {
		if (!confirm('Retirer l\'annonce ?')) return;
		try { await api('admin_announce_set', { text: '' }); await annonce(); } catch (e) { msg.textContent = e.message; }
	};
}

// ================================================================== patchnotes (page Nouveautés)
async function patchnotes(editId = 0) {
	const { list } = await api('admin_patchnotes');
	const ed = list.find(p => p.id === editId) || null;
	main.innerHTML = `<h1>Patchnotes</h1>
	<p class="muted">Publiés sur la page <a href="nouveautes" target="_blank">Nouveautés</a> (lien en bas de chaque page). À la publication, chaque joueur
		inscrit reçoit une notification (sauf ceux qui l'ont désactivée). Mise en forme comme sur le forum : <code>**gras**</code>,
		<code>//italique//</code>, <code>## Sous-titre</code> en début de ligne, smileys.</p>
	<div class="card">
		<h2 style="margin-top:0">${ed ? `Modifier « ${esc(ed.title)} »` : 'Nouveau patchnote'}</h2>
		<div class="row"><span>Titre</span><input id="pn-title" maxlength="120" style="flex:1" value="${ed ? esc(ed.title) : ''}" placeholder="Ex. : Mise à jour du 9 décembre"></div>
		<div class="row"><span>Texte</span><textarea id="pn-body" rows="12" maxlength="20000" style="flex:1">${ed ? esc(ed.body) : ''}</textarea></div>
		${ed ? '' : '<div class="row"><span></span><label><input type="checkbox" id="pn-notify" checked> Notifier tous les joueurs</label></div>'}
		<div class="toolbar" style="margin-top:10px"><button id="pn-go">${ed ? 'Enregistrer' : 'Publier'}</button><button id="pn-prev">Aperçu</button>
			${ed ? '<button id="pn-cancel">Annuler</button>' : ''}<span id="pn-msg"></span></div>
		<div id="pn-preview" class="patchnote" style="display:none;margin-top:10px"></div>
	</div>
	<h2>Publiés</h2>
	${list.length ? list.map(p => `<div class="card"><b>${esc(p.title)}</b> <span class="muted">— ${dt(p.date)}${p.edited ? ` (modifié le ${dt(p.edited)})` : ''}</span>
		<div class="toolbar" style="margin-top:6px"><button data-ed="${p.id}">Modifier</button><button class="danger" data-del="${p.id}">Supprimer</button>
		<a href="nouveautes#p${p.id}" target="_blank">Voir</a></div></div>`).join('') : '<p class="muted">Aucun patchnote pour l’instant.</p>'}`;
	const msg = main.querySelector('#pn-msg'), val = id => main.querySelector(id).value.trim();
	main.querySelector('#pn-prev').onclick = () => {
		const pv = main.querySelector('#pn-preview');
		pv.style.display = 'block';
		pv.innerHTML = `<h3>${esc(val('#pn-title') || 'Sans titre')}</h3><div class="pnbody">${formatPost(val('#pn-body'))}</div>`;
	};
	main.querySelector('#pn-go').onclick = async () => {
		const title = val('#pn-title'), body = val('#pn-body');
		if (!title || !body) { msg.textContent = 'Il faut un titre et un texte.'; return; }
		const notify = !ed && main.querySelector('#pn-notify').checked;
		if (!ed && !confirm(notify ? 'Publier ce patchnote et notifier tous les joueurs ?' : 'Publier ce patchnote sans notification ?')) return;
		try {
			const r = await api('admin_patchnote_save', { id: ed ? ed.id : 0, title, body, notify: notify ? 1 : 0 });
			await patchnotes();
			main.querySelector('#pn-msg').textContent = ed ? 'Enregistré.' : notify ? `Publié, ${r.count} joueur${r.count > 1 ? 's' : ''} notifié${r.count > 1 ? 's' : ''}.` : 'Publié.';
		} catch (e) { msg.textContent = e.message; }
	};
	const cancel = main.querySelector('#pn-cancel');
	if (cancel) cancel.onclick = () => patchnotes();
	main.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => patchnotes(+b.dataset.ed));
	main.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
		if (!confirm('Supprimer ce patchnote ? Ses notifications disparaissent aussi.')) return;
		try { await api('admin_patchnote_delete', { id: +b.dataset.del }); await patchnotes(); } catch (e) { msg.textContent = e.message; }
	});
}

// ================================================================== journal des actions des admins
const ACTION_LABELS = {
	act: 'Fiche joueur', shop_set: 'Boutique (kubes rachetés)', prices_set: 'Prix des objets', game_set: 'Réglages du jeu', rewards_set: 'Récompenses',
	cheat_clear: 'Anti-triche effacé', mod_set: 'Modération', gifts_drop: 'Cadeaux posés', gifts_clear: 'Cadeaux retirés', rollback: 'Dégâts annulés',
	tokens_all: 'Jetons pour tous', rental_set: 'Location', announce_set: 'Annonce', patchnote_save: 'Patchnote', patchnote_delete: 'Patchnote supprimé', status: 'Erreurs effacées',
};
function actionText(it) {
	const d = it.detail || {}, item = k => (ITEMS.find(i => i[0] === k) || [k, k])[1];
	if (it.action === 'act') switch (d.do) {
		case 'tokens': return `${d.n > 0 ? '+' : ''}${nf(d.n)} jetons`;
		case 'item': return +d.level > 0 ? `${item(d.key)} : niveau ${d.level}` : `${item(d.key)} retiré`;
		case 'inv': return `Inventaire : ${kubeName(+d.kube)} × ${d.n}`;
		case 'teleport': return `Téléporté en [${d.zx}][${d.zy}]`;
		case 'energy': return 'Énergie remplie';
		case 'admin': return d.on ? 'Passé administrateur' : 'Droits admin retirés';
		case 'ban': return d.on ? 'Banni' : 'Bannissement levé';
		case 'password': return 'Mot de passe changé';
		case 'message': return `Message : « ${d.text} »`;
		case 'rename': return `Renommé en ${d.pseudo}`;
		case 'delete': return 'Compte supprimé';
		case 'avatar': return 'Avatar retiré';
		case 'photos': return 'Toutes ses photos supprimées';
	}
	if (it.action === 'rollback') return `${nf(d.cells || 0)} kube(s) remis, ${d.hours} h${d.zx !== undefined && d.zx !== '' ? `, zone [${d.zx}][${d.zy}] ± ${d.r || 0}` : ''}`;
	if (it.action === 'tokens_all') return `${nf(d.n)} jetons × ${nf(d.count || 0)} joueurs${d.days ? ` (venus depuis ${d.days} j)` : ''}`;
	if (it.action === 'rental_set') return `Zone [${d.zx}][${d.zy}] : ${{ extend: `${d.days > 0 ? '+' : ''}${d.days} jours`, end: 'terminée', give: `donnée à ${d.pseudo}` }[d.do] || d.do}`;
	if (it.action === 'announce_set') return d.text ? `« ${d.text} »` : 'Annonce retirée';
	if (it.action === 'patchnote_save') return `« ${d.title} »${+d.id ? ' (modifié)' : +d.notify ? ' (joueurs notifiés)' : ''}`;
	if (it.action === 'patchnote_delete') return `n° ${d.id}`;
	if (it.action === 'mod_set' || it.action === 'cheat_clear') return Object.entries(d).map(([k, v]) => `${k} : ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');
	return '';
}
const jq = { page: 0, q: '' };
async function journal() {
	const target = +(location.hash.split('/')[1] || 0);
	const r = await api('admin_log', { page: jq.page, q: jq.q, target });
	main.innerHTML = `<h1>Journal des admins</h1>
	<p class="muted">Ce que les administrateurs ont changé (gardé un an). Les simples consultations et les aperçus ne sont pas notés.</p>
	<div class="toolbar">${target ? `<span>Actions sur un seul joueur · <a href="#journal">tout voir</a></span>` : `<input type="search" id="j-q" placeholder="Pseudo d'un admin ou d'un joueur" value="${esc(jq.q)}">`}</div>
	<div class="card"><table class="list"><tr><th>Date</th><th>Admin</th><th>Action</th><th>Joueur</th><th>Détail</th></tr>
	${r.list.map(it => `<tr><td>${dt(it.date)}</td><td>${it.adminId ? `<a href="#" data-pid="${it.adminId}">${esc(it.admin)}</a>` : esc(it.admin)}</td>
		<td>${esc(ACTION_LABELS[it.action] || it.action)}</td>
		<td>${it.targetId ? `<a href="#" data-pid="${it.targetId}">${esc(it.target || '#' + it.targetId)}</a>` : ''}</td>
		<td>${esc(actionText(it))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Rien pour l\'instant.</td></tr>'}</table>
	<div class="pager"><span class="muted">page ${jq.page + 1}</span><button class="ghost" id="prev"${jq.page ? '' : ' disabled'}>‹ Précédente</button><button class="ghost" id="next"${r.list.length === 50 ? '' : ' disabled'}>Suivante ›</button></div></div>`;
	main.querySelectorAll('[data-pid]').forEach(a => a.onclick = e => { e.preventDefault(); openPlayer(+a.dataset.pid); });
	main.querySelector('#prev').onclick = () => { jq.page--; journal(); };
	main.querySelector('#next').onclick = () => { jq.page++; journal(); };
	const q = main.querySelector('#j-q');
	if (q) q.onchange = () => { jq.q = q.value.trim(); jq.page = 0; journal(); };
}

// ================================================================== locations de zones
let rq = { old: 0, q: '' };
async function locations() {
	const r = await api('admin_rentals', { old: rq.old });
	const now = Date.now();
	const list = r.list.filter(l => !rq.q || l.pseudo.toLowerCase().includes(rq.q.toLowerCase()) || (l.name || '').toLowerCase().includes(rq.q.toLowerCase()));
	main.innerHTML = `<h1>Locations de zones</h1>
	<div class="toolbar">
		<input id="l-q" placeholder="Joueur ou nom de zone" value="${esc(rq.q)}">
		<div class="seg" id="l-old"><button data-v="0" class="${rq.old ? '' : 'on'}">En cours</button><button data-v="1" class="${rq.old ? 'on' : ''}">+ finies depuis 30 jours</button></div>
	</div>
	<div class="card"><table class="list"><tr><th>Zone</th><th>Nom</th><th>Locataire</th><th>Jusqu'au</th><th></th></tr>
	${list.map(l => `<tr data-z="${l.zx},${l.zy}"><td>[${l.zx}][${l.zy}]${l.exile ? '<span class="badge">exil</span>' : ''}${l.secret ? '<span class="badge">secrète</span>' : ''}</td>
		<td>${esc(l.name || '')}</td><td><a href="#" data-pid="${l.pid}">${esc(l.pseudo)}</a></td>
		<td>${dt(l.until)}${l.until < now ? ' <span class="badge banned">finie</span>' : ''}</td>
		<td><input type="number" class="tp" value="30" data-days> j <button class="ghost" data-do="extend">Prolonger</button>
			<button class="ghost" data-do="give">Donner à…</button>${l.until > now ? '<button class="danger" data-do="end">Terminer</button>' : ''}</td></tr>`).join('')
		|| '<tr><td colspan="5" class="muted">Aucune location.</td></tr>'}</table></div>`;
	const q = main.querySelector('#l-q');
	q.oninput = () => { rq.q = q.value; clearTimeout(q.t); q.t = setTimeout(() => locations().then(() => { const n = main.querySelector('#l-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 300); };
	main.querySelectorAll('#l-old button').forEach(b => b.onclick = () => { rq.old = +b.dataset.v; locations(); });
	main.querySelectorAll('[data-pid]').forEach(a => a.onclick = e => { e.preventDefault(); openPlayer(+a.dataset.pid, () => locations()); });
	main.querySelectorAll('tr[data-z] button').forEach(b => b.onclick = async () => {
		const tr = b.closest('tr'), [zx, zy] = tr.dataset.z.split(',').map(Number), d = b.dataset.do;
		b.disabled = true;
		try { if (await rentalAct(zx, zy, d, tr.querySelector('[data-days]').value)) locations(); else b.disabled = false; } catch (e) { b.disabled = false; alert(e.message); }
	});
}

// ================================================================== état du serveur et dernières erreurs
const bytes = n => n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' Go' : n >= 1048576 ? Math.round(n / 1048576) + ' Mo' : Math.round(n / 1024) + ' Ko';
async function serveur(clear = false) {
	const r = await api('admin_status', clear ? { clear: 1 } : {});
	const up = Math.floor((r.now - r.startedAt) / 1000);
	const upTxt = up < 3600 ? `${Math.floor(up / 60)} min` : up < 86400 ? `${Math.floor(up / 3600)} h ${Math.floor(up % 3600 / 60)} min` : `${Math.floor(up / 86400)} j ${Math.floor(up % 86400 / 3600)} h`;
	main.innerHTML = `<h1>Serveur</h1>
	<div class="grid charts">
		<div class="card"><h2>État</h2><dl class="kv">
			<dt>Démarré</dt><dd>${dt(r.startedAt)} (depuis ${upTxt})</dd>
			<dt>Joueurs en jeu</dt><dd>${nf(r.online)} · ${nf(r.realtime)} connexion(s) temps réel</dd>
			<dt>Mémoire</dt><dd>${bytes(r.rss)} (dont ${bytes(r.heap)} pour le JavaScript)</dd>
			<dt>Base de données</dt><dd>${bytes(r.dbSize)}</dd>
			<dt>Dernier ménage</dt><dd>${r.maintenance ? `${dt(r.maintenance.at)} : ${esc(r.maintenance.summary)}` : 'pas encore depuis le démarrage (chaque nuit)'}</dd>
			<dt>Node.js</dt><dd>${esc(r.node)}</dd></dl></div>
		<div class="card"><h2>Plus grosses tables</h2><table class="list"><tr><th>Table</th><th class="num">Lignes (env.)</th><th class="num">Taille</th></tr>
			${r.tables.map(t => `<tr><td>${esc(t.name)}</td><td class="num">${nf(t.n)}</td><td class="num">${bytes(t.bytes)}</td></tr>`).join('')}</table></div>
	</div>
	<div class="card"><h2>Dernières erreurs <span class="muted" style="font-size:9pt">(gardées en mémoire depuis le démarrage, 200 au plus)</span></h2>
		<div class="toolbar"><button class="ghost" id="s-refresh">Actualiser</button>${r.errors.length ? '<button class="ghost" id="s-clear">Vider</button>' : ''}</div>
		<table class="list"><tr><th>Date</th><th>Type</th><th>Message</th></tr>
		${r.errors.map(e => `<tr><td style="white-space:nowrap">${dt(e.at)}${e.n > 1 ? ` <span class="badge">×${e.n}</span>` : ''}</td><td>${e.level === 'error' ? 'erreur' : 'avertissement'}</td>
			<td class="text"><pre style="white-space:pre-wrap;margin:0;font-size:8pt">${esc(e.msg)}</pre></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Aucune erreur depuis le démarrage.</td></tr>'}</table></div>`;
	main.querySelector('#s-refresh').onclick = () => serveur();
	const c = main.querySelector('#s-clear');
	if (c) c.onclick = () => { if (confirm('Vider la liste des erreurs ?')) serveur(true); };
}

// ================================================================== anti-triche
const KINDS = { vitesse: 'Vitesse', vol: 'Vol', plafond: 'Plafond', portee: 'Portée', cadence: 'Cadence', energie: 'Énergie', kofre: 'Coffres',
	megakube: 'Mégakube', depart: 'Départ', sauvegarde: 'Sauvegarde', nage: 'Nage', banni: 'Bannissement',
	prise: 'Prise interdite', occupe: 'Case occupée', inventaire: 'Inventaire' };
async function cheats() {
	const player = +(location.hash.split('/')[1] || 0);
	const r = await api('admin_cheats', player ? { player } : {});
	main.innerHTML = `<h1>Anti-triche</h1>
	<p class="muted">Le serveur vérifie l'énergie, la portée et la cadence des actions, la vitesse et la montée des déplacements, les téléports,
		les mégakubes et les Coffres. Chaque infraction refusée est notée ici et augmente le score du joueur.
		${r.autoban ? `Bannissement automatique à partir de <b>${r.autoban}</b>.` : 'Bannissement automatique désactivé (<code>KUBE_ANTICHEAT_AUTOBAN</code> dans la configuration du serveur).'}</p>
	<div class="grid charts">
		<div class="card"><h2>Joueurs suspects</h2><table class="list"><tr><th>Joueur</th><th class="num">Score</th><th class="num">Infractions</th><th>Dernière</th><th></th></tr>
		${r.top.map(p => `<tr><td><a href="#" data-pid="${p.id}">${esc(p.pseudo)}</a>${p.banned ? '<span class="badge banned">banni</span>' : ''}</td><td class="num">${p.score}</td><td class="num">${p.n}</td>
			<td>${ago(p.last)}</td><td><a href="#cheats/${p.id}">journal</a> · <a href="#" data-clear="${p.id}">pardonner</a></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Aucun joueur suspect.</td></tr>'}</table></div>
	</div>
	<div class="card"><h2>Journal${player ? ` — ${esc((r.items[0] || {}).pseudo || '')} · <a href="#cheats">tous les joueurs</a>` : ''}</h2>
		<table class="list"><tr><th>Date</th><th>Joueur</th><th>Type</th><th>Détail</th><th>Zone</th></tr>
		${r.items.map(it => `<tr><td>${dt(it.date)}</td><td><a href="#" data-pid="${it.player}">${esc(it.pseudo)}</a></td><td>${esc(KINDS[it.kind] || it.kind)}</td>
			<td>${esc(it.detail)}</td><td>${zoneTxt(it.zone)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Rien à signaler.</td></tr>'}</table></div>`;
	main.querySelectorAll('[data-pid]').forEach(a => a.onclick = e => { e.preventDefault(); openPlayer(+a.dataset.pid, () => cheats()); });
	main.querySelectorAll('[data-clear]').forEach(a => a.onclick = async e => {
		e.preventDefault();
		if (!confirm('Remettre le score de ce joueur à zéro ?')) return;
		await api('admin_cheat_clear', { id: +a.dataset.clear });
		cheats();
	});
}

// ================================================================== boutique : rachat des kubes rares
const kubeName = id => LABELS[NAMES[id]] || NAMES[id] || '#' + id;
async function shop() {
	const r = await api('admin_shop');
	let list = r.list.map(x => ({ ...x }));
	let flash = '';
	main.innerHTML = '<div id="rarebox"></div><div id="pricebox"></div>';
	const rb = main.querySelector('#rarebox');
	const opts = sel => NAMES.map((n, id) => n ? `<option value="${id}"${id === sel ? ' selected' : ''}>${esc(kubeName(id))} (n° ${id})</option>` : '').join('');
	const draw = () => {
		rb.innerHTML = `<h1>Boutique : rachat des kubes rares</h1>
		${flash}
		<p class="muted">Les joueurs vendent ces kubes à la boutique contre des jetons : tout kube de leur inventaire est racheté, d'où qu'il vienne.
			L'inventaire étant enregistré par le navigateur, le plafond par jour limite ce qu'un tricheur pourrait gagner.</p>
		<div class="card">
			<table class="list"><tr><th>Kube</th><th class="num">Jetons par kube</th><th>Description affichée (facultative)</th><th></th></tr>
			${list.map((x, i) => `<tr data-i="${i}">
				<td><select class="k">${opts(x.id)}</select></td>
				<td class="num"><input type="number" class="p" min="1" max="100000" value="${x.price}" style="width:90px"></td>
				<td><input class="d" maxlength="200" value="${esc(x.desc || '')}" style="width:100%" placeholder="texte par défaut"></td>
				<td><button class="ghost" data-up="${i}" ${i ? '' : 'disabled'} title="Monter">↑</button><button class="danger" data-rm="${i}">Retirer</button></td></tr>`).join('')
				|| '<tr><td colspan="4" class="muted">Aucun kube racheté : la section n\'apparaît plus dans la boutique.</td></tr>'}
			</table>
			<div class="toolbar" style="margin-top:10px">
				<button class="ghost" id="add">Ajouter un kube</button>
				<label>Plafond par joueur et par jour <input type="number" id="cap" min="0" value="${r.cap}" style="width:90px"> jetons</label>
				<span class="muted">(0 = sans plafond)</span>
			</div>
			<div class="toolbar"><button id="save">Enregistrer</button><button class="ghost" id="reset">Revenir aux valeurs d'origine</button></div>
		</div>`;
		const read = () => rb.querySelectorAll('tr[data-i]').forEach(tr => {
			const x = list[+tr.dataset.i];
			x.id = +tr.querySelector('.k').value; x.price = Math.trunc(+tr.querySelector('.p').value); x.desc = tr.querySelector('.d').value;
		});
		rb.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { read(); list.splice(+b.dataset.rm, 1); flash = ''; draw(); });
		rb.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { read(); const i = +b.dataset.up; [list[i - 1], list[i]] = [list[i], list[i - 1]]; flash = ''; draw(); });
		rb.querySelector('#add').onclick = () => {
			read();
			const free = NAMES.findIndex((n, id) => n && id && !list.some(x => x.id === id));
			list.push({ id: free > 0 ? free : 1, price: 10, desc: '' }); flash = ''; draw();
		};
		rb.querySelector('#reset').onclick = () => {
			if (!confirm('Revenir à la liste et aux prix d\'origine ?')) return;
			list = Object.entries(r.defaults).map(([id, price]) => ({ id: +id, price, desc: '' }));
			r.cap = r.defaultCap; flash = ''; draw();
		};
		rb.querySelector('#save').onclick = async () => {
			read();
			const ids = list.map(x => x.id);
			const dup = ids.find((id, i) => ids.indexOf(id) !== i);
			if (dup) { flash = `<div class="msg">Le kube ${esc(kubeName(dup))} est présent deux fois.</div>`; draw(); return; }
			r.cap = Math.max(0, Math.trunc(+rb.querySelector('#cap').value) || 0);
			try {
				await api('admin_shop_set', { list, cap: r.cap });
				flash = '<div class="msg ok">Enregistré : la boutique utilise maintenant ces prix.</div>';
			} catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			draw();
		};
	};
	draw();
	shopPrices();
}

// prix d'achat des objets de la boutique (sous le rachat des kubes, dans le même onglet)
async function shopPrices() {
	const r = await api('admin_prices');
	const box = main.querySelector('#pricebox');
	if (!box) return;
	let flash = '';
	const draw = () => {
		box.innerHTML = `<h1 style="margin-top:18px">Boutique : prix des objets</h1>
		${flash}
		<p class="muted">Prix d'achat des objets de la boutique. 0 = gratuit. Le serveur débite toujours ces prix, même si la page d'un joueur n'est pas rechargée.</p>
		<div class="card">
			<table class="list"><tr><th>Objet</th><th class="num">Jetons</th><th class="num">D'origine</th></tr>
			${SHOP.map(it => { const k = `${it.id}:${it.level || 0}`; return `<tr><td><img src="${it.wardrobe ? wardrobeThumb(it) : it.img}" alt="" style="width:20px;height:20px;object-fit:contain;vertical-align:-5px"> ${esc(it.name)}${it.level ? ` <span class="muted">niv. ${it.level}</span>` : ''}</td>
				<td class="num"><input type="number" min="0" max="1000000" data-k="${k}" value="${r.prices[k] ?? it.price}" style="width:90px"></td>
				<td class="num muted">${r.defaults[k] ?? it.price}</td></tr>`; }).join('')}
			</table>
			<div class="toolbar" style="margin-top:10px"><button id="psave">Enregistrer</button><button class="ghost" id="preset">Revenir aux valeurs d'origine</button></div>
		</div>`;
		const read = () => box.querySelectorAll('input[data-k]').forEach(i => { r.prices[i.dataset.k] = Math.max(0, Math.trunc(+i.value) || 0); });
		box.querySelector('#preset').onclick = () => { r.prices = { ...r.defaults }; flash = ''; draw(); };
		box.querySelector('#psave').onclick = async () => {
			read();
			try { await api('admin_prices_set', { prices: r.prices }); flash = '<div class="msg ok">Enregistré : la boutique utilise maintenant ces prix.</div>'; }
			catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			draw();
		};
	};
	draw();
}

// ================================================================== récompenses : jetons donnés
async function rewards() {
	const r = await api('admin_rewards');
	const icon = label => (REWARDS.find(x => x.label === label) || {}).icon;
	let flash = '';
	const draw = () => {
		main.innerHTML = `<h1>Récompenses : jetons donnés</h1>
		${flash}
		<p class="muted">Chaque récompense est payée une seule fois, à la sauvegarde qui suit son déblocage. Un changement s'applique aux
			récompenses débloquées ensuite (celles déjà payées ne sont pas repayées). 0 = aucun jeton.</p>
		<div class="card">
			<table class="list"><tr><th>Récompense</th><th class="num">Jetons</th><th class="num">D'origine</th></tr>
			${r.list.map(x => `<tr><td>${icon(x.label) ? `<img src="${icon(x.label)}" alt="" style="width:16px;height:16px;vertical-align:-3px"> ` : ''}${esc(x.label)}</td>
				<td class="num"><input type="number" min="0" max="100000" data-k="${esc(x.key)}" value="${x.tokens}" style="width:90px"></td>
				<td class="num muted">${x.default}</td></tr>`).join('')}
			</table>
			<div class="toolbar" style="margin-top:10px"><button id="save">Enregistrer</button><button class="ghost" id="reset">Revenir aux valeurs d'origine</button></div>
		</div>`;
		const read = () => main.querySelectorAll('input[data-k]').forEach(i => { r.list.find(x => x.key === i.dataset.k).tokens = Math.max(0, Math.trunc(+i.value) || 0); });
		main.querySelector('#reset').onclick = () => { r.list.forEach(x => { x.tokens = x.default; }); flash = ''; draw(); };
		main.querySelector('#save').onclick = async () => {
			read();
			try {
				await api('admin_rewards_set', { tokens: Object.fromEntries(r.list.map(x => [x.key, x.tokens])) });
				flash = '<div class="msg ok">Enregistré : les prochaines récompenses débloquées rapporteront ces jetons.</div>';
			} catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			draw();
		};
	};
	draw();
}

// ================================================================== cadeaux : Kubes de Noël semés sur le vrai monde
async function gifts() {
	let info = await api('admin_gifts'), flash = '', result = info.last, busy = false;
	const f = { radius: 20, n: 100, avoid: true, under: false };
	// carte : vue du dessus de chaque zone (comme la carte du jeu), part de terre (pour la simulation), cadeaux au sol, semis simulé
	let land = null, landR = -1, landLoading = false, sim = null, mapImg = null, colors = null;
	let missing = 0, gen = null;   // grandes zones jamais générées dans le carré ; génération en cours : { done, total }
	// image de la carte, 4 pixels par zone (1 pixel = 8 x 8 kubes : kube du dessus le plus fréquent, ombré selon la hauteur comme
	// sur la carte du jeu) ; calculée une fois par chargement, puis seulement recopiée à chaque redessin
	const buildMap = (tops, R) => {
		const side = 2 * R + 1, P = 4, c = document.createElement('canvas');
		c.width = c.height = side * P;
		const img = c.getContext('2d').createImageData(side * P, side * P), d = img.data, cache = new Map();
		const sea = (colors[BLK.BWater] || { c: [74, 163, 202] }).c;
		const big = k => {
			if (!cache.has(k)) cache.set(k, tops[k] ? Uint8Array.from(atob(tops[k]), ch => ch.charCodeAt(0)) : null);
			return cache.get(k);
		};
		for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
			const zx = i - R, zy = j - R, bx = Math.floor(zx / 8), by = Math.floor(zy / 8), t = big(bx + ',' + by);
			for (let v = 0; v < P; v++) for (let u = 0; u < P; u++) {
				const o = ((j * P + v) * side * P + i * P + u) * 4;
				if (!t) { d[o] = 120; d[o + 1] = 140; d[o + 2] = 170; d[o + 3] = 150; continue; }   // jamais générée
				const cell = ((zy - by * 8) * 4 + v) * 32 + (zx - bx * 8) * 4 + u, id = t[cell], h = t[1024 + cell];
				// pas de kube au-dessus de la mer (couche 0) : la couleur de l'eau, comme sur la carte du jeu
				const mc = colors[id], f = mc && mc.soil ? 0.9 + 0.6 * (h >> 1) / 16 : 1, col = mc ? mc.c : sea;
				d[o] = col[0] * f; d[o + 1] = col[1] * f; d[o + 2] = col[2] * f; d[o + 3] = 255;
			}
		}
		c.getContext('2d').putImageData(img, 0, 0);
		return c;
	};
	const loadLand = async () => {
		const R = Math.max(0, Math.min(100, Math.trunc(f.radius) || 0));
		if (R === landR || landLoading) return;
		landLoading = true; drawMap();
		try {
			const r = await api('admin_gifts_land', { radius: R });
			colors ??= blockMapColors(buildBlockTable((await loadAtlas()).meta));
			land = r.land; landR = r.radius; mapImg = buildMap(r.tops || {}, r.radius);
			const b0 = Math.floor(-r.radius / 8), b1 = Math.floor(r.radius / 8);
			missing = 0;
			for (let by = b0; by <= b1; by++) for (let bx = b0; bx <= b1; bx++) if (!(r.tops || {})[bx + ',' + by]) missing++;
		} catch (e) { land = null; landR = -1; mapImg = null; missing = 0; }
		landLoading = false;
		sim = simulate(); drawMap(); showSim(); showGen();
		if (Math.max(0, Math.min(100, Math.trunc(f.radius) || 0)) !== landR) loadLand();   // le périmètre a changé pendant le calcul
	};
	// même tirage que le serveur : un endroit au hasard dans le carré, gardé seulement s'il tombe sur la terre
	const simulate = () => {
		if (!land) return null;
		const R = landR, side = 2 * R + 1, n = Math.max(1, Math.min(3000, Math.trunc(f.n) || 1));
		const pts = [], per = new Map();
		for (let t = 0; t < n * 40 && pts.length < n; t++) {
			const i = Math.floor(Math.random() * side), j = Math.floor(Math.random() * side), v = land[j * side + i];
			const p = v < 0 ? 0.07 : v / 1024;   // jamais générée : la moyenne du monde
			if (Math.random() >= p) continue;
			pts.push([i - R + Math.random(), j - R + Math.random()]);
			const k = j * side + i; per.set(k, (per.get(k) || 0) + 1);
		}
		const hist = [side * side - per.size, 0, 0, 0];
		for (const c of per.values()) hist[Math.min(3, c)]++;
		return { pts, hist, zonesHit: per.size, max: per.size ? Math.max(...per.values()) : 0 };
	};
	// zones grises (jamais générées : aucun joueur n'y est allé) : les générer pour que la carte soit complète
	const showGen = () => {
		const el = main.querySelector('#g-gen');
		if (!el) return;
		el.innerHTML = gen ? `Génération des grandes zones : <b>${fmt(gen.done)} / ${fmt(gen.total)}</b>…`
			: !missing || landLoading ? '' : `${fmt(missing)} grande${missing > 1 ? 's' : ''} zone${missing > 1 ? 's' : ''} (8 × 8 zones) jamais
				générée${missing > 1 ? 's' : ''} dans ce carré, en gris : aucun joueur n'y est allé.
				<button class="ghost" id="g-genbtn">Générer les zones manquantes</button> <span class="muted">(≈ ${fmt(Math.max(1, Math.round(missing * 25 / 1024)))} Mo sur le serveur)</span>`;
		const b = el.querySelector('#g-genbtn');
		if (b) b.onclick = async () => {
			const R = landR;
			gen = { done: 0, total: missing }; showGen();
			try {
				for (;;) {
					const x = await api('admin_gifts_gen', { radius: R });
					gen.done += x.done; showGen();
					if (!x.left || !x.done) break;
				}
			} catch (e) { alert(e.message); }
			gen = null; landR = -1; loadLand();   // carte recalculée avec les nouvelles grandes zones
		};
	};
	const showSim = () => {
		const el = main.querySelector('#g-sim');
		if (!el) return;
		el.innerHTML = !sim ? '' : `Simulation : ${fmt(sim.pts.length)} cadeaux dans ${fmt(sim.zonesHit)} zones (au plus ${sim.max} dans une zone)
			· zones avec 0 / 1 / 2 / 3+ cadeaux : ${sim.hist.map(fmt).join(' / ')}`;
	};
	function drawMap() {
		const c = main.querySelector('#g-map');
		if (!c) return;
		const W = c.clientWidth, H = c.clientHeight, ctx = c.getContext('2d');
		c.width = W * devicePixelRatio; c.height = H * devicePixelRatio;
		ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
		ctx.fillStyle = '#0b3d7b'; ctx.fillRect(0, 0, W, H);
		const R = land ? landR : Math.max(0, Math.min(100, Math.trunc(f.radius) || 0)), side = 2 * R + 1;
		const sc = Math.min(W, H) / side, ox = (W - sc * side) / 2, oy = (H - sc * side) / 2;
		const X = zx => ox + (zx + R) * sc, Y = zy => oy + (zy + R) * sc;
		if (mapImg) { ctx.imageSmoothingEnabled = false; ctx.drawImage(mapImg, ox, oy, side * sc, side * sc); }
		// quadrillage léger (toutes les zones si elles sont assez grandes, sinon toutes les 10), axes de [0][0]
		const step = sc >= 8 ? 1 : sc >= 2 ? 10 : 50;
		ctx.lineWidth = 1;
		for (let z = -R; z <= R + 1; z++) {
			if (z % step && z !== 0) continue;
			ctx.strokeStyle = z === 0 ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.10)';
			ctx.beginPath(); ctx.moveTo(Math.round(X(z)) + .5, oy); ctx.lineTo(Math.round(X(z)) + .5, oy + side * sc); ctx.stroke();
			ctx.beginPath(); ctx.moveTo(ox, Math.round(Y(z)) + .5); ctx.lineTo(ox + side * sc, Math.round(Y(z)) + .5); ctx.stroke();
		}
		ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(ox + 1, oy + 1, side * sc - 2, side * sc - 2);
		const dot = (x, y, col, r) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
		const r = Math.max(1, Math.min(2.5, sc / 5));   // petits ronds : on voit encore les îles dessous
		// semis simulé : futurs cadeaux (clair, cerclé de sombre : bien visible sur la terre comme sur l'eau), cadeaux vraiment au
		// sol (rose vif)
		if (sim && main.querySelector('#g-showsim').checked) for (const [zx, zy] of sim.pts) { dot(X(zx), Y(zy), '#1b1240', r + 0.7); dot(X(zx), Y(zy), '#b9a8ff', r); }
		for (const [x, y] of info.pos || []) { const zx = x / 32, zy = y / 32; if (Math.abs(zx) <= R + 1 && Math.abs(zy) <= R + 1) { dot(X(zx), Y(zy), '#3a0a2a', r + 0.7); dot(X(zx), Y(zy), '#ff4fb8', r); } }
		ctx.fillStyle = '#ffffff'; ctx.font = '11px system-ui';
		ctx.fillText(landLoading ? 'Calcul de la carte…' : `[${-R}][${-R}]`, ox + 6, oy + 14);
		ctx.fillText(`[${R}][${R}]`, ox + side * sc - 52, oy + side * sc - 6);
	}
	const fmt = v => Number(v).toLocaleString('fr-FR');
	// aperçu avant de semer : le monde est surtout de l'eau, les cadeaux ne tombent que sur la terre
	const preview = () => {
		const R = Math.max(0, Math.min(100, Math.trunc(f.radius) || 0)), n = Math.max(1, Math.min(3000, Math.trunc(f.n) || 1));
		const side = 2 * R + 1, zones = side * side;
		const land = result && result.landShare ? result.landShare : 0.07;
		const landZones = Math.max(1, Math.round(zones * land));
		return `Carré des zones <b>[${-R}..${R}]</b> × <b>[${-R}..${R}]</b> : ${fmt(zones)} zones (${fmt(side * 32)} × ${fmt(side * 32)} kubes).<br>
			Environ ${Math.round(land * 100)} % du monde est de la terre${result && result.landShare ? ' (mesuré au dernier semis)' : ''} :
			≈ ${fmt(landZones)} zones de terre.<br>
			En moyenne : <b>1 cadeau pour ${fmt(Math.round(zones / n * 10) / 10)} zones</b>, soit ≈ ${fmt(Math.round(n / landZones * 100) / 100)} par zone de terre ;
			≈ ${fmt(Math.round(32 * Math.sqrt(zones / n)))} kubes entre deux cadeaux.`;
	};
	const histo = h => [['0', h[0]], ['1', h[1]], ['2', h[2]], ['3 ou +', h[3]]]
		.map(([k, v]) => `<tr><td>${k} cadeau${k === '1' || k === '0' ? '' : 'x'}</td><td class="num">${fmt(v)} zone${v > 1 ? 's' : ''}</td></tr>`).join('');
	const draw = () => {
		main.innerHTML = `<h1>Cadeaux</h1>
		${flash}
		<p class="muted">Des Kubes de Noël posés au hasard sur le vrai monde (jamais au musée), au sol, sur la terre (pas sur l'eau ni la lave),
			dans un carré de zones autour de [0][0]. Les joueurs les ramassent comme un kube : ils vont dans leur inventaire.</p>
		<div class="card">
			<h2>Semer des cadeaux</h2>
			<p>Périmètre : <input type="number" id="g-r" min="0" max="100" value="${f.radius}" style="width:70px"> zones autour de [0][0]
				· Nombre : <input type="number" id="g-n" min="1" max="3000" value="${f.n}" style="width:80px"></p>
			<p>Où : <label><input type="radio" name="g-where" value="top"${f.under ? '' : ' checked'}> sur le dessus (feuillage des arbres compris)</label>
				· <label><input type="radio" name="g-where" value="under"${f.under ? ' checked' : ''}> au sol, sous les arbres</label></p>
			<p>Zones : <label><input type="radio" name="g-zones" value="free"${f.avoid ? ' checked' : ''}> non louées seulement</label>
				· <label><input type="radio" name="g-zones" value="all"${f.avoid ? '' : ' checked'}> toutes, louées comprises</label></p>
			<p class="muted" id="g-prev">${preview()}</p>
			<p class="muted">Un grand périmètre peut prendre plusieurs minutes la première fois (le serveur génère les grandes zones jamais visitées).</p>
			<canvas id="g-map" style="width:100%;max-width:560px;height:560px;display:block;border:1px solid var(--edge);border-radius:6px;margin:8px 0"></canvas>
			<div class="legend"><span>Vue du dessus, comme la carte du jeu (1 pixel = 8 × 8 kubes)</span>
				<span><i class="sq" style="background:rgba(120,140,170,.6)"></i>Jamais générée</span><span><i style="background:#b9a8ff;border:1px solid #1b1240"></i>Semis simulé (futurs cadeaux)</span><span><i style="background:#ff4fb8;border:1px solid #3a0a2a"></i>Cadeau au sol</span></div>
			<p><label><input type="checkbox" id="g-showsim" checked> Montrer la simulation</label> · <a href="#" id="g-resim">Refaire un tirage</a></p>
			<p class="muted" id="g-sim"></p>
			<p id="g-gen"></p>
			<div class="toolbar"><button id="g-go"${busy ? ' disabled' : ''}>${busy ? 'Semis en cours…' : 'Semer'}</button></div>
		</div>
		${result ? `<div class="card">
			<h2>Dernier semis${result.at ? ` <span class="muted">(${new Date(result.at).toLocaleString('fr-FR')})</span>` : ''}</h2>
			<p><b>${fmt(result.placed)}</b> cadeau${result.placed > 1 ? 'x' : ''} posé${result.placed > 1 ? 's' : ''} sur ${fmt(result.asked)} demandé${result.asked > 1 ? 's' : ''}
				dans les zones [${-result.radius}..${result.radius}] (${fmt(result.zones)} zones)${result.under === undefined ? '' :
					`, ${result.under ? 'au sol, sous les arbres' : 'sur le dessus'}, ${result.avoidRented ? 'zones non louées seulement' : 'toutes les zones'}`}.
				${result.placed < result.asked ? '<br><span class="muted">Pas assez de terre libre trouvée : agrandissez le périmètre.</span>' : ''}</p>
			<p>${fmt(result.zonesHit)} zones en ont reçu (au plus ${result.maxPerZone} dans une même zone)
				· terre : ${Math.round((result.landShare || 0) * 100)} % des endroits tirés
				${result.spacing ? `· ≈ ${fmt(result.spacing)} kubes entre deux cadeaux` : ''}</p>
			<table class="list" style="max-width:320px"><tr><th>Par zone</th><th class="num">Zones</th></tr>${histo(result.hist)}</table>
			${result.sample && result.sample.length ? `<p class="muted" style="margin-top:8px">Exemples : ${result.sample.map(([zx, zy, x, y, z]) => `[${zx}][${zy}] (${x}, ${y}, ${z})`).join(' · ')}</p>` : ''}
		</div>` : ''}
		<div class="card">
			<h2>Cadeaux au sol</h2>
			<p>${fmt(info.placed)} posé${info.placed > 1 ? 's' : ''} au total · <b>${fmt(info.left)}</b> encore au sol
				(${fmt(info.placed - info.left)} ramassé${info.placed - info.left > 1 ? 's' : ''} ou disparu${info.placed - info.left > 1 ? 's' : ''})</p>
			<div class="toolbar"><button class="ghost" id="g-clear"${info.left ? '' : ' disabled'}>Retirer ceux encore au sol</button></div>
		</div>`;
		const r = main.querySelector('#g-r'), n = main.querySelector('#g-n'), pv = main.querySelector('#g-prev');
		let landT = null;
		const upd = () => {
			f.radius = +r.value; f.n = +n.value; f.avoid = main.querySelector('[name=g-zones]:checked').value === 'free';
			f.under = main.querySelector('[name=g-where]:checked').value === 'under'; pv.innerHTML = preview();
			sim = landR === Math.max(0, Math.min(100, Math.trunc(f.radius) || 0)) ? simulate() : null;
			drawMap(); showSim();
			clearTimeout(landT); landT = setTimeout(loadLand, 400);   // nouveau périmètre : la carte est recalculée
		};
		r.oninput = upd; n.oninput = upd;
		for (const x of main.querySelectorAll('[name=g-zones], [name=g-where]')) x.onchange = upd;
		main.querySelector('#g-showsim').onchange = drawMap;
		main.querySelector('#g-resim').onclick = e => { e.preventDefault(); sim = simulate(); drawMap(); showSim(); };
		drawMap(); showSim(); showGen();
		if (landR !== Math.max(0, Math.min(100, Math.trunc(f.radius) || 0))) loadLand();
		main.querySelector('#g-go').onclick = async () => {
			upd();
			busy = true; flash = ''; draw();
			try {
				result = await api('admin_gifts_drop', { radius: f.radius, n: f.n, avoidRented: f.avoid, under: f.under });
				flash = `<div class="msg ok">${fmt(result.placed)} cadeau${result.placed > 1 ? 'x' : ''} posé${result.placed > 1 ? 's' : ''} : les joueurs connectés les voient tout de suite.</div>`;
			} catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			busy = false;
			try { info = await api('admin_gifts'); } catch (e) { }
			draw();
		};
		main.querySelector('#g-clear').onclick = async () => {
			if (!confirm(`Retirer les ${info.left} cadeaux encore au sol ?`)) return;
			try {
				const x = await api('admin_gifts_clear');
				flash = `<div class="msg ok">${fmt(x.removed)} cadeau${x.removed > 1 ? 'x' : ''} retiré${x.removed > 1 ? 's' : ''}.</div>`;
				info = await api('admin_gifts');
			} catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			draw();
		};
	};
	draw();
}

// ================================================================== réglages : affichage par défaut des joueurs, règles du jeu
async function settings() {
	const r = await api('admin_game');
	const D = r.defaults;
	let c = { ...r.cfg }, flash = '';
	const sel = (k, opts) => `<select data-k="${k}">${opts.map(([v, l]) => `<option value="${v}"${String(c[k]) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
	const lab = (k, opts) => (opts.find(([v]) => String(v) === String(D[k])) || [0, D[k]])[1];
	const FOV = [[0, 'Originale (60°)'], [70, 'Large'], [90, 'Très large'], [110, 'Extrême']];
	const EVERY = [1, 2, 3, 4, 6, 8, 12, 24].map(h => [h, h === 1 ? 'Toutes les heures' : `Toutes les ${h} heures`]);
	const VIEW = [[96, 'Normale'], [160, 'Loin'], [256, 'Très loin'], [384, 'Extrême'], [512, 'Maximale']];
	const ZOOM = [['1', '100 %'], ['1.25', '125 %'], ['1.5', '150 %'], ['1.75', '175 %'], ['2', '200 %'], ['fit', 'Max.']];
	const chk = k => `<input type="checkbox" data-k="${k}"${c[k] ? ' checked' : ''}>`;
	const num = (k, min, max) => `<input type="number" data-k="${k}" min="${min}" max="${max}" value="${c[k]}" style="width:90px">`;
	const row = (label, ctrl, def, hint = '') => `<tr><td>${label}${hint ? `<br><span class="muted" style="font-size:8pt">${hint}</span>` : ''}</td><td>${ctrl}</td><td class="num muted">${def}</td></tr>`;
	const yes = v => v ? 'oui' : 'non';
	// une carte par catégorie de règles (rangées : row), avec une phrase d'explication
	const rules = (title, desc, rows) => `<div class="card"><h2>${title}</h2>${desc ? `<p class="muted">${desc}</p>` : ''}
			<table class="list"><tr><th>Règle</th><th>Valeur</th><th class="num">D'origine</th></tr>${rows.join('')}</table></div>`;
	const draw = () => {
		main.innerHTML = `<h1>Réglages</h1>
		${flash}
		<div class="card"><h2>Affichage par défaut des joueurs</h2>
			<p class="muted">Ce que voit un joueur tant qu'il n'a pas changé l'option lui-même dans le jeu (son choix est gardé dans son navigateur).</p>
			<table class="list"><tr><th>Option</th><th>Par défaut</th><th class="num">D'origine</th></tr>
			${row('Mode HD', chk('hd'), yes(D.hd), 'pleine résolution et images par seconde de l\'écran ; sinon l\'image de 2010 à 40 images/s')}
			${row('Contrôles modernes', chk('mouse'), yes(D.mouse), "clic gauche prend, clic droit pose, molette change de kube ; sinon le clic d'origine")}
			${row('Joueurs', chk('players'), yes(D.players), 'voir les autres joueurs dans le monde')}
			${row('Pseudos', chk('names'), yes(D.names), 'pseudos au-dessus des autres joueurs')}
			${row('Vue', sel('fov', FOV), lab('fov', FOV), 'champ de vision')}
			${row('Distance de vue', sel('viewdist', VIEW), lab('viewdist', VIEW), 'pour tous les joueurs (seuls les admins peuvent la changer en jeu)')}
			${row('Zoom du jeu', sel('zoom', ZOOM), lab('zoom', ZOOM), 'pour tous les joueurs (seuls les admins peuvent le changer en jeu)')}
			</table></div>
		${rules('Jetons gagnés', 'Ce que les joueurs reçoivent sans rien acheter.', [
			row('Jetons de bienvenue', num('welcome', 0, 100000), D.welcome, 'donnés à chaque nouveau compte'),
			row('Bonus quotidien', num('bonus', 0, 100000), D.bonus, 'jetons du bouton « Recevoir », une fois par jour'),
			row('Bonus régulier', num('bonus5', 0, 100000), D.bonus5, 'jetons en plus du bonus quotidien, à chaque intervalle ci-dessous (0 = désactivé : bloc caché sur la page Jetons)'),
			row('Intervalle du bonus régulier', sel('bonus5h', EVERY), lab('bonus5h', EVERY), 'à heures fixes, heure de Paris (2 heures : 00h00, 02h00, 04h00…)'),
			row('Dolmen dans une zone vierge', num('dolmen_mk', 0, 100000), D.dolmen_mk, 'mégakube de Sombre transformé en Dolmen sans autre Dolmen dans les 5 × 5 zones autour (0 : rien)'),
			row('Nouveau Dolmen touché', num('dolmen_touch', 0, 100000), D.dolmen_touch, 'la première fois qu\'un joueur touche un Dolmen, sauf ceux qu\'il a posés, s\'il dévoile de nouvelles zones (0 : rien)'),
		])}
		${rules('Limites par jour', 'Par joueur et par jour (jour du jeu, minuit heure de Paris).', [
			row('Kubes par jour', num('energy', 1, 10000), D.energy, 'énergie : kubes pris ou posés par jour, sans les Gants de terrassier (+25 par niveau)'),
			row('Coffres par jour', num('chests', 0, 10000), D.chests, 'maximum de Coffres ouverts'),
			row('Mégakubes par jour', num('megakubes', 0, 10000), D.megakubes, 'maximum de mégakubes transmutés'),
		])}
		${rules('Location de zones : loyers', 'En jetons. Pour les nouvelles locations et les prolongations : les locations en cours ne changent pas.', [
			row('Offre spéciale (2 semaines)', num('rent_special', 0, 1000000), D.rent_special, 'seulement pour les zones de moins de 200 kubes (130 au sol)'),
			row('Une semaine', num('rent_week', 0, 1000000), D.rent_week),
			row('Un mois', num('rent_month', 0, 1000000), D.rent_month),
			row('Six mois', num('rent_six', 0, 1000000), D.rent_six),
		])}
		${rules('Location de zones : limites', 'Un joueur « nouveau » loue moins loin à l\'avance et moins de zones à la fois.', [
			row('Points d\'un ancien joueur', num('rent_pts', 0, 100000), D.rent_pts, 'en dessous (points des récompenses), le joueur est « nouveau » (0 : personne n\'est nouveau)'),
			row('Jours d\'avance (nouveau joueur)', num('rent_new_days', 1, 3650), D.rent_new_days, 'un nouveau joueur loue ou prolonge une zone jusqu\'à ce nombre de jours à l\'avance au plus'),
			row('Zones à la fois (nouveau joueur)', num('rent_new_zones', 1, 1000), D.rent_new_zones, 'zones louées en même temps au plus'),
			row('Jours d\'avance (tous)', num('rent_max_days', 7, 3650), D.rent_max_days, 'personne ne loue plus loin à l\'avance (365 : un an), sauf les admins'),
		])}
		<div class="toolbar" style="margin:10px 0 20px"><button id="save">Enregistrer tous les réglages</button><button class="ghost" id="reset">Revenir aux valeurs d'origine</button></div>`;
		const read = () => main.querySelectorAll('[data-k]').forEach(i => { c[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? Math.trunc(+i.value) : i.value; });
		main.querySelector('#reset').onclick = () => { c = { ...D }; flash = ''; draw(); };
		main.querySelector('#save').onclick = async () => {
			read();
			try { await api('admin_game_set', { cfg: c }); flash = '<div class="msg ok">Enregistré : les joueurs auront ces réglages à leur prochaine partie.</div>'; }
			catch (e) { flash = `<div class="msg">${esc(e.message)}</div>`; }
			draw();
		};
	};
	draw();
}

route();   // en dernier : toutes les constantes du module sont prêtes (onglet ouvert directement par #players…)
