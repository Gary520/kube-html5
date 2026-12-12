// Interface du jeu : inventaire, jauge, mini-carte, infos de zone, popups — d'après Interface.hx, Minimap.hx et style.css
import { B, K_SPECIAL, blockMapColors } from './blocks.js';
import { KIND_LABELS } from './worldgen.js';
import { mapTop } from './zones.js';
import { ZONE, START_ZONES, withSmileys, loadWallet, pinColor, pinsAllowed, gpsOk } from './save.js';
import { esc } from './text.js';
import { onTap } from './touch.js';

const PAGE = 16;

// icône isométrique d'un kube : même géométrie que Interface.addInventory (40 x 45, échelle 20)
// points a(-1,0) b(1,0) c(0,.5) d(0,-.5) e(-1,h) f(0,h+.5) g(1,h), translation (1.025, .525)
export function drawKubeIcon(canvas, block, atlasImg) {
	const ctx = canvas.getContext('2d');
	const k = canvas.width / 40;
	const H = Math.sqrt(1 + 0.25);
	const P = (x, y) => [(x + 1.025) * 20 * k, (y + 0.525) * 20 * k];
	const a = P(-1, 0), b = P(1, 0), c = P(0, 0.5), d = P(0, -0.5), e = P(-1, H), f = P(0, H + 0.5), g = P(1, H);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	// silhouette sombre décalée (couleur 0x4C536F, échelle 0.95, +1 px)
	ctx.save();
	ctx.translate(k, k);
	ctx.scale(0.95, 0.95);
	ctx.fillStyle = '#4C536F';
	ctx.beginPath();
	ctx.moveTo(...a); ctx.lineTo(...d); ctx.lineTo(...b); ctx.lineTo(...g); ctx.lineTo(...f); ctx.lineTo(...e);
	ctx.closePath(); ctx.fill();
	ctx.restore();
	const smooth = block.name === 'BInvisible' || block.name === 'BTeleport';
	const face = (tileIdx, o, u, v, shade, poly) => {
		const tx = (tileIdx % 16) * 16, ty = Math.floor(tileIdx / 16) * 16;
		ctx.save();
		ctx.beginPath();
		ctx.moveTo(...poly[0]); for (const q of poly.slice(1)) ctx.lineTo(...q);
		ctx.closePath();
		ctx.clip();
		ctx.imageSmoothingEnabled = smooth;
		ctx.setTransform((u[0] - o[0]) / 16, (u[1] - o[1]) / 16, (v[0] - o[0]) / 16, (v[1] - o[1]) / 16, o[0], o[1]);
		ctx.drawImage(atlasImg, tx, ty, 16, 16, -0.05, -0.05, 16.1, 16.1);
		if (shade < 1) {
			ctx.fillStyle = `rgba(0,0,0,${1 - shade})`;
			ctx.fillRect(0, 0, 16, 16);
		}
		ctx.restore();
	};
	// coordonnées de texture d'origine (textures retournées de 180° au chargement, cf. Level.load)
	face(block.up, c, a, b, block.shade[0], [a, d, b, c]);
	face(block.side, c, a, f, block.shade[2], [a, c, f, e]);
	face(block.side, c, b, f, block.shade[3], [c, b, g, f]);
	if (block.kind === K_SPECIAL) {
		const [, r, gg, bb] = block.special.argb;
		ctx.globalCompositeOperation = 'source-atop';
		ctx.fillStyle = `rgba(${r},${gg},${bb},0.3)`;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.globalCompositeOperation = 'source-over';
	}
}


