// Page « Carte » (carte.html) : zones visitées et révélées par les Dolmens.
import { siteChrome, requireRegistered, loadAtlas, fileProtocolWarning, net, api, loadWallet, siteReady, prefetch } from '../site.js';
import { esc } from '../text.js';
import { loadState, saveState, applySync, ZONE, START_ZONES, PIN_COLORS, pinColor, pinFreeColor, pinsAllowed, compassLvl } from '../save.js';
import { buildBlockTable, blockMapColors, B } from '../blocks.js';
import { KIND_LABELS } from '../worldgen.js';
import { ZoneStore, mapTop } from '../zones.js';
const PIN_K = 0.6;   // taille des repères de la carte (1 : la première version, jugée trop grosse)
if (loadWallet().id) { prefetch('map_zones'); prefetch('gps'); }
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
// carte en ligne : vue du dessus calculée par le serveur (action « maptop » : 65 536 kubes puis 65 536 hauteurs par grande zone,
// puis 65 536 biomes). Au plus MAX_FETCH demandes à la fois, la plus récente d'abord (la vue du moment avant celles qu'on a
// quittées). Une fois l'image d'une grande zone faite, seuls ses biomes restent (survol) : slim ; forget la retire tout à fait.
const MAX_FETCH = 4;
function serverMap() {
	const zones = new Map(), pend = new Map(), queue = [];
	let running = 0;
	const pump = () => {
		while (running < MAX_FETCH && queue.length) {
			const { k, bx, by, done } = queue.pop();
			running++;
			fetch('api/maptop', {
				method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Kube': '1' }, body: JSON.stringify({ bx, by }),
			}).then(r => r.arrayBuffer()).then(buf => {
				const u = new Uint8Array(buf);
				// biomes en 3e partie (survol ; absents dans les anciens fichiers)
				const z = { top: u.subarray(0, 65536), height: u.subarray(65536, 131072), biome: u.length >= 196608 ? u.subarray(131072, 196608) : null };
				if (pend.has(k)) zones.set(k, z);   // oubliée entre-temps : rien à garder
				return z;
			}).catch(() => null).then(z => { pend.delete(k); running--; pump(); done(z); });
		}
	};
	return {
		getZone: (bx, by) => zones.get(bx + ',' + by),
		request(bx, by) {
			const k = bx + ',' + by;
			if (!pend.has(k)) pend.set(k, new Promise(done => { queue.push({ k, bx, by, done }); pump(); }));
			return pend.get(k);
		},
		slim(bx, by) {
			const k = bx + ',' + by, z = zones.get(k);
			if (z && z.top) zones.set(k, { biome: z.biome ? z.biome.slice() : null });   // copie : libère les 192 Ko reçus
		},
		forget(bx, by) {
			const k = bx + ',' + by;
			zones.delete(k);
			const q = queue.findIndex(e => e.k === k);
			if (q >= 0) { queue[q].done(null); queue.splice(q, 1); pend.delete(k); }
		},
	};
}
if (requireRegistered()) {
	siteChrome({ active: 'carte' });
	const canvas = document.getElementById('worldmap');
	if (!fileProtocolWarning(document.getElementById('swf_map'))) {
		const { meta } = await loadAtlas();
		const colors = blockMapColors(buildBlockTable(meta));
		const s = loadState();
		// en ligne, le monde est secret : le serveur envoie seulement la vue du dessus des zones que le joueur connaît
		// (découvertes avec les Dolmens, autour de sa position, zones de départ et zones louées), le reste reste noir
		const store = net.logged ? serverMap() : new ZoneStore(s.universe, { maxZones: 16, workers: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)) });
		const ctx = canvas.getContext('2d');
		const hidden = new Image(); hidden.src = 'img/game/map_hidden.png';
		const me = s.px === null ? { x: 0, y: 0 } : { x: s.px, y: s.py };
		// zones visibles : révélées par les dolmens + la zone où est le joueur (pas celles d'à côté)
		const mzr = net.logged ? await api('map_zones').catch(() => ({ zones: [] })) : null;
		const served = mzr ? mzr.zones : null;   // null : admin, tout est visible
		// repères du joueur, notés par le serveur : dernière noyade / brûlure, dernière position avant un DTC ou avant minuit
		const marks = (mzr && mzr.marks) || {};
		const MARKS = [];
		if (marks.death) MARKS.push({ ...marks.death, k: 'death', icon: marks.death.r === 'lava' ? '🔥' : '💧', color: marks.death.r === 'lava' ? '#e8552b' : '#2f86d6',
			label: 'Ma dernière mort', what: marks.death.r === 'lava' ? 'Brûlé dans la lave' : 'Noyé' });
		// avant minuit et avant le DTC : deux repères à part (left : l'ancien repère unique, l'un ou l'autre)
		const night = marks.night || (marks.left && marks.left.w !== 'dtc' ? marks.left : null);
		const dtc = marks.dtc || (marks.left && marks.left.w === 'dtc' ? marks.left : null);
		if (night) MARKS.push({ ...night, k: 'night', icon: '🌙', color: '#3c4a7a', label: 'Avant minuit', what: 'Dernière position avant minuit' });
		if (dtc) MARKS.push({ ...dtc, k: 'dtc', icon: '🌀', color: '#8e44c9', label: 'Avant le DTC', what: 'Dernière position avant le Dématérialisateur' });
		const when = t => new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
		// Repères de la Boussole (niveau 3 et plus : 3), posés en cliquant sur la carte (bouton « Poser un repère »),
		// couleur changée avec ✎, retirés avec la croix. Gardés par le serveur (action pins) ; dans le jeu, des flèches de leur couleur
		// les montrent sur la mini-carte.
		const PIN_MAX = pinsAllowed(s.items);
		let pins = Array.isArray(mzr && mzr.pins) ? mzr.pins : Array.isArray(s.pins) ? s.pins : [];
		pins = pins.slice(0, PIN_MAX);
		let pinMode = false;   // true : le prochain clic sur la carte pose un repère
		let pinEdit = -1;      // repère dont on choisit la couleur (bouton ✎)
		const pinMarks = () => pins.map(p => ({ ...p, icon: '', color: pinColor(p)[0], pin: true, k: 'pin',
			what: `Repère ${pinColor(p)[1]} (posé le ${when(p.t)})`, t: p.t }));
		const pinPlaces = () => {
			if (!PIN_MAX) return [];   // pas de repères avant la Boussole niveau 3 : aucun bouton
			return [
				...pins.map((p, i) => ({ label: `Repère ${pinColor(p)[1]}`, color: pinColor(p)[0], title: `Zone [${Math.floor(p.x / ZONE)}][${Math.floor(p.y / ZONE)}] — posé le ${when(p.t)}`,
					x: p.x, y: p.y, zone: [Math.floor(p.x / ZONE), Math.floor(p.y / ZONE)], cls: 'pin', pin: true, rm: i })),
				pins.length >= PIN_MAX ? { label: '📍 Poser un repère', cls: 'pinadd', off: true,
					title: `${PIN_MAX} repères au plus avec votre Boussole, retirez-en un avec sa croix` }
					: { label: pinMode ? 'Cliquez sur la carte… (Échap : annuler)' : '📍 Poser un repère', cls: 'pinadd' + (pinMode ? ' on' : ''), add: true,
						title: 'Puis cliquez sur la carte, à l’endroit du repère' },
			];
		};
		// Balise GPS (Boussole niveau 4) : amis ajoutés par leur pseudo (encadré sous la carte) ; ceux qui nous ont ajoutés aussi
		// (réciproques) sont sur la carte, à leur dernière position connue. Tout le monde tient sa liste : c'est son accord pour être vu.
		let gps = net.logged ? await api('gps').catch(() => null) : null;   // { list, max, on } ; null : hors ligne
		// seulement les amis en train de jouer (le serveur ne donne jamais d'ancienne position) ; liste redemandée toutes les 15 s
		const gpsMarks = () => gps && gps.on ? gps.list.filter(f => f.x !== undefined).map(f => ({ x: f.x + 0.5, y: f.y + 0.5, k: 'gps', icon: '👤', color: '#1f9d55',
			label: f.pseudo, what: `${f.pseudo}, en jeu`, t: Date.now() })) : [];
		const allMarks = () => [...MARKS, ...pinMarks(), ...gpsMarks()];
		const gpsPlaces = () => gpsMarks().map(m => ({ label: `👤 ${m.label}`, title: `${m.what} — Zone [${Math.floor(m.x / ZONE)}][${Math.floor(m.y / ZONE)}]`,
			x: m.x, y: m.y, zone: [Math.floor(m.x / ZONE), Math.floor(m.y / ZONE)], cls: 'gps', pin: true }));
		const setPinMode = on => { pinMode = on; pinEdit = -1; canvas.classList.toggle('pinmode', on); renderBar(); };
		addEventListener('keydown', e => { if (e.key === 'Escape' && (pinMode || pinEdit >= 0)) setPinMode(false); });
		async function savePins(l) {
			const old = pins;
			pins = l; renderBar(); schedule();
			try {
				if (net.logged) { const r = await api('pins', { pins: l }); pins = r.pins; applySync({ pins: r.pins }); }
				else { const st = loadState(); st.pins = l; saveState(st); }   // jeu solo : gardé dans le navigateur
			} catch (e) { pins = old; info.textContent = e.message; }
			renderBar(); schedule();
		}
		const visible = new Set(served || s.discovered);
		const mz = { x: Math.floor(me.x / ZONE), y: Math.floor(me.y / ZONE) };
		visible.add(mz.x + ',' + mz.y);
		for (const z of START_ZONES) visible.add(z.zx + ',' + z.zy);
		let scale = 1;            // pixels par kube (zone = 32 px à l'échelle 1)
		// vue lointaine : en dessous de FAR (une zone = 4 px), fond uni, zones connues en points, repères toujours visibles,
		// jusqu'à MIN_SCALE (une zone = 1/4 de pixel : environ 3 000 zones de large)
		const FAR = 0.125, MIN_SCALE = 1 / 128;
		const avg = new Map();    // zone connue -> couleur moyenne (points de la vue lointaine)
		const KNOWN = '#4aa3cb';  // zone connue pas encore chargée (bleu, comme une zone en cours de chargement au zoom normal)
		let cx = me.x, cy = me.y; // centre de la vue en kubes
		let focus = null;         // zone encadrée (boutons sous la carte)
		const asked = new Set();  // grandes zones (256) déjà demandées
		// un seul redessin par image, quel que soit le nombre de zones qui arrivent
		let queued = false;
		const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } };
		// zones connues, regroupées par grande zone générée (256 x 256) : une seule image par grande zone,
		// avec seulement les pixels des zones connues (le reste est transparent)
		const known = [...visible].map(k => k.split(',').map(Number));
		const bigs = new Map();
		for (const [zx, zy] of known) {
			const bx = Math.floor(zx * ZONE / 256), by = Math.floor(zy * ZONE / 256), k = bx + ',' + by;
			if (!bigs.has(k)) bigs.set(k, { bx, by, zones: [], canvas: null });
			bigs.get(k).zones.push([zx, zy]);
		}
		const bigTile = e => {
			e.used = frame;
			if (e.canvas) return e.canvas;
			let big = store.getZone(e.bx, e.by);
			if (big && !big.top) { store.forget?.(e.bx, e.by); asked.delete(e.bx + ',' + e.by); big = null; }   // image libérée : on la redemande
			if (!big) { const k = e.bx + ',' + e.by; if (!asked.has(k)) { asked.add(k); store.request(e.bx, e.by).then(() => { farLayer = null; schedule(); }); } return null; }
			const c = document.createElement('canvas'); c.width = c.height = 256;
			const cc = c.getContext('2d'), img = cc.createImageData(256, 256), d = img.data;
			for (const [zx, zy] of e.zones) {
				const ox = ((zx * ZONE) % 256 + 256) % 256, oy = ((zy * ZONE) % 256 + 256) % 256;
				for (let y = oy; y < oy + ZONE; y++) for (let x = ox; x < ox + ZONE; x++) {
					const a = x + y * 256, i = a * 4;
					const [tid, th] = mapTop(big, a, B.BInvisible);   // les kubes mirages restent invisibles
					const mc = colors[tid];
					const f = mc && mc.soil ? 0.9 + 0.6 * (th >> 1) / 16 : 1;
					const col = mc ? mc.c : [30, 60, 110];
					d[i] = col[0] * f; d[i + 1] = col[1] * f; d[i + 2] = col[2] * f; d[i + 3] = 255;
				}
				let r = 0, g = 0, b = 0;
				for (let y = oy; y < oy + ZONE; y++) for (let x = ox; x < ox + ZONE; x++) { const i = (x + y * 256) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; }
				const n = ZONE * ZONE;
				avg.set(zx + ',' + zy, `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})`);
			}
			cc.putImageData(img, 0, 0);
			// mini-image (1 pixel pour 8 x 8 kubes, 32 x 32 px, 4 Ko) : la vue lointaine montre les côtes et les forêts, pas une
			// couleur unie ; gardée même quand la grande image est libérée
			const T = 32, th = document.createElement('canvas'); th.width = th.height = T;
			const tc = th.getContext('2d'), ti = tc.createImageData(T, T), td = ti.data;
			for (let ty = 0; ty < T; ty++) for (let tx = 0; tx < T; tx++) {
				let r = 0, g = 0, b = 0, n = 0;
				for (let y = ty * 8; y < ty * 8 + 8; y++) for (let x = tx * 8; x < tx * 8 + 8; x++) {
					const i = (x + y * 256) * 4;
					if (d[i + 3]) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
				}
				if (n) { const j = (tx + ty * T) * 4; td[j] = r / n; td[j + 1] = g / n; td[j + 2] = b / n; td[j + 3] = 255; }
			}
			tc.putImageData(ti, 0, 0);
			e.thumb = th;
			e.canvas = c;
			store.slim?.(e.bx, e.by);
			return c;
		};
		// mémoire : au plus MAX_TILES images de grandes zones (256 Ko chacune) ; au-delà, les moins récemment vues et absentes de
		// l'écran sont libérées (les couleurs moyennes de la vue lointaine restent). Seulement en ligne : le jeu solo a son propre
		// ménage (ZoneStore, maxZones).
		const MAX_TILES = 96;
		let frame = 0;
		const trim = () => {
			if (!store.forget) return;
			const held = [...bigs.values()].filter(e => e.canvas);
			if (held.length <= MAX_TILES) return;
			held.sort((a, b) => a.used - b.used);
			for (const e of held.slice(0, held.length - MAX_TILES)) {
				if (e.used === frame) break;   // à l'écran : jamais
				e.canvas = null; store.forget(e.bx, e.by); asked.delete(e.bx + ',' + e.by);
			}
		};
		// case « Zones louées » : contours affichés ou non, choix gardé par le navigateur
		const showRent = document.getElementById('showrent');
		showRent.checked = localStorage.getItem('kube.mapRentals') !== '0';
		showRent.onchange = () => { localStorage.setItem('kube.mapRentals', showRent.checked ? '1' : '0'); schedule(); };
		// case « Noms » : étiquettes de la vue lointaine (vous, zones publiques, zones louées, distance), choix gardé par le navigateur
		const showNames = document.getElementById('mapnames');
		showNames.checked = localStorage.getItem('kube.mapNames') !== '0';
		showNames.onchange = () => { localStorage.setItem('kube.mapNames', showNames.checked ? '1' : '0'); schedule(); };
		let pattern = null;
		function draw() {
			frame++;
			const W = canvas.width, H = canvas.height;
			ctx.imageSmoothingEnabled = false;
			const zs = ZONE * scale;
			// zones inconnues : un seul motif répété sur tout le fond (au lieu d'une image par zone,
			// soit des dizaines de milliers d'appels quand on dézoome)
			const ox = (0 - cx) * scale + W / 2, oy = (0 - cy) * scale + H / 2;
			const far = scale < FAR - 1e-9;
			if (far) farBack(W, H, zs, ox, oy);
			else if (hidden.complete && hidden.naturalWidth) {
				if (!pattern) pattern = ctx.createPattern(hidden, 'repeat');
				const kx = zs / hidden.naturalWidth, ky = zs / hidden.naturalHeight;
				ctx.save();
				ctx.translate(Math.round(ox), Math.round(oy));
				ctx.scale(kx, ky);
				ctx.fillStyle = pattern;
				ctx.fillRect(-Math.round(ox) / kx, -Math.round(oy) / ky, W / kx, H / ky);
				ctx.restore();
			} else { ctx.fillStyle = '#4aa3cb'; ctx.fillRect(0, 0, W, H); }
			// zones connues : une image par grande zone (vue lointaine : une image toute prête, voir farZones)
			const bs = 256 * scale;
			if (far) farZones(W, H, zs);
			else for (const e of bigs.values()) {
				const sx = Math.round(e.bx * 256 * scale + ox), sy = Math.round(e.by * 256 * scale + oy);
				if (sx + bs < 0 || sy + bs < 0 || sx > W || sy > H) continue;
				const t = flying ? e.canvas : bigTile(e);   // en plein vol : rien n'est demandé pour les zones survolées
				if (t) { ctx.drawImage(t, sx, sy, bs, bs); continue; }
				ctx.fillStyle = '#4aa3cb';   // en cours de génération
				for (const [zx, zy] of e.zones) ctx.fillRect(Math.round(zx * ZONE * scale + ox), Math.round(zy * ZONE * scale + oy), zs, zs);
			}
			// quadrillage des zones connues (un seul tracé), seulement quand les zones sont assez grandes
			if (zs >= 8) {
				ctx.beginPath();
				for (const [zx, zy] of known) {
					const sx = Math.round(zx * ZONE * scale + ox), sy = Math.round(zy * ZONE * scale + oy);
					if (sx + zs < 0 || sy + zs < 0 || sx > W || sy > H) continue;
					ctx.rect(sx + 0.5, sy + 0.5, zs, zs);
				}
				ctx.strokeStyle = 'rgba(255,255,255,0.25)';
				ctx.stroke();
				// contour des zones louées : jaune, rose pour celles du joueur (un seul tracé par couleur)
				const X = zx => Math.round(zx * zs + ox) + 0.5, Y = zy => Math.round(zy * zs + oy) + 0.5;
				ctx.lineWidth = 2;
				// zones publiques : cadre vert (leur couleur sur la carte), sur le bord de la zone comme les contours des zones louées ;
				// tracé avant eux : un côté partagé avec une zone louée garde la couleur de la location
				ctx.beginPath();
				for (const z of START_ZONES) ctx.rect(X(z.zx), Y(z.zy), X(z.zx + 1) - X(z.zx), Y(z.zy + 1) - Y(z.zy));
				ctx.strokeStyle = 'rgba(141,245,141,0.95)';
				ctx.stroke();
				if (showRent.checked) for (const [edges, color] of [[rentedEdges, 'rgba(255,210,63,0.85)'], [sleepEdges, 'rgba(255,140,30,0.95)'], [myEdges, 'rgba(255,79,216,0.9)']]) {
					ctx.beginPath();
					for (const [x1, y1, x2, y2] of edges) { ctx.moveTo(X(x1), Y(y1)); ctx.lineTo(X(x2), Y(y2)); }
					ctx.strokeStyle = color;
					ctx.stroke();
				}
				ctx.lineWidth = 1;
			}
			// zone choisie avec les boutons sous la carte (zones louées, [0][0]) : un fin liseré blanc au bord
			if (focus && zs >= 8) {   // comme les contours des zones louées : rien quand la carte est très dézoomée
				const sx = Math.round(focus[0] * ZONE * scale + ox), sy = Math.round(focus[1] * ZONE * scale + oy);
				ctx.save();
				ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.75)';
				ctx.strokeRect(sx + 1.5, sy + 1.5, zs - 3, zs - 3);
				ctx.restore();
			}
			if (far) farMarks(W, H, zs, ox, oy);
			// repères (épingles) : visibles à toutes les échelles, la pointe exactement sur l'endroit ; PIN_K : leur taille
			for (const m of allMarks()) {
				const px = (m.x - cx) * scale + canvas.width / 2, py = (m.y - cy) * scale + canvas.height / 2;
				if (px < -30 || py < -50 || px > canvas.width + 30 || py > canvas.height + 10) continue;
				ctx.save(); ctx.translate(Math.round(px), Math.round(py)); ctx.scale(PIN_K, PIN_K);   // plus petits : la pointe reste sur l'endroit
				ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(0, 0, 6, 2.5, 0, 0, Math.PI * 2); ctx.fill();
				ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(-4, -10, -13, -16, -13, -27); ctx.arc(0, -27, 13, Math.PI, 0); ctx.bezierCurveTo(13, -16, 4, -10, 0, 0); ctx.closePath();
				ctx.fillStyle = m.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.fill(); ctx.stroke();
				ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -27, 9.5, 0, Math.PI * 2); ctx.fill();
				ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
				if (m.pin) { ctx.fillStyle = m.color; ctx.beginPath(); ctx.arc(0, -27, 4.5, 0, Math.PI * 2); ctx.fill(); }   // repère : un point de sa couleur
				else { ctx.font = '13px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif'; ctx.fillText(m.icon, 0, -26); }
				ctx.restore();
			}
			// joueur
			if (s.px !== null) {
				const px = (me.x - cx) * scale + canvas.width / 2, py = (me.y - cy) * scale + canvas.height / 2;
				ctx.save(); ctx.translate(px, py); ctx.rotate(s.angle || 0);
				ctx.fillStyle = '#ff3b30'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
				ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath();
				ctx.stroke(); ctx.fill(); ctx.restore();
			}
			trim();
		}
		// Vue lointaine : les zones connues (un point par zone, de sa couleur moyenne, assez gros pour être vu) sont dessinées
		// une fois dans une image trois fois plus grande que la carte, autour de la vue. Faire glisser la carte ne fait que la
		// recopier ; elle n'est refaite qu'en changeant de zoom, en sortant de ses bords, ou quand une grande zone arrive.
		// Zone de moins d'un pixel : rien n'est demandé au serveur (tout le monde connu serait chargé d'un coup, des centaines de
		// grandes zones pour un grand explorateur) ; couleur moyenne si la grande zone est déjà là, sinon un point bleu.
		let farLayer = null;
		function farZones(W, H, zs) {
			let L = farLayer;
			const dx = L ? (L.cx - cx) * scale : 0, dy = L ? (L.cy - cy) * scale : 0;
			if (!L || L.scale !== scale || Math.abs(dx) > W || Math.abs(dy) > H) {
				const c = (L && L.canvas) || document.createElement('canvas');
				c.width = 3 * W; c.height = 3 * H;   // remet aussi l'image à zéro
				const g = c.getContext('2d');
				const ox = -cx * scale + 1.5 * W, oy = -cy * scale + 1.5 * H, bs = 256 * scale, m = Math.max(zs, 2), off = (m - zs) / 2;
				for (const e of bigs.values()) {
					const sx = e.bx * 256 * scale + ox, sy = e.by * 256 * scale + oy;
					if (sx + bs < 0 || sy + bs < 0 || sx > 3 * W || sy > 3 * H) continue;
					// chargée seulement si elle est à l'écran (pas dans les bords de l'image, faits pour glisser sans attendre)
					const shown = sx + bs >= W && sy + bs >= H && sx <= 2 * W && sy <= 2 * H;
					const t = zs >= 1 && shown && !flying ? bigTile(e) : e.canvas;
					// zone d'au moins 2 px : la mini-image (les zones inconnues y sont transparentes) ; plus petite : un carré de couleur
					if (e.thumb && zs >= 2) { g.imageSmoothingEnabled = bs < 32; g.drawImage(e.thumb, sx, sy, bs, bs); continue; }
					for (const [zx, zy] of e.zones) {
						g.fillStyle = t ? avg.get(zx + ',' + zy) || KNOWN : KNOWN;
						g.fillRect(zx * zs + ox - off, zy * zs + oy - off, m, m);
					}
				}
				L = farLayer = { canvas: c, scale, cx, cy };
			}
			ctx.drawImage(L.canvas, Math.round((L.cx - cx) * scale - W), Math.round((L.cy - cy) * scale - H));
		}
		// vue lointaine : fond gris uni (la couleur moyenne de map_hidden.png : zones inconnues, comme au zoom normal, sans le motif
		// qui deviendrait illisible), quadrillage tous les 100 / 250 / 500 / 1000 zones avec ses coordonnées
		function farBack(W, H, zs, ox, oy) {
			ctx.fillStyle = '#adadad'; ctx.fillRect(0, 0, W, H);
			const step = [100, 250, 500, 1000].find(t => t * zs >= 70) || 1000;
			ctx.save();
			ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
			ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.font = '8pt Verdana, sans-serif'; ctx.textBaseline = 'top';
			ctx.beginPath();
			for (let z = Math.ceil(-ox / zs / step) * step; z * zs + ox <= W; z += step) { const x = Math.round(z * zs + ox) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.fillText(z, x + 3, 3); }
			for (let z = Math.ceil(-oy / zs / step) * step; z * zs + oy <= H; z += step) { const y = Math.round(z * zs + oy) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.fillText(z, 3, y + 3); }
			ctx.stroke();
			ctx.restore();
		}
		// vue lointaine : zones louées en points, zones publiques en losanges avec leur nom, distance jusqu'à la zone publique
		// la plus proche, échelle
		function farMarks(W, H, zs, ox, oy) {
			const at = (zx, zy) => [zx * zs + ox + zs / 2, zy * zs + oy + zs / 2];
			ctx.save();
			ctx.font = '8pt Verdana, sans-serif'; ctx.textBaseline = 'middle';
			let dist = null;   // cadre de l'étiquette de distance (les autres étiquettes l'évitent)
			// distance : seulement quand le joueur est loin des zones publiques (sinon tout se chevauche)
			if (s.px !== null && showNames.checked) {
				const near = START_ZONES.map(z => ({ z, d: Math.hypot(z.zx - mz.x, z.zy - mz.y) })).sort((a, b) => a.d - b.d)[0];
				if (near && near.d * zs > 80) {
					const [ax, ay] = at(near.z.zx, near.z.zy), bx = (me.x - cx) * scale + W / 2, by = (me.y - cy) * scale + H / 2;
					ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(44,55,80,0.6)'; ctx.lineWidth = 1;
					ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
					// plus d'étiquette « N zones (nom) » au milieu de la ligne (retirée à la demande, 2026-12-10)
				}
			}
			// zones louées : seulement les miennes et celles où j'ai des droits (pas celles des autres joueurs)
			if (showRent.checked) for (const r of [...mine, ...shared]) {
				const [x, y] = at(r.zx, r.zy);
				ctx.fillStyle = mine.includes(r) ? '#ff4fd8' : sleepOk(r) ? '#ff8c1e' : '#4fd88a';   // rose : les miennes ; orange : on peut y dormir
				ctx.strokeStyle = '#2c3750'; ctx.lineWidth = 1;
				ctx.beginPath(); ctx.arc(x, y, Math.max(3, zs / 2), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			}
			const pub = [];
			for (const z of START_ZONES) {
				const [x, y] = at(z.zx, z.zy);
				if (x < -300 || y < -10 || x > W + 10 || y > H + 10) continue;
				ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
				ctx.fillStyle = '#8df58d'; ctx.strokeStyle = '#2c3750'; ctx.lineWidth = 1.5;
				ctx.fillRect(-4, -4, 8, 8); ctx.strokeRect(-4, -4, 8, 8);
				ctx.restore();
				pub.push([z.name, x, y]);
			}
			// étiquettes, par ordre d'importance : vous, zones publiques, mes zones (puis celles où j'ai des droits). Chacune à droite
			// de son repère, sinon à gauche, sinon au-dessus ou en dessous ; si tout est pris, pas d'étiquette (le survol la donne)
			const taken = [];
			const free = (x, y, w, h) => x >= 0 && y >= 0 && x + w <= W && y + h <= H
				&& !taken.some(t => x < t[0] + t[2] && t[0] < x + w && y < t[1] + t[3] && t[1] < y + h);
			if (dist) taken.push(dist);
			const label = (txt, x, y, color, gap = 8) => {
				const w = ctx.measureText(txt).width + 8, h = 16;
				const spot = [[x + gap, y - h / 2], [x - gap - w, y - h / 2], [x - w / 2, y - gap - h], [x - w / 2, y + gap]].find(([a, b]) => free(a, b, w, h));
				if (!spot) return;
				taken.push([spot[0], spot[1], w, h]);
				ctx.fillStyle = 'rgba(68,82,111,0.85)'; ctx.fillRect(spot[0], spot[1], w, h);
				ctx.fillStyle = color; ctx.fillText(txt, spot[0] + 4, spot[1] + h / 2);
			};
			if (!showNames.checked) taken.push([0, 0, W, H]);   // sans les noms : plus de place pour aucune étiquette, repères seuls
			if (s.px !== null) label(`Vous [${mz.x}][${mz.y}]`, (me.x - cx) * scale + W / 2, (me.y - cy) * scale + H / 2, '#fff', 11);
			for (const [n, x, y] of pub) label(n, x, y, '#8df58d');
			// zones louées : les miennes, puis celles où j'ai des droits ; une étiquette par nom et locataire (un terrain de
			// plusieurs zones porte souvent le même)
			if (showRent.checked) {
				const seen = new Set();
				for (const [list, color] of [[mine, '#ff9be8'], [shared.filter(sleepOk), '#ffbd7a'], [shared.filter(r => !sleepOk(r)), '#c9f0d2']]) for (const r of list) {
					const txt = r.name || `[${r.zx}][${r.zy}]`;
					if (seen.has(txt + '|' + r.owner)) continue;
					seen.add(txt + '|' + r.owner);
					const [x, y] = at(r.zx, r.zy);
					label(txt, x, y, color, Math.max(6, zs / 2 + 3));
				}
			}
			// échelle, en haut à gauche (le survol est en bas à gauche)
			const bz = [10, 25, 50, 100, 250, 500, 1000].filter(t => t * zs <= 140).pop() || 10, bw = Math.round(bz * zs);
			ctx.fillStyle = 'rgba(68,82,111,0.85)'; ctx.fillRect(12, 22, bw + 20, 30);
			ctx.fillStyle = '#fff'; ctx.fillText(`${bz} zones`, 22, 32); ctx.fillRect(22, 42, bw, 3);
			ctx.restore();
		}
		// Déplacement animé vers un endroit (boutons sous la carte) : la vue glisse en douceur jusqu'à l'endroit, et le zoom
		// change en même temps si le bouton en demande un (sans dézoomer en chemin). Pendant le vol, rien n'est demandé au
		// serveur ; les zones de l'arrivée sont chargées à la fin. Un glisser ou la molette l'arrêtent. Case « Animation » sous
		// la carte (choix gardé par le navigateur) ; sans animation non plus si le système la réduit (accessibilité).
		let flying = null;
		const reduced = matchMedia('(prefers-reduced-motion: reduce)');
		const animBox = document.getElementById('mapanim');
		animBox.checked = localStorage.getItem('kube.mapAnim') !== '0' && !reduced.matches;
		animBox.onchange = () => localStorage.setItem('kube.mapAnim', animBox.checked ? '1' : '0');
		function flyTo(x, y, s1) {
			const x0 = cx, y0 = cy, s0 = scale;
			const land = () => { flying = null; cx = x; cy = y; scale = s1; farLayer = null; schedule(); };
			const d = Math.hypot(x - x0, y - y0) * Math.min(s0, s1), view = Math.hypot(canvas.width, canvas.height);
			if (!animBox.checked || (d < 1 && Math.abs(Math.log(s1 / s0)) < 0.01)) return land();
			const l0 = Math.log(s0), l1 = Math.log(s1);
			const ms = Math.min(1100, 400 + 150 * Math.log2(1 + d / view));
			const t0 = performance.now(), me_ = flying = { s1 };
			const step = now => {
				if (flying !== me_) return;   // arrêté (glisser, molette, autre bouton)
				const t = Math.min(1, (now - t0) / ms), e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;   // lent, rapide, lent
				scale = Math.exp(l0 + (l1 - l0) * e);
				cx = x0 + (x - x0) * e; cy = y0 + (y - y0) * e;
				if (t < 1) { draw(); requestAnimationFrame(step); } else land();
			};
			requestAnimationFrame(step);
		}
		const stopFly = () => { if (flying) { flying = null; farLayer = null; schedule(); } };
		hidden.onload = schedule;
		let drag = null;
		canvas.onpointerdown = e => { stopFly(); drag = { x: e.clientX, y: e.clientY, cx, cy }; canvas.classList.add('drag'); };
		// pose d'un repère : un clic sans glisser sur la carte, en mode « Poser un repère »
		canvas.addEventListener('pointerup', e => {
			if (!pinMode || !drag || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) return;
			const r = canvas.getBoundingClientRect();
			const x = cx + ((e.clientX - r.left) * canvas.width / r.width - canvas.width / 2) / scale, y = cy + ((e.clientY - r.top) * canvas.height / r.height - canvas.height / 2) / scale;
			setPinMode(false);
			savePins([...pins, { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, t: Date.now(), c: pinFreeColor(pins) }].slice(0, PIN_MAX));
		});
		for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => { drag = null; canvas.classList.remove('drag'); });
		const info = document.getElementById('mapinfo');
		window.addEventListener('pointermove', e => {
			const r = canvas.getBoundingClientRect();
			if (drag) { cx = drag.cx - (e.clientX - drag.x) / scale; cy = drag.cy - (e.clientY - drag.y) / scale; schedule(); }
			const wx = Math.floor(cx + (e.clientX - r.left - canvas.width / 2) / scale), wy = Math.floor(cy + (e.clientY - r.top - canvas.height / 2) / scale);
			const zx = Math.floor(wx / ZONE), zy = Math.floor(wy / ZONE);
			if (e.target !== canvas) return;
			let txt = `Zone [${zx}][${zy}]`, rent = null;
			const st = START_ZONES.find(z => z.zx === zx && z.zy === zy);
			if (st) txt += ' — ' + st.name + ' (Zone Publique)';
			else if (!visible.has(zx + ',' + zy) && rentShown(rentedAt.get(zx + ',' + zy))) {   // ma zone (ou une zone où j'ai des droits) pas encore connue
				rent = rentedAt.get(zx + ',' + zy);
				txt += ` — ${rent.name || 'Sans nom'} (louée par ${rent.owner || w.pseudo})`;
			} else if (visible.has(zx + ',' + zy)) {
				const big = store.getZone(wx >> 8, wy >> 8);
				const bio = big && big.biome ? big.biome[(wx & 255) + (wy & 255) * 256] : 0;
				rent = rentedAt.get(zx + ',' + zy);
				if (rent) txt += ` — ${rent.name || 'Sans nom'} (louée par ${rent.owner || w.pseudo})`;
				else if (big) txt += ' — ' + (bio ? KIND_LABELS[bio - 1] : 'Océan');   // pas encore chargée (ou libérée) : rien   // le biome seulement si la zone n'est pas louée
			} else txt += ' — zone inconnue';
			const near = allMarks().find(m => { const dx = (m.x - cx) * scale + canvas.width / 2 - (e.clientX - r.left), dy = (m.y - cy) * scale + canvas.height / 2 - 27 * PIN_K - (e.clientY - r.top); return dx * dx + dy * dy < 11 * 11; });
			if (near) txt = `${near.icon} ${near.what} — ${when(near.t)} — Zone [${Math.floor(near.x / ZONE)}][${Math.floor(near.y / ZONE)}]`;
			info.textContent = txt;
			info.classList.toggle('rented', !!rent);
			info.classList.toggle('mine', mine.includes(rent));
			info.classList.toggle('public', !!st);
		});
		document.getElementById('zplus').onclick = () => { stopFly(); scale = Math.min(4, scale * 2); draw(); };
		// molette : zoom / dézoom autour du point sous la souris
		canvas.addEventListener('wheel', e => {
			e.preventDefault();
			stopFly();
			const r = canvas.getBoundingClientRect(), mx = (e.clientX - r.left) * canvas.width / r.width - canvas.width / 2, my = (e.clientY - r.top) * canvas.height / r.height - canvas.height / 2;
			const wx = cx + mx / scale, wy = cy + my / scale;
			scale = Math.min(4, Math.max(MIN_SCALE, scale * (e.deltaY < 0 ? 1.25 : 0.8)));
			cx = wx - mx / scale; cy = wy - my / scale;
			draw();
		}, { passive: false });
		document.getElementById('zminus').onclick = () => { stopFly(); scale = Math.max(MIN_SCALE, scale / 2); draw(); };

		// Boutons sous la carte : ma position, le centre du monde [0][0], mes zones louées, les zones où j'ai des droits.
		// Un clic centre la carte sur la zone (assez zoomée pour la voir) et l'encadre. Une seule écoute pour toute la barre,
		// un seul redessin par clic, aucun appel au serveur (les zones louées sont déjà dans la sauvegarde).
		const w = loadWallet(), pseudo = (w.pseudo || '').toLowerCase();
		// vue d'ensemble en premier (tout à gauche)
		const places = [{ label: 'Vue d\u2019ensemble', title: 'Voir d\u2019un coup toutes les zones que vous connaissez', cls: 'all', all: true }];
		if (s.px !== null) places.push({ label: 'Ma position', x: me.x, y: me.y, zone: [mz.x, mz.y], cls: 'me' });
		places.push({ label: '[0][0]', title: 'Centre du monde', x: ZONE / 2, y: ZONE / 2, zone: [0, 0], cls: 'origin' });   // à droite de « Ma position »
		const ORDER = { death: 0, night: 1, dtc: 2 };
		for (const m of MARKS) places.push({ label: `${m.icon} ${m.label}`, title: `${m.what} — ${when(m.t)}`, x: m.x, y: m.y, zone: [Math.floor(m.x / ZONE), Math.floor(m.y / ZONE)], cls: 'mark ' + m.k, pin: true });
		// pas encore de repère : le bouton est là quand même, grisé, pour savoir que ça existe
		// positions passées : Boussole niveau 2 (le serveur ne les envoie pas avant, et leurs boutons sont cachés)
		const marksOk = !mzr || compassLvl(s.items) >= 2;
		if (mzr && marksOk && !marks.death) places.push({ label: '💧 Ma dernière mort', title: 'Aucune noyade ni brûlure enregistrée pour l\'instant', cls: 'mark death', off: true });
		if (mzr && marksOk && !night) places.push({ label: '🌙 Avant minuit', title: 'Votre dernière position avant minuit apparaîtra ici', cls: 'mark night', off: true });
		if (mzr && marksOk && !dtc) places.push({ label: '🌀 Avant le DTC', title: 'Votre dernière position avant un Dématérialisateur Tri-Chromé apparaîtra ici', cls: 'mark dtc', off: true });
		const mk = places.filter(q => q.cls && q.cls.startsWith('mark ')).sort((a, b) => ORDER[a.cls.slice(5)] - ORDER[b.cls.slice(5)]);
		places.splice(places.length - mk.length, mk.length, ...mk);
		// coordonnées lues dans la clé « x,y » : hors ligne, les locations ne les ont pas
		const rentals = Object.entries(s.rentals || {}).filter(([, r]) => r.until > Date.now())
			.map(([k, r]) => { const [zx, zy] = k.split(',').map(Number); return { ...r, zx, zy }; });
		const mine = rentals.filter(r => !r.ownerId || r.ownerId === w.id);
		const shared = rentals.filter(r => r.ownerId && r.ownerId !== w.id && (r.rights || []).some(g => (g.name || '').toLowerCase() === pseudo));
		// zones d'un autre joueur où j'ai le droit de dormir : en orange (contour, point, étiquette, bouton)
		const sleepOk = r => shared.includes(r) && (r.rights || []).some(g => (g.name || '').toLowerCase() === pseudo && g.sleep);
		// survol : nom et locataire, sauf les zones secrètes des autres (reçues quand on en est proche, pour le panneau du jeu)
		const rentedAt = new Map(rentals.filter(r => !r.secret || w.admin || mine.includes(r) || shared.includes(r)).map(r => [r.zx + ',' + r.zy, r]));
		// côtés à tracer, en zones : ceux qui ne touchent pas une autre zone du même locataire (un seul contour par terrain) ;
		// comme au survol, rien pour les zones inconnues du joueur
		const myId = w.id || 'moi';
		// zones louées montrées au zoom normal : les miennes et celles où j'ai des droits partout, les autres si je connais la zone
		const rentShown = r => r && (mine.includes(r) || shared.includes(r) || visible.has(r.zx + ',' + r.zy));
		// terrain : un locataire ; ses zones où je peux dormir forment un terrain à part (contour orange)
		const tenant = (zx, zy) => { const r = rentedAt.get(zx + ',' + zy); return rentShown(r) ? (sleepOk(r) ? 'dodo:' + r.ownerId : r.ownerId || myId) : null; };
		const isSleep = t => typeof t === 'string' && t.startsWith('dodo:');
		const rentedEdges = [], myEdges = [], sleepEdges = [];   // entre une zone du joueur et celle d'un voisin : le trait du joueur
		for (const { zx, zy } of rentedAt.values()) {
			const t = tenant(zx, zy);
			if (t === null) continue;
			const side = (nx, ny, ...line) => { const n = tenant(nx, ny); if (n !== t && n !== myId && !(isSleep(n) && t !== myId && !isSleep(t))) (t === myId ? myEdges : isSleep(t) ? sleepEdges : rentedEdges).push(line); };
			side(zx, zy - 1, zx, zy, zx + 1, zy);
			side(zx, zy + 1, zx, zy + 1, zx + 1, zy + 1);
			side(zx - 1, zy, zx, zy, zx, zy + 1);
			side(zx + 1, zy, zx + 1, zy, zx + 1, zy + 1);
		}
		for (const [list, cls] of [[mine, 'mine'], [shared, 'shared']])
			for (const r of list.sort((a, b) => a.zx - b.zx || a.zy - b.zy))
				places.push({ label: r.name || `Zone [${r.zx}][${r.zy}]`, title: `[${r.zx}][${r.zy}]` + (cls === 'shared' ? ` — louée par ${r.owner}` + (sleepOk(r) ? ' (vous pouvez y dormir)' : '') : ''),
					x: r.zx * ZONE + ZONE / 2, y: r.zy * ZONE + ZONE / 2, zone: [r.zx, r.zy], cls: cls === 'shared' && sleepOk(r) ? 'sleep' : cls });
		// boutons : les lieux fixes, puis les repères (après les épingles, avant les zones louées) ; refaits quand un repère change
		const pinAt = places.findIndex(q => q.cls === 'mine' || q.cls === 'shared' || q.cls === 'sleep');
		const fixed = places.splice(0);
		const bar = document.getElementById('mapzones');
		function renderBar() {
			const at = pinAt < 0 ? fixed.length : pinAt;
			places.splice(0, places.length, ...fixed.slice(0, at), ...pinPlaces(), ...gpsPlaces(), ...fixed.slice(at));
			bar.innerHTML = places.map((p, i) => `<button type="button" class="${p.cls}" data-i="${i}" title="${esc(p.title || p.label)}"${p.off ? ' disabled' : ''}>${p.color ? `<i class="pindot" style="background:${p.color}"></i>` : ''}${esc(p.label)}</button>`
				+ (p.rm !== undefined ? `<button type="button" class="pinmv${pinEdit === p.rm ? ' on' : ''}" data-mv="${p.rm}" title="Changer la couleur de ce repère">✎</button>`
					+ `<button type="button" class="pinrm" data-rm="${p.rm}" title="Retirer ce repère">×</button>`
					+ (pinEdit === p.rm ? `<span class="pincolors">${PIN_COLORS.map(([c, n], k) => `<button type="button" class="pinsw${pins[p.rm].c === k ? ' on' : ''}" data-sw="${k}" title="${n}" style="background:${c}"></button>`).join('')}</span>` : '') : '')).join('');
		}
		renderBar();
		bar.hidden = false;
		// encadré de la balise GPS : ajouter un ami par son pseudo, le retirer ; réciproque ou pas encore
		const gbox = document.getElementById('gpsbox');
		function renderGps(err = '') {
			if (!gps) return;
			const help = gps.on ? 'Vos amis qui vous ont ajouté aussi apparaissent sur la carte (👤) et, dans le jeu, par des flèches vertes sur votre mini-carte, seulement pendant qu\u2019ils jouent.'
				: 'Avec la Boussole Club\u2019Mer niveau 4 (boutique), vous verrez où sont vos amis. Ajoutez-les dès maintenant : ceux qui l\u2019ont et vous ont ajouté vous verront.';
			gbox.innerHTML = `<b>📡 Balise GPS</b> <span class="gpshelp">${help}</span>
				<form class="gpsadd"><input type="text" maxlength="40" placeholder="Pseudo de votre ami" required> <button type="submit"${gps.list.length >= gps.max ? ' disabled' : ''}>Ajouter</button></form>
				${err ? `<p class="gpserr">${esc(err)}</p>` : ''}
				<ul>${gps.list.map(f => `<li><span class="gpsname">${esc(f.pseudo)}</span> <span class="${f.mutual ? 'ok' : 'wait'}">${!f.mutual ? '⏳ ne vous a pas encore ajouté'
					: f.x !== undefined ? '✓ en jeu maintenant' : gps.on ? '✓ réciproque, pas en jeu' : '✓ réciproque'}</span> <button type="button" data-gpsrm="${f.id}" title="Retirer de vos amis">×</button></li>`).join('')
					|| '<li class="none">Aucun ami pour l\u2019instant.</li>'}</ul>`;
			gbox.hidden = false;
		}
		async function gpsDo(data) {
			try { gps = await api('gps', data); renderGps(); } catch (e) { renderGps(e.message); }
			renderBar(); schedule();
		}
		gbox.addEventListener('submit', e => { e.preventDefault(); const v = gbox.querySelector('input').value.trim(); if (v) gpsDo({ add: v }); });
		gbox.addEventListener('click', e => { const b = e.target.closest('[data-gpsrm]'); if (b) gpsDo({ rm: +b.dataset.gpsrm }); });
		renderGps();
		if (gps && gps.on) setInterval(() => { if (!document.hidden && !gbox.contains(document.activeElement)) gpsDo({}); }, 15000);
		bar.onclick = e => {
			const b = e.target.closest('button');
			if (!b) return;
			if (b.dataset.mv !== undefined) { const i = +b.dataset.mv; pinMode = false; canvas.classList.remove('pinmode'); pinEdit = pinEdit === i ? -1 : i; renderBar(); return; }
			if (b.dataset.sw !== undefined) { const k = +b.dataset.sw, i = pinEdit; pinEdit = -1; savePins(pins.map((p, j) => j === i ? { ...p, c: k } : p)); return; }
			if (b.dataset.rm !== undefined) { const l = pins.slice(); l.splice(+b.dataset.rm, 1); pinEdit = -1; savePins(l); return; }
			const p = places[b.dataset.i];
			if (!p || p.off) return;
			if (p.add) { setPinMode(!pinMode); return; }
			if (p.all) {   // vue d'ensemble : toutes les zones connues, la position et les zones louées dans le cadre
				const pts = [...known, ...mine.map(r => [r.zx, r.zy]), ...shared.map(r => [r.zx, r.zy])];
				if (s.px !== null) pts.push([mz.x, mz.y]);
				const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
				const x0 = Math.min(...xs), x1 = Math.max(...xs) + 1, y0 = Math.min(...ys), y1 = Math.max(...ys) + 1;
				focus = null;
				flyTo((x0 + x1) / 2 * ZONE, (y0 + y1) / 2 * ZONE,
					Math.min(1, Math.max(MIN_SCALE, Math.min(canvas.width / ((x1 - x0) * ZONE), canvas.height / ((y1 - y0) * ZONE)) * 0.85)));
				return;
			}
			focus = p.pin || p.cls === 'me' ? null : p.zone;   // épingle, flèche : déjà visibles
			flyTo(p.x, p.y, Math.max(scale, 1));
		};
		draw();
	}
}
