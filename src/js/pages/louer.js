// Page « Location de zone » (louer.html) : louer, prolonger, nom, description et droits des autres joueurs.
import { siteChrome, requireRegistered, sitePopup, loadWallet, saveWallet, fileProtocolWarning, net, api, refreshAccount, siteReady, prefetch } from '../site.js';
import { loadState, saveState, pushState, applySync, formatPost, RENT_OFFERS, rentEnd, ZONE, canRentZone, isPublicZone, SMILEY_BAR, smileySrc } from '../save.js';
import { ZoneStore } from '../zones.js';
import { B } from '../blocks.js';
import { esc, dateTime } from '../text.js';
import { pseudoComplete } from '../pseudos.js';
const q = new URLSearchParams(location.search);
const zx = +q.get('zx') || 0, zy = +q.get('zy') || 0, key = zx + ',' + zy;
if (loadWallet().id) prefetch('zone_info', { zx, zy });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'play' });
	document.getElementById("title").innerHTML = `[${zx}][${zy}]`;
	const box = document.getElementById('content');

	// conditions de l'offre spéciale : moins de 200 kubes et surface au sol de 130 kubes au plus
	// la page s'affiche tout de suite ; l'offre spéciale apparaît dès que la zone a été examinée
	let special = null;
	let prices = null;   // en ligne : loyers réglés dans l'admin (zone_info) ; sinon ceux de RENT_OFFERS
	const priceOf = o => prices && Number.isFinite(prices[o.id]) ? prices[o.id] : o.price;
	const scanZone = async () => {
		// en ligne : le monde est sur le serveur, c'est lui qui compte (et qui vérifie à la location)
		if (net.logged) {
			const zi = await api('zone_info', { zx, zy }).catch(() => ({ special: false }));
			special = zi.special;
			prices = zi.prices || {};
			render();
			return;
		}
		const s0 = loadState();
		const store = new ZoneStore(s0.universe, { maxZones: 2, workers: 1 });
		const x0 = zx * ZONE, y0 = zy * ZONE;
		const z = await store.request(x0 >> 8, y0 >> 8);
		let count = 0, ground = 0;
		for (let y = 0; y < ZONE; y++) for (let x = 0; x < ZONE; x++) {
			const lx = (x0 + x) & 255, ly = (y0 + y) & 255;
			let col = false;
			for (let h = 1; h < 32; h++) {
				const id = z.blocks[lx | (ly << 8) | (h << 16)];
				if (id && id !== B.BWater) { count++; col = true; }
			}
			if (col) ground++;
		}
		special = count < 200 && ground <= 130;
		store.workers.forEach(w => w.terminate());
		if (special) render();
	};

	let myPhotos = null;   // mes photos prises dans cette zone (promesse, voir render)
	const render = () => {
		const s = loadState(), w = loadWallet();
		const r = s.rentals[key];
		const active = r && r.until > Date.now();
		let html = '';
		// Loin de la zone (ni dessus ni à côté) : un seul message, qui ne dit rien de la zone (louée, par qui, libre, publique...).
		// Sinon on trouverait les zones louées, même cachées de la fiche publique, en essayant les coordonnées une à une dans l'adresse.
		// Sa propre zone se gère (et se prolonge) de partout.
		const mine = active && (!r.ownerId || r.ownerId === w.id);
		// droit « Gérer » donné par le locataire : on gère et on prolonge la zone comme lui (sauf « Gérer » et la fiche publique)
		const manager = active && !mine && (r.rights || []).some(g => g.manage && (g.name || '').toLowerCase() === (w.pseudo || '').toLowerCase());
		const here = s.px === null ? null : [Math.floor(s.px / ZONE), Math.floor(s.py / ZONE)];
		if (!mine && !manager && !w.admin && (!here || Math.max(Math.abs(here[0] - zx), Math.abs(here[1] - zy)) > 1)) {
			box.innerHTML = `<p class="text">On ne loue pas une zone à distance : pour voir cette zone et la louer, il faut être <b>dessus</b> dans le jeu,
				ou sur une zone juste à côté.${here ? `<br><br>Vous êtes actuellement en zone [${here[0]}][${here[1]}].` : ''}</p>`;
			return;
		}
		// en ligne : zone louée par un autre joueur
		if (active && r.ownerId && r.ownerId !== w.id && !manager) {
			// la fin de la location : seulement pour les joueurs qui ont le droit d'y dormir
			const sleeper = (r.rights || []).some(g => g.sleep && (g.name || '').toLowerCase() === (w.pseudo || '').toLowerCase());
			box.innerHTML = `<p class="text">Cette zone est louée par <b>${esc(r.owner)}</b>${sleeper ? ` jusqu'au <b>${dateTime(r.until)}</b>` : ''}.</p>
				${r.name ? `<h2>${esc(r.name)}</h2>` : ''}${r.desc ? `<p class="text">${formatPost(r.desc)}</p>` : ''}`;
			return;
		}
		if (!active && isPublicZone(zx, zy)) {
			box.innerHTML = '<p class="text">Cette zone est une <b>zone publique</b> : elle ne peut pas être louée.</p>';
			return;
		}
		if (!active && !canRentZone(s, zx, zy)) {
			box.innerHTML = `<p class="text">Cette zone est <b>non habitée</b>, mais elle ne peut pas être louée : une zone à louer doit être collée à une
				zone publique ou à une zone déjà louée, par vous ou par un autre joueur.<br><br>Seul un mégakube de 27 kubes Téléport permet de s'exiler sur une zone isolée.</p>`;
			return;
		}
		// droits sur la zone ; un gérant ne touche ni à « Gérer » ni aux autres gérants (le serveur le vérifie aussi)
		const RIGHTS = ['put', 'take', 'sleep', 'manage'];
		const locked = (p, k) => manager && (k === 'manage' || !!p.manage);
		if (active) {
			const left = r.until - Date.now(), d = Math.floor(left / 86400000), h = Math.floor(left / 3600000) % 24;
			const until = `jusqu'au <b>${dateTime(r.until)}</b> (encore ${d} jour${d > 1 ? 's' : ''} et ${h} heure${h > 1 ? 's' : ''})${r.exile ? ' — exil' : ''}`;
			html += (manager ? `<p class="text">Cette zone est louée par <b>${esc(r.owner)}</b> ${until}. Vous avez le droit de la <b>gérer</b> :
				nom, description, droits des autres joueurs (sauf « Gérer ») et prolongation de la location, avec vos jetons.</p>`
				: `<p class="text">Vous louez cette zone ${until}.
				Vous êtes seul à pouvoir la modifier, les kubes béton peuvent y être pris, et vous avez le droit d'y dormir.</p>`)
				+ `
				<table class="maininfo" style="margin-left:0"><tr><th>Nom</th><td><input class="field" id="zname" maxlength="40" value="${esc(r.name || '')}"></td></tr>
				<tr><th>Description</th><td><textarea id="zdesc" maxlength="300">${esc(r.desc || '')}</textarea>
					<div class="smileybar">${SMILEY_BAR.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" alt="">`).join('')}</div></td></tr>
				${manager ? '' : `<tr><th>Confidentialité</th><td><label><input type="checkbox" id="zsecret"${r.secret ? ' checked' : ''}> Ne pas afficher cette zone sur ma fiche publique</label></td></tr>`}
				<tr><th></th><td><a href="#" class="button" id="zsave">Enregistrer</a></td></tr></table>
				<h2 style="font-variant:small-caps">Droits sur la zone</h2>
				<table class="table" id="rights"><tr><th>Joueur</th><th>Poser</th><th>Prendre</th><th>Dormir</th><th>Gérer</th><th></th></tr>
				${(r.rights || []).map((p, i) => p.name === '*' ? '' : `<tr><td>${esc(p.name)}</td>
					${RIGHTS.map(k => `<td><input type="checkbox" data-i="${i}" data-k="${k}"${p[k] ? ' checked' : ''}${locked(p, k) ? ' disabled' : ''}></td>`).join('')}
					<td>${locked(p) ? '' : `<a href="#" data-del="${i}"><img src="img/icons/suppr.gif" alt="Retirer"></a>`}</td></tr>`).join('')}
				<tr class="everyone" title="Tous les joueurs, sauf ceux de la liste au-dessus (leur ligne passe avant). Dormir et Gérer se donnent joueur par joueur."><td><i>Tout le monde</i></td>
					${['put', 'take'].map(k => `<td><input type="checkbox" data-all="${k}"${(r.rights || []).some(g => g.name === '*' && g[k]) ? ' checked' : ''}></td>`).join('')}
					<td>–</td><td>–</td><td></td></tr>
				<tr><td><input id="rname" maxlength="20" placeholder="Pseudo du joueur" style="width:130px" autocomplete="off"></td>
					<td><input type="checkbox" id="rput" checked></td><td><input type="checkbox" id="rtake" checked></td><td><input type="checkbox" id="rsleep"></td>
					<td><input type="checkbox" id="rmanage"${manager ? ' disabled' : ''}></td>
					<td><a href="#" class="button" id="radd" style="width:70px">Ajouter</a></td></tr></table>
				${net.logged ? `<h2 style="font-variant:small-caps">Photo de la zone</h2>
				<p class="text">Elle illustre la zone sur la page « Jouez ! ». Choisissez une de vos photos prises ici :</p>
				<div id="zphotos" class="zphotos"><p class="text">Chargement…</p></div>` : ''}
				<h2 style="font-variant:small-caps">Prolonger la location</h2>`;
		} else {
			html += `<p class="text">Cette zone est <b>non habitée</b>. En la louant, vous devenez seul à pouvoir la modifier, vous pouvez y prendre les kubes béton,
				lui donner un nom et une description, et y dormir. Vous avez <b>${w.tokens}</b> jetons <img src="img/muxxu/token.png" alt="" style="vertical-align:-20%">.</p>`;
		}
		html += `<table class="table"><tr><th>Nom et durée</th><th>Loyer</th><th></th></tr>`;
		for (const o of RENT_OFFERS) {
			if (o.id === 'special' && !special) continue;
			html += `<tr><td>${o.name}${o.cond ? `<br><small>${o.cond}</small>` : ''}</td>
				<td>${net.logged && !prices ? '…' : priceOf(o)} <img src="img/muxxu/token.png" alt="jetons"></td>
				<td><a href="#" class="button" data-o="${o.id}" style="width:90px">${active ? 'Prolonger' : 'Louer'}</a></td></tr>`;
		}
		html += '</table>';
		box.innerHTML = html;
		box.querySelectorAll('[data-o]').forEach(a => a.onclick = e => { e.preventDefault(); rent(RENT_OFFERS.find(o => o.id === a.dataset.o)); });
		// en ligne, nom, description et droits sont enregistrés sur le serveur
		const sendInfo = (rr, extra = {}) => api('rent_update', { zx, zy, name: rr.name || '', desc: rr.desc || '', rights: rr.rights || [], secret: !!rr.secret, ...extra }).then(applySync);
		// photo de la zone : vignettes de mes photos prises dans cette zone (liste demandée une seule fois par visite de la page)
		const pbox = document.getElementById('zphotos');
		if (pbox) {
			myPhotos ??= api('photo_list').then(res => res.photos.filter(p => p.zx === zx && p.zy === zy), () => []);
			myPhotos.then(list => {
				const cur = r.photo ? r.photo.id : 0;
				pbox.innerHTML = list.length
					? [`<button type="button" data-ph="0" class="${cur ? '' : 'on'}">Aucune</button>`,
						...list.map(p => `<button type="button" data-ph="${p.id}" class="${p.id === cur ? 'on' : ''}" title="${esc(p.title)}"><img src="${p.thumb}" alt="" loading="lazy"></button>`)].join('')
					: '<p class="text">Vous n’avez pas encore de photo prise dans cette zone : prenez-en une dans le jeu (Appareil photo).</p>';
				pbox.onclick = e => {
					const b = e.target.closest('[data-ph]');
					if (!b || b.classList.contains('on')) return;
					sendInfo(loadState().rentals[key], { photo: +b.dataset.ph }).then(render, err => sitePopup(`<p>${esc(err.message)}</p>`));
				};
			});
		}
		// zone cachée de la fiche publique : enregistrée dès que la case change
		const sec = document.getElementById('zsecret');
		if (sec) sec.onchange = () => {
			const st = loadState(); st.rentals[key].secret = sec.checked;
			if (!net.logged) saveState(st);   // jeu solo (sans serveur) : gardé dans le navigateur
			(net.logged ? sendInfo(st.rentals[key]) : Promise.resolve()).then(() => sitePopup(`<p>${sec.checked ? 'Cette zone n\'apparaît plus sur votre fiche publique.' : 'Cette zone apparaît de nouveau sur votre fiche publique.'}</p>`),
				e => { sec.checked = !sec.checked; sitePopup(`<p>${esc(e.message)}</p>`); });
		};
		const upd = f => {
			const st = loadState(); const rr = st.rentals[key]; rr.rights = rr.rights || []; f(rr.rights);
			if (net.logged) { sendInfo(rr).catch(e => sitePopup(`<p>${esc(e.message)}</p>`)).then(render); return; }
			saveState(st); render();
		};
		const add = document.getElementById('radd');
		if (add) add.onclick = e => {
			e.preventDefault();
			const n = document.getElementById('rname').value.trim();
			if (!n || n === '*') return;
			upd(list => list.push({ name: n.slice(0, 20), put: document.getElementById('rput').checked, take: document.getElementById('rtake').checked, sleep: document.getElementById('rsleep').checked, manage: !manager && document.getElementById('rmanage').checked }));
		};
		const rname = document.getElementById('rname');
		if (rname) {
			pseudoComplete(rname, 'one');   // Tab complète le pseudo
			rname.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.defaultPrevented) { e.preventDefault(); add.click(); } });   // Entrée : ajouter
		}
		// « Tout le monde » : une ligne « * » dans les droits, poser et prendre seulement ; retirée quand rien n'est coché
		box.querySelectorAll('[data-all]').forEach(c => c.onchange = () => upd(list => {
			let g = list.find(x => x.name === '*');
			if (!g) list.push(g = { name: '*', put: false, take: false, sleep: false, manage: false });
			g[c.dataset.all] = c.checked;
			if (!g.put && !g.take) list.splice(list.indexOf(g), 1);
		}));
		box.querySelectorAll('[data-k]').forEach(c => c.onchange = () => upd(list => { list[+c.dataset.i][c.dataset.k] = c.checked; }));
		box.querySelectorAll('[data-del]').forEach(a => a.onclick = e => { e.preventDefault(); upd(list => list.splice(+a.dataset.del, 1)); });
		box.querySelectorAll('.smileybar img').forEach(im => im.onclick = () => {
			const t = document.getElementById('zdesc');
			const p = t.selectionStart ?? t.value.length;
			t.value = t.value.slice(0, p) + im.dataset.c + t.value.slice(p);
			t.focus();
		});
		const save = document.getElementById('zsave');
		if (save) save.onclick = e => {
			e.preventDefault();
			const st = loadState();
			st.rentals[key].name = document.getElementById('zname').value.trim();
			st.rentals[key].desc = document.getElementById('zdesc').value.trim();
			const ok = () => sitePopup('<p>Les informations de la zone ont été enregistrées.</p>');
			if (net.logged) { sendInfo(st.rentals[key]).then(ok, e => sitePopup(`<p>${esc(e.message)}</p>`)); return; }
			saveState(st);
			ok();
		};
	};
	let busy = false;
	const rent = async o => {
		const s = loadState(), w = loadWallet();
		if (w.tokens < priceOf(o)) {
			sitePopup(`<p>Vous n'avez pas assez de jetons Muxxu (${priceOf(o)} nécessaires).</p>`, [['Obtenir des jetons', () => { location.href = 'jetons'; }], ['Annuler', null]]);
			return;
		}
		if (net.logged) {
			if (busy) return;
			busy = true;
			try {
				await pushState();
				const r = await api('rent', { zx, zy, offer: o.id });
				const st = loadState(); st.stats.rentDays += r.days; saveState(st);
				await pushState();
				await refreshAccount();
				document.querySelector('.mxlogged li.token a').firstChild.textContent = loadWallet().tokens + ' ';
				const own = !s.rentals[key] || !s.rentals[key].ownerId || s.rentals[key].ownerId === w.id || s.rentals[key].until <= Date.now();
				sitePopup(own ? `<p>La zone <b>[${zx}][${zy}]</b> est à vous jusqu'au ${dateTime(r.until)} !</p>`
					: `<p>La location de la zone <b>[${zx}][${zy}]</b> est prolongée jusqu'au ${dateTime(r.until)}.</p>`);
			} catch (e) { sitePopup(`<p>${esc(e.message)}</p>`); }
			busy = false;
			render();
			return;
		}
		const r = s.rentals[key] && s.rentals[key].until > Date.now() ? s.rentals[key] : { name: (s.rentals[key] || {}).name || '', desc: '' };
		const from = Math.max(Date.now(), r.until || 0);
		r.until = rentEnd(from, o);
		s.rentals[key] = r;
		s.stats.rentDays += Math.round((r.until - from) / 86400000);
		w.tokens -= o.price;
		w.history.unshift({ date: Date.now(), n: -o.price, label: `Kube : location de la zone [${zx}][${zy}]` });
		saveState(s); saveWallet(w);
		document.querySelector('.mxlogged li.token a').firstChild.textContent = w.tokens + ' ';
		sitePopup(`<p>La zone <b>[${zx}][${zy}]</b> est à vous jusqu'au ${dateTime(r.until)} !</p>`);
		render();
	};
	render();
	if (!fileProtocolWarning(document.createElement('div'))) scanZone();
}