export class UI {
	constructor(game, root) {
		this.game = game;
		this.root = root;
		this.slotsEl = root.querySelector('#inv-slots');
		this.hand = root.querySelector('#bt-hand');
		this.photo = root.querySelector('#bt-photo');
		this.left = root.querySelector('#bt-left');
		this.right = root.querySelector('#bt-right');
		this.gauge = root.querySelector('#gauge-fill');
		this.info = root.querySelector('#infos');
		this.tuto = document.querySelector('#tuto');
		this.tip = root.querySelector('#tip');
		this.mini = root.querySelector('#minimap');
		this.miniCtx = this.mini.getContext('2d');
		this.scroll = 0;
		this.icons = new Map();
		this.selected = 0;
		this.infoTimer = 0;
		this.zoneKey = null;
		this.onPick = game.touchMode ? onTap : (el, fn) => { el.onclick = fn; };   // tactile : marche aussi pendant qu'on tient le stick
		this.onPick(this.hand, () => game.selectBlock(0));
		this.photo.onclick = () => game.takePhoto();
		this.left.onclick = () => { if (this.scroll > 0) { this.scroll -= PAGE; this.redraw(); } };
		this.right.onclick = () => { if (this.scroll + PAGE < this.invList().length) { this.scroll += PAGE; this.redraw(); } };
		if (game.touchMode) this.gauge.parentNode.onclick = () => this.notice(this.gauge.parentNode.title);   // pas d'infobulle au doigt
		this.mapColors = blockMapColors(game.blocks);
		this.seaColor = (this.mapColors[B.BWater] || { c: [74, 163, 202] }).c;
		this.miniTimer = 0;
		const R = 64;
		this.miniBuf = document.createElement('canvas');
		this.miniBuf.width = this.miniBuf.height = R * 2;
		this.miniImg = this.miniBuf.getContext('2d').createImageData(R * 2, R * 2);
	}

	icon(id) {
		let c = this.icons.get(id);
		if (!c) {
			c = document.createElement('canvas');
			c.width = 80; c.height = 90;
			drawKubeIcon(c, this.game.blocks[id], this.game.atlasImg);
			this.icons.set(id, c);
		}
		return c;
	}

	invList() {
		const inv = this.game.state.inv;
		return Object.keys(inv).map(Number).filter(id => inv[id] !== undefined && this.game.blocks[id]).sort((a, b) => a - b);
	}

	redraw() {
		let list = this.invList();
		if (this.scroll >= list.length) this.scroll = Math.max(0, Math.floor((list.length - 1) / PAGE) * PAGE);
		const max = this.game.invMax(), touch = this.game.touchMode;
		// tactile : une seule bande qui défile au doigt, sans les kubes épuisés ; refaite seulement si elle change (le défilement continue)
		if (touch) {
			list = list.filter(id => this.game.state.inv[id] > 0 || id === this.selected);
			const key = JSON.stringify([list.map(id => [id, this.game.state.inv[id]]), this.selected, max, this.game.state.items.camera]);
			if (key === this._invKey) return;
			this._invKey = key;
		}
		const left = this.slotsEl.scrollLeft;
		this.slotsEl.innerHTML = '';
		(touch ? list : list.slice(this.scroll, this.scroll + PAGE)).forEach((id, i) => {
			const el = document.createElement('div');
			el.className = 'slot' + (this.selected === id ? ' sel' : '');
			el.style.left = (14 + (i % 4) * 44) + 'px';
			el.style.top = (19 + (Math.floor(i / 4) + 1) * 49) + 'px';
			const img = document.createElement('canvas');
			img.width = 80; img.height = 90;
			img.getContext('2d').drawImage(this.icon(id), 0, 0);
			el.appendChild(img);
			const n = this.game.state.inv[id];
			const cnt = document.createElement('span');
			cnt.className = 'count' + (n === 0 ? ' zero' : n >= max ? ' full' : '');
			cnt.textContent = n;
			el.appendChild(cnt);
			this.onPick(el, () => this.game.selectBlock(id));
			if (!touch) {
				el.onmouseenter = () => this.showTip(this.game.blocks[id].label, el);
				el.onmouseleave = () => this.showTip(null);
			}
			this.slotsEl.appendChild(el);
		});
		if (touch) this.slotsEl.scrollLeft = left;
		this.left.classList.toggle('off', this.scroll === 0);
		this.right.classList.toggle('off', this.scroll + PAGE >= list.length);
		this.hand.classList.toggle('sel', this.selected === 0);
		this.photo.classList.toggle('off', !this.game.state.items.camera);
	}

