// Page « Ma page » (mapage.html, aussi joueur?u=pseudo) : statistiques, récompenses, équipement, collection, photos.
import { siteChrome, requireRegistered, loadAtlas, loadWallet, saveWallet, sitePopup, net, api, refreshAccount, siteReady, prefetch } from '../site.js';
import { loadState, saveState, REWARDS, SHOP, resetAll, NOT_COLLECTABLE, COLLECTION } from '../save.js';
import { buildBlockTable } from '../blocks.js';
import { drawKubeIcon } from '../ui.js';
import { listPhotos, migrateOldPhotos } from '../photos.js';
import { esc, kubeColor, fmtPts, dateTime } from '../text.js';
// page d'un autre joueur (joueur?u=pseudo, même fichier) : comme la fiche d'origine, lisible par tous ; jamais sa position
const otherName = new URLSearchParams(location.search).get('u');
const other = otherName && otherName.toLowerCase() !== (loadWallet().pseudo || '').toLowerCase() ? otherName : null;
const onJoueur = /\/joueur$/.test(location.pathname);
if (other && !onJoueur) location.replace('joueur?u=' + encodeURIComponent(other));   // ancienne adresse mapage?u=
else if (!other && onJoueur) location.replace('mapage');                            // sa propre fiche : Ma page
else if (other) { prefetch('player_page', { u: other }); prefetch('rewards'); }
else if (loadWallet().id) { prefetch('rewards'); prefetch('photo_list'); }
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if (other ? onJoueur : !onJoueur && requireRegistered()) {
	siteChrome({ active: other ? '' : 'mapage' });
	let P = null;
	if (other) {
		try { P = await api('player_page', { u: other }); }
		catch (e) { document.getElementById('page').innerHTML = `<p style="margin:20px">${e.message}</p>`; throw e; }
		document.title = 'Kube - Fiche de ' + P.player.pseudo;
		for (const id of ['avatarset', 'reset']) document.getElementById(id).closest('p').style.display = 'none';
		// fiche d'un autre joueur : pas sa Garde-robe, mais un bouton pour lui écrire (joueur inscrit et connecté)
		const wl = document.getElementById('wardrobelink');
		if (net.logged && net.me && !net.me.guest) { wl.textContent = 'Lui écrire'; wl.href = 'messages?ecrire=1&a=' + encodeURIComponent(P.player.pseudo); }
		else wl.style.display = 'none';
		document.getElementById('photostitle').firstChild.nodeValue = 'Photos ';
	}
	const s = P ? P.state : loadState(), w = P ? { pseudo: P.player.pseudo, avatar: P.player.avatar } : loadWallet();
	if (P) s.discovered = { length: s.discovered };   // le serveur n'envoie que le nombre de zones découvertes
	document.getElementById('pseudo').textContent = w.pseudo;
	document.getElementById('since').textContent = new Date(s.created).toLocaleDateString('fr-FR');
	// points de récompenses, avec le kube de la couleur du pseudo (comme au forum) ; un admin a ses points, sans kube
	// (ligne « Points » en tête des statistiques, remplie plus bas : ici pour un autre joueur, à la réponse de « rewards » pour soi)
	const ptsLine = (pts, color, name, admin) => { const c = document.getElementById('ptsline'); c.innerHTML = (admin ? '' : kubeColor(color, name)) + fmtPts(pts); c.closest('tr').style.display = ''; };
	const st = s.stats;
	document.getElementById('stats').innerHTML = '<tr style="display:none"><td>Points</td><td><b class="ptsline" id="ptsline"></b></td></tr>' + [
		['Temps de jeu', (t => t >= 3600 ? Math.floor(t / 3600) + ' h ' + String(Math.floor(t / 60) % 60).padStart(2, '0') : Math.floor(t / 60) + ' min')(st.playTime || 0)],
		['Distance', Math.floor(st.distance) + ' kubes'], ['Record d’éloignement', Math.floor((st.farthest || 0) / 32) + ' zones'],
		['Kubes découverts', s.found.filter(k => !NOT_COLLECTABLE.includes(k)).length + ' / ' + COLLECTION], ['Zones découvertes', s.discovered.length],
		['Kubes pris', st.taken], ['Kubes posés', st.placed], ['Coffres ouverts', st.chests], ['Morts par noyade', st.drowned || 0],
		['Eau Vitale bue', st.waters || 0],
		['Jours de location', st.rentDays], ['Téléportations', st.teleports], ['Mégakubes', st.megakubes], ['Photos', st.photos],
	].map(([a, b]) => `<tr><td>${a}</td><td><b>${b}</b></td></tr>`).join('');
	if (P) ptsLine(P.player.points || 0, P.player.color, P.player.colorName, P.player.admin);
	const drawRewards = (tok = {}, paid = new Set()) => {
		document.getElementById('rewards').innerHTML = REWARDS.map(r => {
			const done = r.stat(s) >= r.n || paid.has(r.label);
			// pas encore obtenue : c'est la surprise (ni nom, ni progression) ; obtenue : son nom, sans les jetons (page visible par tous)
			// obtenue : avec ses points de récompenses (1 point pour 10 jetons prévus, comme le serveur : couleurs du pseudo)
			return `<img src="${r.icon}" title="${done ? `${r.label} (${Math.floor(r.tokens / 10)} pts)` : '???'}" class="${done ? '' : 'no'}" alt="">`;
		}).join('');
	};
	drawRewards();
	if (net.online || P) api('rewards').then(r => {
		const keys = new Set(P ? P.rewards : r.paid);
		drawRewards(Object.fromEntries(r.list.map(x => [x.label, x.tokens])), new Set(r.list.filter(x => keys.has(x.key)).map(x => x.label)));
		if (!P && r.colors) drawChatColors(r);
	}).catch(() => {});
	// couleur du pseudo dans le chat, débloquée par les points de récompenses (1 point pour 10 jetons d'une récompense)
	function drawChatColors(r) {
		const box = document.getElementById('chatcolors');
		box.style.display = '';
		const cur = r.colors.find(c => c.k === r.chatColor && c.ok);
		ptsLine(r.points, cur && cur.hex, cur && cur.name, !!loadWallet().admin);
		const named = h => h === 'rainbow' || h === 'gold';   // or, arc-en-ciel : une classe CSS (port.css) au lieu d'une couleur
		const sw = (k, hex, name, ok, pts) => `<button type="button" data-k="${k}" class="${(cur ? cur.k : '') === k ? 'on' : ''}${ok ? '' : ' locked'}${named(hex) ? ' ' + hex : ''}"
			style="${hex && !named(hex) ? 'background:' + hex : ''}" title="${name}${ok ? '' : ' : ' + pts + ' points'}">${ok ? '' : '🔒'}</button>`;
		document.getElementById('chatcols').innerHTML = sw('', '#ffe27a', 'Jaune (par défaut)', true, 0) + r.colors.map(c => sw(c.k, c.hex, c.name, c.ok, c.pts)).join('');
		document.getElementById('chatcols').onclick = e => {
			const b = e.target.closest('button'); if (!b || b.classList.contains('locked')) return;
			api('chat_color', { c: b.dataset.k }).then(drawChatColors).catch(err => alert(err.message));
		};
	}
	const owned = SHOP.filter(it => it.use === 'Permanent' && !it.wardrobe && (it.level ? (s.items[it.id] === true ? 1 : s.items[it.id] || 0) === it.level : s.items[it.id]))
		.filter((it, i, l) => !l.slice(i + 1).some(o => o.id === it.id));   // un seul par objet (Boussole niveau 2 : pas aussi la niveau 1)
	document.getElementById('equip').innerHTML = owned.length ? owned.map(it => `<img src="${it.img}" title="${it.name}" alt="">`).join('') : '<p style="font-size:9pt">Aucun.</p>';
	if (P) {
		// à la place de la position : ses zones louées (fiche d'origine : « Aucune zone louée. »)
		const pos = document.getElementById('pos');
		pos.previousElementSibling.textContent = 'Locations';
		pos.innerHTML = P.rentals.length ? P.rentals.map(r => `[${r.zx}][${r.zy}]${r.name ? ' ' + esc(r.name) : ''}`).join('<br>') : 'Aucune zone louée.';
		pos.nextElementSibling.style.display = 'none';   // bouton « Jouer »
	} else {
		document.getElementById('pos').innerHTML = (s.px === null ? 'Pas encore arrivé dans le monde.' : `Zone [${Math.floor(s.px / 32)}][${Math.floor(s.py / 32)}]`)
			+ '<br><small style="font-size:8pt;opacity:.75">Visible uniquement par vous.</small>';
		// mes zones louées (et celles que je gère) sous la position : un clic ouvre la page de gestion (louer)
		const me = (w.pseudo || '').toLowerCase();
		const mine = Object.entries(s.rentals || {}).filter(([, r]) => r.until > Date.now() && (!r.ownerId || r.ownerId === w.id
			|| (r.rights || []).some(g => g.manage && (g.name || '').toLowerCase() === me)))
			.sort((a, b) => a[1].until - b[1].until);
		if (mine.length) {
			const box = document.getElementById('myzones');
			box.style.display = '';
			box.querySelector('ul').innerHTML = mine.map(([k, r]) => {
				const [zx, zy] = k.split(',').map(Number);
				const ms = r.until - Date.now(), d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, mn = Math.floor(ms / 60000) % 60;
				const left = d ? `${d} j ${h} h` : `${h} h ${String(mn).padStart(2, '0')}`;
				const other = r.ownerId && r.ownerId !== w.id;
				return `<li><a href="louer?zx=${zx}&zy=${zy}" title="Gérer cette zone"><img src="img/icons/gerer.gif" alt="">
					<span><b>[${zx}][${zy}]</b> ${r.name ? esc(r.name) : 'Zone louée'}</span></a>
					<small>${other ? `Zone de ${esc(r.owner)} · ` : ''}expire dans ${left}</small></li>`;
			}).join('');
		}
	}
	// avatar personnalisé (en ligne, comptes inscrits) : recadré en carré 110 x 110 dans le navigateur, puis envoyé
	const avImg = document.getElementById('avatarimg'), avFile = document.getElementById('avatarfile');
	if ((net.logged || P) && w.avatar) avImg.src = w.avatar;
	if (!net.logged || w.guest || P) document.querySelector('.avatarlinks').style.display = 'none';
	document.getElementById('avatarrm').style.display = w.avatar ? '' : 'none';
	document.getElementById('avatarset').onclick = e => { e.preventDefault(); avFile.click(); };
	avFile.onchange = () => {
		const f = avFile.files[0];
		if (!f) return;
		const img = new Image();
		img.onload = () => {
			const c = document.createElement('canvas'); c.width = c.height = 110;
			const s = Math.min(img.width, img.height), ctx = c.getContext('2d');
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 110, 110);
			URL.revokeObjectURL(img.src);
			api('avatar_set', { img: c.toDataURL('image/jpeg', 0.88) }).then(() => refreshAccount()).then(() => location.reload(),
				err => sitePopup(`<p>${err.message}</p>`));
		};
		img.onerror = () => sitePopup('<p>Cette image ne peut pas être lue.</p>');
		img.src = URL.createObjectURL(f);
	};
	document.querySelector('#avatarrm a').onclick = e => {
		e.preventDefault();
		sitePopup('<p>Retirer votre avatar ?</p>', [['Retirer', () => { api('avatar_remove').then(() => refreshAccount()).then(() => location.reload()); }], ['Annuler', null]]);
	};
	// jetons d'accès de l'application Kube (en ligne, compte inscrit) : création (montré une fois), liste, révocation
	if (!P && net.logged && !w.guest) {
		const box = document.getElementById('patbox'), tbl = document.getElementById('patlist');
		const when = t => t ? dateTime(t) : 'jamais';
		const draw = l => {
			tbl.innerHTML = l.length ? '<tr><th>Appareil</th><th>Créé le</th><th>Dernière utilisation</th><th></th></tr>' + l.map(t =>
				`<tr><td>${esc(t.name)}</td><td>${when(t.created)}</td><td>${when(t.used)}</td><td><a href="#" data-id="${t.id}">Révoquer</a></td></tr>`).join('')
				: '<tr><td>Aucun jeton pour le moment.</td></tr>';
		};
		// compte administrateur : pas de jeton (le serveur les refuse), la section reste cachée
		api('pat_list').then(r => { if (r.admin) return; box.style.display = ''; draw(r.tokens); }).catch(() => {});
		document.getElementById('patform').onsubmit = e => {
			e.preventDefault();
			api('pat_create', { name: document.getElementById('patname').value }).then(r => {
				document.getElementById('patnew').style.display = '';
				document.getElementById('pattoken').value = r.token;
				document.getElementById('patname').value = '';
				draw(r.tokens);
			}, err => sitePopup(`<p>${esc(err.message)}</p>`));
		};
		document.getElementById('patcopy').onclick = () => {
			const i = document.getElementById('pattoken');
			i.select();
			// sans presse-papiers (site en http://, vieux navigateur) : l'ancienne commande copier, le texte étant sélectionné
			if (navigator.clipboard) navigator.clipboard.writeText(i.value).catch(() => document.execCommand('copy'));
			else document.execCommand('copy');
		};
		tbl.onclick = e => {
			const a = e.target.closest('a[data-id]');
			if (!a) return;
			e.preventDefault();
			sitePopup('<p>Révoquer ce jeton ? L\'application qui l\'utilise sera déconnectée.</p>', [['Révoquer', () => {
				api('pat_revoke', { id: +a.dataset.id }).then(r => draw(r.tokens), err => sitePopup(`<p>${esc(err.message)}</p>`));
			}], ['Annuler', null]]);
		};
	}
	// en ligne, le compte est sur le serveur : pas d'effacement depuis le navigateur
	if (net.logged) document.getElementById('reset').style.display = 'none';
	document.getElementById('reset').onclick = e => {
		e.preventDefault();
		sitePopup('<p>Effacer votre compte, vos jetons, votre inventaire et toutes vos constructions ?</p>',
			[['Tout effacer', () => { resetAll(); location.href = './'; }], ['Annuler', null]]);
	};
	// collection
	// photos (enregistrées dans le navigateur) : chacune a sa page, avec commentaires et « J'aime »
	(async () => {
		if (!P && await migrateOldPhotos(s, w.pseudo)) saveState(s);
		const list = P ? P.photos : await listPhotos();
		const ph = document.getElementById('photos');
		document.getElementById('nphotos').textContent = list.length ? `(${list.length})` : '';
		if (!list.length) { ph.innerHTML = '<li style="background:none;cursor:default"><img src="img/loc/fr/nophoto.gif" alt=""></li>'; return; }
		ph.innerHTML = list.map(p => `<li onclick="location.href='photo?id=${p.id}'"><a href="photo?id=${p.id}"><img src="${p.thumb}" width="100" height="75" alt=""></a>
			<p><a href="photo?id=${p.id}">${esc(p.title)}</a></p>
			${p.likes || p.comments ? `<span class="photometa">${p.likes ? `<img src="img/icons/heart.svg" alt="">${p.likes}` : ''}${p.comments ? `<img src="img/icons/comment.svg" alt="">${p.comments}` : ''}</span>` : ''}</li>`).join('');
	})();

	const { img, meta } = await loadAtlas();
	const blocks = buildBlockTable(meta);
	const list = document.getElementById('kubes');
	// le Coffre et le Dolmen ne se ramassent pas (ils s'activent) : hors collection, cités en dessous
	document.getElementById('count').textContent = `(${s.found.filter(k => !NOT_COLLECTABLE.includes(k)).length} / ${COLLECTION})`;
	document.getElementById('kubenote').textContent = `Le ${NOT_COLLECTABLE.map(id => blocks[id] && blocks[id].label).reverse().join(' et le ')} ne se ramassent pas : ils ne comptent pas dans la collection.`;
	for (const b of blocks) {
		if (!b || NOT_COLLECTABLE.includes(b.id)) continue;
		const known = s.found.includes(b.id);
		const d = document.createElement('div');
		if (!known) d.className = 'unknown';
		const c = document.createElement('canvas'); c.width = 80; c.height = 90;
		if (known) drawKubeIcon(c, b, img);
		d.append(c, known ? b.label : '???');
		list.append(d);
	}
}