	select(id) {
		this.selected = id;
		const i = this.invList().indexOf(id);
		if (i >= 0 && (i < this.scroll || i >= this.scroll + PAGE)) this.scroll = Math.floor(i / PAGE) * PAGE;
		this.redraw();
		if (this.game.touchMode) {   // pas de survol sur un écran tactile : le nom du kube choisi s'affiche un instant
			clearTimeout(this._tipT);
			this.showTip(id ? this.game.blocks[id].label : 'Main : prendre des kubes', this.hand);
			this._tipT = setTimeout(() => this.showTip(null), 1500);
		}
	}

	showTip(text, el) {
		if (!text) { this.tip.style.display = 'none'; return; }
		this.tip.textContent = text;
		this.tip.style.display = 'block';
		const r = el.getBoundingClientRect(), rr = this.root.getBoundingClientRect();
		const k = this.root.offsetWidth / (rr.width || 1);   // zoom du jeu
		this.tip.style.left = ((r.left - rr.left) * k + 10) + 'px';
		this.tip.style.top = ((r.bottom - rr.top) * k - 4) + 'px';
	}

	// messages (Interface.warning / notice) : affichés 5 secondes à la place des infos de zone
	warning(text) { this.setInfo(text, 'warning'); }
	notice(text) { this.setInfo(text, 'notice'); }
	ask(text) { this.setInfo(text, 'ask'); }   // demande de confirmation (orange)
	setInfo(text, cls) {
		this.info.innerHTML = `<div class="${cls}">${esc(text).replace(/\n/g, '<br>')}</div>`;   // \n : saut de ligne
		this.infoTimer = 5;
	}
	clearInfo() { this.infoTimer = 0; this.zoneKey = null; }
	// message rouge avec, juste en dessous, un lien blanc qui fait une action dans le jeu (ex. : boire une Eau Minérale Vital).
	// Dans le même paragraphe : même police, même taille, même interligne ; le cadre (#infos, 100 px, overflow hidden) n'a la
	// place que pour une ligne sous un message de 4 lignes, le libellé doit donc tenir sur une ligne (146 px).
	warningAction(text, label, fn) {
		this.info.innerHTML = `<div class="warning">${esc(text)}<br><a href="#" class="infoAction">${esc(label)}</a></div>`;
		this.info.querySelector('a').onclick = e => { e.preventDefault(); fn(); };
		this.infoTimer = 8;
	}

	// notification de récompense débloquée, en haut au milieu de la page
	rewardToast(r) {
		const el = document.createElement('div');
		el.className = 'rewardToast';
		el.innerHTML = `<img src="${r.icon}" alt=""><div><b>Récompense débloquée !</b><br>${esc(r.label)}</div>`;
		(document.fullscreenElement || document.body).appendChild(el);
		requestAnimationFrame(() => el.classList.add('show'));
		setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 600); }, 5000);
		el.onclick = () => window.open('mapage', '_blank', 'noopener');
	}

	// message vert avec un lien (ouvert dans un autre onglet pour ne pas quitter la partie)
	noticeLink(text, label, href) {
		this.info.innerHTML = `<div class="notice">${esc(text)} <a href="${href}" target="_blank" rel="noopener">${esc(label)}</a></div>`;
		this.info.querySelector('a').onclick = () => { this.game.save(); };
		this.infoTimer = 8;
	}

	// clic sur un kube Forum : un lien dans le panneau, qui ouvre la page du forum de la zone
	forumLink(zx, zy) {
		this.info.innerHTML = `<div class="notice">Ce kube mène au <a href="forum?zx=${zx}&zy=${zy}" target="_blank" rel="noopener">forum de la zone</a>.<br><small>Pour le ramasser : <b>${this.game.touchMode ? 'appui long' : 'Maj + clic'}</b>.</small></div>`;
		this.info.querySelector('a').onclick = () => { this.game.save(); this.infoTimer = 0.1; };
		this.infoTimer = 12;
	}

	setTuto(html) {
		if (!this.tuto || this._tuto === html) return;
		this._tuto = html;
		this.tuto.innerHTML = html || '';
		this.tuto.style.display = html ? 'block' : 'none';
	}

	// message du jeu avec un bouton « Continuer » (noyade, lave, location...) : popup du site (.sitePopup) au milieu de l'écran
	popup(text, done) {
		const ov = document.createElement('div');
		ov.className = 'popupOverlay';
		// espace insécable avant ? ! : ; (ponctuation française : jamais seule en début de ligne)
		ov.innerHTML = `<div class="sitePopup"><div class="popupbottom"><div class="popupbg">
			<p>${esc(text).replace(/ ([?!:;»])/g, ' $1')}</p><p><a href="#" class="button">Continuer</a></p></div></div></div>`;
		(document.fullscreenElement || document.body).appendChild(ov);   // en plein écran, seul l'élément du jeu est affiché
		ov.querySelector('a').onclick = e => { e.preventDefault(); ov.remove(); if (done) done(); };
	}

	// Fenêtre du jeu, centrée sur la vue 3D et suivant sa taille (zoom, vue large, plein écran), dans le style des panneaux
	// bleus de l'interface (fond #44526F, bordure de pierre claire). buttons : [[texte, action], ...] ; dim : assombrit la vue.
	gameWindow(html, buttons = [['Continuer', null]], { dim = false } = {}) {
		const c = this.game.canvas;
		const ov = document.createElement('div');
		ov.className = 'kwinOverlay' + (dim ? ' dim' : '');
		ov.innerHTML = `<div class="kwin">${html}<p class="kwinButtons">${buttons.map((b, i) => `<a href="#" class="button" data-i="${i}">${esc(b[0])}</a>`).join(' ')}</p></div>`;
		c.parentNode.appendChild(ov);
		const fit = () => Object.assign(ov.style, { left: c.offsetLeft + 'px', top: c.offsetTop + 'px', width: c.clientWidth + 'px', height: c.clientHeight + 'px' });
		const onFs = () => setTimeout(fit, 50);
		fit();
		window.addEventListener('resize', fit);
		document.addEventListener('fullscreenchange', onFs);
		ov.querySelectorAll('a.button').forEach(a => a.onclick = e => {
			e.preventDefault();
			ov.remove();
			window.removeEventListener('resize', fit);
			document.removeEventListener('fullscreenchange', onFs);
			const cb = buttons[+a.dataset.i][1];
			if (cb) cb();
		});
		return ov;
	}

	// infos de zone, comme le panneau HTML d'origine (.game .zone)
	zoneInfo() {
		const g = this.game;
		const z = g.zoneOf(g.px, g.py);
		const rent = g.rentalOf(z.zx, z.zy);
		const rentTime = left => `${Math.floor(left / 86400)}j ${Math.floor(left / 3600) % 24}h ${Math.floor(left / 60) % 60}min ${String(left % 60).padStart(2, '0')}s`;
		const key = z.zx + ',' + z.zy + (rent ? ':' + JSON.stringify([rent.name, rent.owner, rent.ownerId, rent.desc, rent.rights]) : '');
		// même zone, même location : seul le temps restant change, chaque seconde. Le reste du cadre n'est pas réécrit, sinon
		// un clic sur un lien (pseudo, Gérer) se perdait quand le cadre changeait entre l'appui et le relâchement.
		if (key === this.zoneKey) {
			if (rent && this.zoneTimer) this.zoneTimer.textContent = rentTime(Math.max(0, Math.floor((rent.until - Date.now()) / 1000)));
			return;
		}
		this.zoneKey = key;
		this.zoneTimer = null;
		const start = g.museum ? null : START_ZONES.find(s => s.zx === z.zx && s.zy === z.zy);
		const pos = `Zone [${z.zx}][${z.zy}]`;
		let html = '<div class="zone">';
		let more = '';
		const az = g.museum && g.archiveZones ? g.archiveZones.get(z.zx + ',' + z.zy) : null;
		if (g.museum) {
			// Monde d'origine : nom, propriétaire et description de la zone à l'époque (archive)
			if (az) {
				const by = az[3] ? `Louée par <u>${esc(az[3])}</u>` : 'Zone publique';
				html += `<div class="pos">${pos}</div><div class="name">${esc(az[2])}</div><div class="user">${by}</div>
					${az[4] ? `<div class="desc">${esc(az[4]).slice(0, 160)}</div>` : ''}`;
				more = `<b>${esc(az[2])}</b><br>${by}${az[3] && az[5] ? ` (jusqu'en ${az[5]})` : ''}<br><br>${esc(az[4]).replace(/\n/g, '<br>')}`;
			} else html += `<div class="pos">${pos}</div><div class="desc">Monde d'origine</div>`;
		} else if (start) {
			html += `<div class="pos">${pos}</div><div class="name">${esc(start.name)}</div><div class="desc">Zone Publique<br>${esc(start.desc)}</div>`;
			more = `<b>${esc(start.name)}</b><br><i>Zone Publique</i><br><br>${esc(start.desc)}`;
		} else if (rent) {
			const left = Math.max(0, Math.floor((rent.until - Date.now()) / 1000));
			const w = loadWallet(), owner = rent.owner || g.pseudo;
			// bouton Gérer : pour le locataire, et pour les joueurs à qui il a donné le droit « Gérer »
			const mine = !rent.ownerId || rent.ownerId === w.id
				|| (rent.rights || []).some(r => r.manage && (r.name || '').toLowerCase() === (w.pseudo || '').toLowerCase());
			// temps restant : pour le locataire et les joueurs qui ont le droit de gérer ou de dormir dans la zone, pas pour les visiteurs
			const sees = mine || (rent.rights || []).some(r => r.sleep && (r.name || '').toLowerCase() === (w.pseudo || '').toLowerCase());
			const time = rentTime(left);
			// pseudo du locataire : sa page (la sienne : Ma page), dans un autre onglet
			const page = owner.toLowerCase() === (w.pseudo || '').toLowerCase() ? 'mapage' : 'joueur?u=' + encodeURIComponent(owner);
			const who = `<a class="who" href="${page}" target="_blank" rel="noopener" title="Voir la page de ${esc(owner)}">${esc(owner)}</a>`;
			html += `<div class="pos">${pos}${mine ? ` <a class="button" href="louer?zx=${z.zx}&zy=${z.zy}" target="_blank" rel="noopener">Gérer</a>` : ''}</div>
				<div class="name">${esc(rent.name || 'Sans nom')}</div>
				<div class="user">Louée par ${who}</div>
				${sees ? `<div class="timer">${time}</div>` : ''}
				${rent.desc ? `<div class="desc">${withSmileys(rent.desc)}</div>` : ''}`;
			more = `<b>${esc(rent.name || 'Sans nom')}</b><br>Louée par ${who}${sees ? `<br><span class="timer">${time}</span>` : ''}<br><br><i>${withSmileys(rent.desc || '')}</i>`;
		} else {
			html += `<div class="pos">${pos} <a class="button rent" href="louer?zx=${z.zx}&zy=${z.zy}" target="_blank" rel="noopener">Louer</a></div>
				<div class="desc">Non habitée</div>`;
		}
		if (more) html += `<div class="more"><a class="button" href="#">+</a></div>`;
		this.info.innerHTML = html + '</div>';
		if (rent) this.zoneTimer = this.info.querySelector('.timer');
		// le bouton Louer est toujours là ; s'il est impossible de louer, on explique pourquoi au milieu de l'écran
		// Louer / Gérer : dans un autre onglet, la partie est sauvegardée et continue (plein écran compris)
		this.info.querySelectorAll('a[target=_blank]').forEach(a => { a.onclick = () => { g.save(); }; });
		const rb = this.info.querySelector('a.rent');
		if (rb && !g.canRent(z.zx, z.zy)) rb.onclick = e => {
			e.preventDefault();
			this.popup('Vous ne pouvez pas louer cette zone : une zone ne peut être louée que si elle est collée à une zone publique ou à une zone déjà louée (par vous ou par un autre joueur).');
		};
		const m = this.info.querySelector('.more a');
		if (m) m.onclick = e => {
			e.preventDefault();
			const t = document.getElementById('text');
			t.innerHTML = `<a href="#" class="close"></a><div class="pos">${pos}</div>${more}`;
			t.style.display = 'block';
			t.querySelectorAll('a[target=_blank]').forEach(a => { a.onclick = () => { g.save(); }; });
			// mobile : la grande fenêtre remplace la petite tant qu'elle est ouverte (sinon elles se superposent)
			if (document.body.classList.contains('touchplay')) this.info.style.visibility = 'hidden';
			t.querySelector('.close').onclick = ev => { ev.preventDefault(); t.style.display = 'none'; this.info.style.visibility = ''; };
		};
	}

	update(dt) {
		const g = this.game;
		if (this.infoTimer > 0) {
			this.infoTimer -= dt;
			if (this.infoTimer <= 0) this.zoneKey = null;
		} else this.zoneInfo();
		// jauge : énergie, ou souffle quand on nage (Interface.updateInfos)
		const ratio = Math.max(0, Math.min(1, g.swimming ? 1 - g.swimDistance / g.maxSwimDistance() : g.power / g.POWER));
		// largeur au centième de pixel (bord lissé par clip-path), plus arrondie au pixel entier : le souffle avançait par
		// à-coups (un cran tous les dixièmes de seconde) et un kube d'énergie (153 px / 125 kubes = 1,22 px) enlevait tantôt
		// 1 px, tantôt 2. Le souffle, qui baisse un peu à chaque image en nageant, suit en plus la valeur en douceur ;
		// l'énergie baisse d'un coup par kube. En passant de l'une à l'autre : pas d'animation.
		if (g.swimming !== this._gaugeSwim) { this._gaugeSwim = g.swimming; this._gaugeShown = ratio; }
		else this._gaugeShown = g.swimming ? this._gaugeShown + (ratio - this._gaugeShown) * Math.min(1, dt * 15) : ratio;
		if (Math.abs(this._gaugeShown - ratio) < 1e-4) this._gaugeShown = ratio;
		// comme l'original : la pilule entière est dessinée, puis coupée net à droite selon le niveau
		// (seul le bout gauche est arrondi, sauf quand la jauge est pleine)
		const W = 153, w = Math.round(this._gaugeShown * W * 100) / 100;
		// écrit dans la page seulement si la jauge a changé (pas 5 écritures de style à chaque image)
		const title = g.swimming ? 'Souffle' : `Énergie : ${Math.floor(g.power / g.BLOCK_POWER)} kubes`, key = w + '|' + g.swimming + '|' + title;
		if (this._gaugeKey !== key) {
			this._gaugeKey = key;
			this.gauge.style.width = W + 'px';
			this.gauge.style.clipPath = w < W ? `inset(0 ${W - w}px 0 0)` : '';
			this.gauge.style.display = w > 0.05 ? '' : 'none';
			this.gauge.classList.toggle('swim', g.swimming);
			this.gauge.parentNode.title = title;
		}
		this.miniTimer -= dt;
		this.drawMinimap(this.miniTimer <= 0);
		if (this.miniTimer <= 0) this.miniTimer = 0.5;
	}

	// mini-carte : vue de dessus qui tourne avec le joueur, quadrillage des zones en pointillés (Minimap.hx)
	drawMinimap(force) {
		const g = this.game, store = g.store;
		const buf = this.miniBuf, W = buf.width, R = W >> 1;
		const d = this.miniImg.data;
		const px = Math.floor(g.px), py = Math.floor(g.py);
		// les pixels ne sont recalculés que lorsqu'on change de kube (ou toutes les 0,5 s pour les modifications)
		const rebuild = force || px !== this._mpx || py !== this._mpy;
		this._mpx = px; this._mpy = py;
		let k = 0;
		if (rebuild) {
		for (let y = 0; y < W; y++)
			for (let x = 0; x < W; x++) {
				const wx = px + x - R, wy = py + y - R;
				const zone = store.getZone(wx >> 8, wy >> 8);
				let [r, gg, b] = this.seaColor;   // zone pas encore générée : couleur de la mer, jamais de noir
				if (zone) {
					const a = (wx & 255) + (wy & 255) * 256;
					const [id, h] = mapTop(zone, a, B.BInvisible);   // les kubes mirages restent invisibles
					const mc = this.mapColors[id];
					if (mc) {
						const f = mc.soil ? 0.9 + 0.6 * (h >> 1) / 16 : 1;   // Interface.initMapColors
						r = mc.c[0] * f; gg = mc.c[1] * f; b = mc.c[2] * f;
					}
				}
				d[k++] = r; d[k++] = gg; d[k++] = b; d[k++] = 255;
			}
		buf.getContext('2d').putImageData(this.miniImg, 0, 0);
		}
		const c = this.miniCtx, S = this.mini.width;
		c.setTransform(1, 0, 0, 1, 0, 0);
		c.clearRect(0, 0, S, S);
		// le trou du panneau fait 130 px : la carte s'arrête 1 px avant le bord sombre, comme l'original
		const RAD = 64;
		c.save();
		c.beginPath();
		c.arc(S / 2, S / 2, RAD, 0, Math.PI * 2);
		c.clip();
		c.translate(S / 2, S / 2);
		const scale = 3;   // Minimap.hx : mc.scaleX = 3
		c.scale(scale, scale);
		c.rotate(-g.angle - Math.PI / 2);   // le joueur regarde toujours vers le haut
		c.imageSmoothingEnabled = false;
		// décalage sous-kube : la carte glisse en continu
		c.drawImage(buf, -R - (g.px - px), -R - (g.py - py));
		// quadrillage des zones (32 x 32) : pointillés blancs et une croix à chaque intersection
		c.strokeStyle = '#fff';
		c.lineWidth = 1.5 / scale;
		c.setLineDash([7 / scale, 5 / scale]);
		c.beginPath();
		const fx = g.px, fy = g.py;
		const gx0 = Math.floor((fx - R) / ZONE) * ZONE, gy0 = Math.floor((fy - R) / ZONE) * ZONE;
		// les pointillés partent des coins des zones : ils restent fixes sur la carte
		const yEnd = fy + R + ZONE, xEnd = fx + R + ZONE;
		for (let zx = gx0; zx <= fx + R; zx += ZONE) { c.moveTo(zx - fx, gy0 - fy); c.lineTo(zx - fx, yEnd - fy); }
		for (let zy = gy0; zy <= fy + R; zy += ZONE) { c.moveTo(gx0 - fx, zy - fy); c.lineTo(xEnd - fx, zy - fy); }
		c.stroke();
		c.setLineDash([]);
		c.lineWidth = 2 / scale;
		c.beginPath();
		const cr = 7 / scale;
		for (let zx = gx0; zx <= fx + R; zx += ZONE)
			for (let zy = gy0; zy <= fy + R; zy += ZONE) {
				c.moveTo(zx - fx - cr, zy - fy); c.lineTo(zx - fx + cr, zy - fy);
				c.moveTo(zx - fx, zy - fy - cr); c.lineTo(zx - fx, zy - fy + cr);
			}
		c.stroke();
		c.restore();
		// le joueur : une petite croix au centre
		c.strokeStyle = '#fff';
		c.lineWidth = 1.5;
		c.beginPath();
		c.moveTo(S / 2 - 4, S / 2); c.lineTo(S / 2 + 4, S / 2);
		c.moveTo(S / 2, S / 2 - 4); c.lineTo(S / 2, S / 2 + 4);
		c.stroke();
		// boussole Club'Mer : un petit triangle blanc sur le bord du cercle, côté sud (Minimap.hx : « actually south »)
		if (g.state.items.compass) {
			const a = -g.angle;   // le sud (+y) une fois la carte tournée
			const rr = RAD + 1;   // la pointe touche et dépasse le contour, comme l'original
			c.save();
			c.translate(S / 2 + Math.cos(a) * rr, S / 2 + Math.sin(a) * rr);
			c.rotate(a);
			c.fillStyle = '#f2f2f2';
			c.strokeStyle = '#555';
			c.lineWidth = 1;
			c.beginPath();
			c.moveTo(3, 0); c.lineTo(-4, -6); c.lineTo(-4, 6); c.closePath();
			c.fill(); c.stroke();
			c.restore();
		}
		// Boussole niveaux 2 à 4 : repères posés sur la page Carte (1 à 3), chacun de sa couleur. Loin : une flèche sur le bord du
		// cercle, vers le repère, de la taille de celle de la boussole ; assez près pour être sur la mini-carte : un point à sa place.
		const pins = Array.isArray(g.state.pins) ? g.state.pins.slice(0, pinsAllowed(g.state.items)) : [];   // niveau 2 : 1, 3 : 2, 4 : 3
		for (const p of pins) {
			const dx = p.x - g.px, dy = p.y - g.py, a = Math.atan2(dy, dx) - g.angle - Math.PI / 2, d = Math.hypot(dx, dy) * scale;
			c.save();
			c.fillStyle = pinColor(p)[0]; c.strokeStyle = '#333'; c.lineWidth = 1;
			if (d < RAD - 4) {   // sur la mini-carte
				c.beginPath(); c.arc(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, 3, 0, Math.PI * 2); c.fill(); c.stroke();
			} else {   // même flèche que la boussole (ci-dessus), sur le bord du cercle
				const rr = RAD + 1;
				c.translate(S / 2 + Math.cos(a) * rr, S / 2 + Math.sin(a) * rr);
				c.rotate(a);
				c.beginPath(); c.moveTo(3, 0); c.lineTo(-4, -6); c.lineTo(-4, 6); c.closePath();
				c.fill(); c.stroke();
			}
			c.restore();
		}
		// balise GPS (Boussole niveau 4) : amis réciproques, en vert, comme les repères (point sur la mini-carte, sinon flèche au bord),
		// avec l'initiale de leur pseudo
		if (gpsOk(g.state.items)) for (const f of g.gpsFriends || []) {
			const dx = f.x - g.px, dy = f.y - g.py, a = Math.atan2(dy, dx) - g.angle - Math.PI / 2, d = Math.hypot(dx, dy) * scale;
			const near = d < RAD - 4, r = near ? d : RAD + 1;
			c.save();
			c.fillStyle = '#2ecc71'; c.strokeStyle = '#0d3b20'; c.lineWidth = 1;
			c.translate(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
			if (near) { c.beginPath(); c.arc(0, 0, 3.5, 0, Math.PI * 2); c.fill(); c.stroke(); }
			else { c.rotate(a); c.beginPath(); c.moveTo(3, 0); c.lineTo(-4, -6); c.lineTo(-4, 6); c.closePath(); c.fill(); c.stroke(); c.rotate(-a); }
			// initiale, vers l'intérieur du cercle
			const k = near ? 8 : 11;
			c.font = 'bold 8px Verdana, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
			c.lineWidth = 2.5; c.strokeStyle = 'rgba(0,0,0,0.75)'; c.fillStyle = '#c9ffdd';
			const tx = near ? 0 : -Math.cos(a) * k, ty = near ? -k : -Math.sin(a) * k, ch = (f.pseudo || '?')[0].toUpperCase();
			c.strokeText(ch, tx, ty); c.fillText(ch, tx, ty);
			c.restore();
		}
	}
}

export { B };
