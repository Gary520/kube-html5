// Stockage des zones du monde (grandes zones de 256 x 256 x 32), génération en arrière-plan + modifications du joueur
import { XYSIZE, ZSIZE } from './worldgen.js';
import { net, api } from './net.js';
import { TILE, tileDist, forTilesWithin } from './vision.js';

const KEY = 'kube.edits.';
const UNLOAD_HYST = 16;      // kubes : une tuile s'oublie à sa distance de chargement + UNLOAD_HYST (une tuile de marge : pas de va-et-vient)
const TILE_BATCH = 192;      // tuiles demandées au plus par requête
const TILE_FLIGHTS = 2;      // requêtes de tuiles en route au plus
const REFUSED_WAIT = 1500;   // ms avant de redemander une tuile refusée (ou dès le polling suivant)
// numéro d'une tuile dans sa grande zone, depuis des coordonnées de kube
const tileIdx = (x, y) => ((x >> 4) & 15) | (y & 240);

export class ZoneStore {
	// live : monde partagé en direct (le jeu) — envoie ses kubes et reçoit ceux des autres joueurs
	// archive : le « Monde d'origine » (musée) — les grandes zones viennent de l'archive Eternaltwin au lieu du générateur
	// En ligne, le monde ne se génère plus dans le navigateur : sa clé est secrète. Le jeu le reçoit par tuiles de 16 x 16
	// (action « tiles », voir vision.js), seulement à portée de vue ; les autres pages (admin) par grandes zones (« chunk », admins).
	// Hors ligne (sans serveur), génération ici avec les graines publiques.
	// Chaque grande zone chargée garde tiles[256] (1 : tuile reçue) ; une case d'une tuile absente vaut -1, comme une zone absente.
	constructor(universe = 0, { maxZones = 9, workers = 2, live = false, archive = false } = {}) {
		this.universe = universe;
		this.archive = archive;
		this.server = net.logged && !archive;
		this.tiled = this.server && live;
		if (this.tiled) {
			this.rev = 0;                 // dernière modification connue (polling) ; 0 avant les premières tuiles
			this.loaded = new Set();      // "tx,ty" des tuiles reçues
			this.flight = new Map();      // "tx,ty" -> { tx, ty, edits: [modifications reçues en route], stale } : demandées
			this.refused = new Map();     // "tx,ty" -> heure du refus (trop loin pour le serveur)
			this.tq = [];                 // [tx, ty, distance] à demander, les plus proches d'abord
			this.flights = 0;
			this.vd = 96;                 // distance de vue (le serveur ne l'écoute que pour un admin)
			this.visR = 0;                // rayon de vision donné par le serveur (polling) : rien n'est demandé au-delà
			this._want = null;            // dernier calcul de ensureAround
		}
		this.outbox = [];            // kubes posés/pris à envoyer au serveur
		this.onRefused = null;
		this.pollExtra = null;        // données ajoutées au polling (position du joueur)
		this.onPlayers = null;        // autres joueurs proches, reçus à chaque polling
		if (live && net.logged) this._poller = setInterval(() => this._poll(), 2000);
		this.zones = new ZoneMap();  // "zx,zy" -> { zx, zy, blocks, biome, top, height }
		this.pending = new Map();    // "zx,zy" -> Promise
		this.maxZones = maxZones;
		this.onZoneLoaded = null;
		this.onBlockChanged = null;
		this.workers = [];
		this.queue = [];
		this.nextId = 1;
		this.callbacks = new Map();
		if (!this.server && !archive)
			for (let i = 0; i < workers; i++) {
				const w = new Worker(new URL('./genworker.js', import.meta.url), { type: 'module' });
				w.busy = false;
				w.onmessage = e => this._done(w, e.data);
				w.onerror = e => console.error('Erreur du générateur', e);
				this.workers.push(w);
			}
		this.dirty = new Set();
		this._saveTimer = null;
	}

	key(zx, zy) { return zx + ',' + zy; }

	request(zx, zy) {
		const k = this.key(zx, zy);
		const z = this.zones.get(k);
		if (z) return Promise.resolve(z);
		let p = this.pending.get(k);
		if (p) return p;
		p = new Promise(resolve => {
			const id = this.nextId++;
			this.callbacks.set(id, resolve);
			if (this.archive) { loadArchive(zx, zy).then(blocks => this._finish({ id, zx, zy, blocks, biome: new Uint8Array(XYSIZE * XYSIZE) })); return; }
			if (this.server) {
				loadChunk(zx, zy).then(async c => {
					if (!c) { this.pending.delete(k); this.callbacks.delete(id); resolve(null); return; }   // redemandée plus tard
					const r = await loadChanges(zx, zy);   // modifications des joueurs
					// sans elles, la zone n'est pas affichée : on verrait le terrain d'origine, sans les constructions
					if (!r) { this.pending.delete(k); this.callbacks.delete(id); resolve(null); return; }
					this._finish({ id, zx, zy, blocks: c.blocks, biome: c.biome }, r);
				});
				return;
			}
			this.queue.push({ id, zx, zy, universe: this.universe });
			this._pump();
		});
		this.pending.set(k, p);
		return p;
	}

	_pump() {
		for (const w of this.workers) {
			if (w.busy || !this.queue.length) continue;
			// priorité à la zone la plus proche du joueur
			if (this.focus) {
				const f = this.focus;
				this.queue.sort((a, b) => {
					const da = Math.hypot(a.zx * XYSIZE + 128 - f.x, a.zy * XYSIZE + 128 - f.y);
					const db = Math.hypot(b.zx * XYSIZE + 128 - f.x, b.zy * XYSIZE + 128 - f.y);
					return da - db;
				});
			}
			const job = this.queue.shift();
			w.busy = true;
			w.postMessage(job);
		}
	}

	async _done(w, data) {
		w.busy = false;
		this._pump();
		return this._finish(data);
	}

	// remote : { edits, rev } du serveur (en ligne) ; sinon les modifications enregistrées dans le navigateur (hors ligne)
	_finish(data, remote) {
		const { id, zx, zy, blocks, biome } = data;
		const k = this.key(zx, zy);
		const zone = this._newZone(zx, zy, blocks, biome);
		zone.tiles.fill(1);
		let saved;
		if (remote) {
			saved = remote.edits || [];
			zone.rev = remote.rev || 0;   // dernière modification du serveur connue, pour cette grande zone (voir _poll)
		} else saved = this.archive ? [] : loadEdits(this.universe, zx, zy);
		for (let i = 0; i < saved.length; i += 2) {
			blocks[saved[i]] = saved[i + 1];
			zone.edits.set(saved[i], saved[i + 1]);
		}
		for (let y = 0; y < XYSIZE; y++)
			for (let x = 0; x < XYSIZE; x++) this._updateTop(zone, x, y);
		this.zones.set(k, zone);
		this.pending.delete(k);
		const cb = this.callbacks.get(id);
		this.callbacks.delete(id);
		if (cb) cb(zone);
		if (this.onZoneLoaded) this.onZoneLoaded(zone);
	}

	_newZone(zx, zy, blocks = new Uint8Array(XYSIZE * XYSIZE * ZSIZE), biome = new Uint8Array(XYSIZE * XYSIZE)) {
		return {
			zx, zy, blocks, biome, top: new Uint8Array(XYSIZE * XYSIZE), height: new Uint8Array(XYSIZE * XYSIZE), edits: new Map(),
			tiles: new Uint8Array(256), trev: new Float64Array(256), nt: 0,   // tuiles reçues, leur rev, leur nombre
		};
	}

	_updateTop(zone, x, y) {
		const b = zone.blocks;
		let z = ZSIZE - 1;
		const base = x | (y << 8);
		while (z > 0 && b[base | (z << 16)] === 0) z--;
		zone.top[x + y * XYSIZE] = b[base | (z << 16)];
		zone.height[x + y * XYSIZE] = z;
	}

	getZone(zx, zy) { return this.zones.at(zx, zy); }

	isLoaded(x, y) { const zone = this.zones.at(x >> 8, y >> 8); return !!zone && zone.tiles[tileIdx(x, y)] === 1; }

	// tronçon de dessin (32 x 32 colonnes à partir de x0, y0) prêt à être construit : par tuiles, dès qu'une des 4 est là (les
	// autres sont au-delà de la vue) ; par grandes zones, quand lui et ses voisins le sont (faces du bord)
	chunkReady(x0, y0) {
		if (!this.tiled) return this.isLoaded(x0, y0) && this.isLoaded(x0 - 1, y0) && this.isLoaded(x0 + 32, y0) && this.isLoaded(x0, y0 - 1) && this.isLoaded(x0, y0 + 32);
		// (et aucune encore en route : pas de tronçon refait à chaque tuile d'un même envoi)
		const zone = this.zones.at(x0 >> 8, y0 >> 8);
		if (!zone) return false;
		const t = tileIdx(x0, y0), tl = zone.tiles;
		if ((tl[t] | tl[t + 1] | tl[t + 16] | tl[t + 17]) !== 1) return false;
		if (!this.flight.size) return true;
		const tx = x0 >> 4, ty = y0 >> 4, f = this.flight;
		return !f.has(tx + ',' + ty) && !f.has(tx + 1 + ',' + ty) && !f.has(tx + ',' + (ty + 1)) && !f.has(tx + 1 + ',' + (ty + 1));
	}

	// -1 si la zone (ou sa tuile) n'est pas chargée
	get(x, y, z) {
		if (z < 0 || z >= ZSIZE) return 0;
		const zone = this.zones.at(x >> 8, y >> 8);
		if (!zone || zone.tiles[tileIdx(x, y)] !== 1) return -1;
		return zone.blocks[(x & 255) | ((y & 255) << 8) | (z << 16)];
	}

	has(x, y, z) { return this.get(x, y, z) !== 0; }

	// kube changé par un joueur (pas celui du monde généré)
	edited(x, y, z) {
		const zone = this.zones.at(x >> 8, y >> 8);
		return !!zone && zone.tiles[tileIdx(x, y)] === 1 && zone.edits.has((x & 255) | ((y & 255) << 8) | (z << 16));
	}

	// opts.chest : kube sorti d'un Coffre (compté à part par le serveur)
	// opts.keep : rien ne change ici avant la réponse du serveur (Coffre en ligne : il tire le kube, appliqué par onLoot)
	set(x, y, z, id, opts = {}) {
		if (z < 0 || z >= ZSIZE) return false;
		const zone = this.zones.at(x >> 8, y >> 8);
		if (!zone || zone.tiles[tileIdx(x, y)] !== 1) return false;
		const lx = x & 255, ly = y & 255;
		const a = lx | (ly << 8) | (z << 16);
		const old = zone.blocks[a];
		if (!opts.keep) {
			zone.blocks[a] = id;
			zone.edits.set(a, id);
			this._updateTop(zone, lx, ly);
		}
		if (net.logged) {
			// monde partagé : envoi par petits lots
			// + position du joueur au moment de l'action : le serveur vérifie la portée depuis elle (et qu'elle est plausible)
			const p = this.posFn ? this.posFn() : null;
			this.outbox.push(p ? [x, y, z, id, old, opts.chest ? 1 : 0, +p[0].toFixed(2), +p[1].toFixed(2), +p[2].toFixed(2)] : [x, y, z, id, old, opts.chest ? 1 : 0]);
			if (!this._sendTimer) this._sendTimer = setTimeout(() => this._send(), 30);   // presque tout de suite : les autres le voient aussitôt
		} else {
			this.dirty.add(zone);
			this._scheduleSave();
		}
		if (this.onBlockChanged && !opts.keep) this.onBlockChanged(x, y, z);
		return true;
	}

	// modification venue du serveur : appliquée sans être renvoyée
	// reveal : vrai kube d'un filon que le serveur cachait (voir reveal_veins). Il ne vaut que pour une case jamais modifiée :
	// si le joueur l'a déjà prise ou changée (message arrivé après coup), on l'ignore, sinon il réapparaîtrait en « fantôme ».
	setRemote(x, y, z, id, reveal = false) {
		const zone = this.zones.at(x >> 8, y >> 8);
		if (!zone || z < 0 || z >= ZSIZE || zone.tiles[tileIdx(x, y)] !== 1) return;   // tuile absente : elle arrivera à jour
		const lx = x & 255, ly = y & 255, a = lx | (ly << 8) | (z << 16);
		if (reveal && zone.edits.has(a)) return;
		if (zone.blocks[a] === id) return;
		zone.blocks[a] = id;
		zone.edits.set(a, id);
		this._updateTop(zone, lx, ly);
		if (this.onBlockChanged) this.onBlockChanged(x, y, z);
	}

	// un seul envoi à la fois, dans l'ordre : un envoi lancé pendant qu'un autre est en route attend sa réponse (sinon le
	// serveur pouvait recevoir les kubes dans le désordre, et une transmutation avant le kube qui l'a déclenchée)
	_send() {
		const p = (this._sendP || Promise.resolve()).then(() => this._sendNow());
		this._sendP = p.catch(() => { });
		return p;
	}
	async _sendNow() {
		this._sendTimer = null;
		if (net.kicked) return;
		// transmutation en cours : les kubes posés / pris entre-temps partent après sa réponse
		if (this._hold) { if (!this._sendTimer) this._sendTimer = setTimeout(() => this._send(), 150); return; }
		const batch = this.outbox.splice(0, 200);
		if (!batch.length) return;
		this.inflight = batch;   // envoyé, pas encore confirmé (voir pendingEdits)
		try {
			// inf : option admin « Énergie illimitée » (le serveur ne l'écoute que pour un admin)
			const r = await api('set', { edits: batch, play: net.play, ...(this.infFn && this.infFn() ? { inf: 1 } : {}) });
			this.inflight = null;
			// refusé (zone louée par un autre joueur, plus d'énergie, hors de portée...) : le kube revient comme avant
			for (const f of r.refused || []) {
				const [x, y, z] = f;
				const e = batch.find(b => b[0] === x && b[1] === y && b[2] === z);
				if (e) this.setRemote(x, y, z, f[4] ?? e[4]);   // f[4] : ce qu'il y a vraiment là, si un joueur l'a changé sans qu'on le sache
			}
			if (r.refused && r.refused.length && this.onRefused) this.onRefused(r.refused.map(f => f[3]));
			if (r.energy !== undefined && this.onEnergy) this.onEnergy(r.energy);
			if (r.loot && r.loot.length && this.onLoot) this.onLoot(r.loot);   // contenu des Coffres tiré par le serveur
			if (r.inv && this.onInv) this.onInv(r.inv);
		} catch (e) {
			this.inflight = null;
			if (e.offline) this.outbox.unshift(...batch);   // réseau coupé : on réessaiera
			else {
				// erreur du serveur : rien n'a été enregistré, tout le lot revient comme avant (dans l'ordre inverse)
				for (let i = batch.length - 1; i >= 0; i--) this.setRemote(batch[i][0], batch[i][1], batch[i][2], batch[i][4]);
				if (this.onFailed) this.onFailed(batch, e);
			}
		}
		if (this.outbox.length && !this._sendTimer) this._sendTimer = setTimeout(() => this._send(), 1000);
	}

	// kubes posés / pris que le serveur n'a pas encore comptés (en attente ou en cours d'envoi)
	pendingEdits() { return [...(this.inflight || []), ...this.outbox]; }

	// mégakube en ligne : appliqué ici sans être envoyé, puis le serveur vérifie et fait la même transformation
	// (après les kubes en attente, dont le dernier posé, qui a déclenché le mégakube)
	// Refusée : les kubes touchés entre-temps dans le cube ne partent pas (le jeu remet le cube comme avant ; l'inventaire est
	// corrigé par le serveur au prochain envoi).
	async megakube(action, data, cells) {
		for (const [x, y, z, id] of cells) this.setRemote(x, y, z, id);
		clearTimeout(this._sendTimer); this._sendTimer = null;
		// tous les kubes en attente ET celui en route (le dernier posé, qui a déclenché le mégakube) arrivent avant
		for (let i = 0; i < 10 && (this.outbox.length || this.inflight); i++) await this._send();
		this._hold = true;
		try {
			return await api(action, { ...data, play: net.play });
		} catch (e) {
			const cube = new Set(cells.map(c => c[0] + ',' + c[1] + ',' + c[2]));
			this.outbox = this.outbox.filter(o => !cube.has(o[0] + ',' + o[1] + ',' + o[2]));
			throw e;
		} finally {
			this._hold = false;
			if (this.outbox.length && !this._sendTimer) this._sendTimer = setTimeout(() => this._send(), 30);
		}
	}

	// position du joueur, autres joueurs, kubes posés ou pris (ses propres kubes reviennent aussi : le dernier mot est toujours celui
	// du serveur). Par tuiles : voir _pollTiles. Par grandes zones : chacune a son propre repère (zone.rev), le serveur ne donne rien
	// pour une zone trop loin (r.far), elle garde son repère et tout arrive quand on y revient.
	async _poll() {
		if (this.tiled) return this._pollTiles();
		if (this._polling || !this.zones.size || net.kicked) return;
		this._polling = true;
		try {
			const sent = [...this.zones.values()], zones = sent.map(z => [z.zx, z.zy, z.rev || 0]);
			const r = await api('poll', { zones, play: net.play, ...(this.pollExtra ? this.pollExtra() : {}) });
			if (r.correct && this.onCorrect) this.onCorrect(r.correct);
			if (r.energy !== undefined && this.onEnergy) this.onEnergy(r.energy);
			if (r.players && this.onPlayers) this.onPlayers(r.players);
			if (r.nf && this.onNotif) this.onNotif(r.nf);
			if (r.gps && this.onGps) this.onGps(r.gps);
			// cases changées ici et pas encore confirmées : la réponse à l'envoi décidera
			const mine = new Set(this.pendingEdits().map(e => e[0] + ',' + e[1] + ',' + e[2]));
			for (const [id, bx, by, addr, block, reveal] of r.edits) {
				const zone = this.zones.get(this.key(bx, by)), x = bx * XYSIZE + (addr & 255), y = by * XYSIZE + ((addr >> 8) & 255), z = addr >> 16;
				if (!zone || id <= zone.rev || mine.has(x + ',' + y + ',' + z)) continue;
				this.setRemote(x, y, z, block, !!reveal);
			}
			const far = new Set((r.far || []).map(f => this.key(f[0], f[1])));
			for (const z of sent) if (r.rev > z.rev && !far.has(this.key(z.zx, z.zy))) z.rev = r.rev;
		} catch (e) { }
		this._polling = false;
	}

	// Par tuiles : les kubes posés / pris depuis this.rev dans la vision du joueur (r.vis = [x, y, rayon], voir vision.js).
	// Une tuile reçue avant r.rev et hors de la vision n'a pas eu ses changements : elle est oubliée (redemandée en revenant).
	// Une tuile en route garde les changements qui la concernent (appliqués à son arrivée, après les siens), ou est marquée
	// périmée si elle était hors de la vision (redemandée à son arrivée).
	async _pollTiles() {
		if (this._polling) { this._pollAgain = true; return; }
		if (net.kicked) return;
		this._polling = true;
		try {
			const r = await api('poll', { rev: this.rev, vd: this.vd, play: net.play, ...(this.pollExtra ? this.pollExtra() : {}) });
			if (r.correct && this.onCorrect) this.onCorrect(r.correct);
			if (r.energy !== undefined && this.onEnergy) this.onEnergy(r.energy);
			if (r.players && this.onPlayers) this.onPlayers(r.players);
			if (r.nf && this.onNotif) this.onNotif(r.nf);
			if (r.gps && this.onGps) this.onGps(r.gps);
			const mine = new Set(this.pendingEdits().map(e => e[0] + ',' + e[1] + ',' + e[2]));
			for (const [id, bx, by, addr, block, reveal] of r.edits) {
				const x = bx * XYSIZE + (addr & 255), y = by * XYSIZE + ((addr >> 8) & 255), z = addr >> 16;
				const zone = this.zones.get(this.key(bx, by)), t = tileIdx(x, y);
				if (zone && zone.tiles[t] === 1) {
					if (id > zone.trev[t] && !mine.has(x + ',' + y + ',' + z)) this.setRemote(x, y, z, block, !!reveal);
				} else this.flight.get((x >> 4) + ',' + (y >> 4))?.edits.push([id, x, y, z, block, reveal]);
			}
			if (r.vis) {
				const [cx, cy, R] = r.vis;
				this.visR = R;
				for (const k of [...this.loaded]) {
					const [tx, ty] = k.split(',').map(Number);
					const zone = this.zones.get(this.key(tx >> 4, ty >> 4));
					if (tileDist(tx, ty, cx, cy) > R && zone.trev[(tx & 15) | ((ty & 15) << 4)] < r.rev) this._unloadTile(tx, ty);
				}
				for (const f of this.flight.values()) if (tileDist(f.tx, f.ty, cx, cy) > R) f.stale = Math.max(f.stale, r.rev);
			}
			if (this.rev > 0) this.rev = Math.max(this.rev, r.rev);   // à 0, le serveur n'a rien donné : les tuiles fixeront le repère
			this.refused.clear();   // position à jour pour le serveur : les tuiles refusées peuvent être redemandées
			this._want = null;
		} catch (e) { }
		this._polling = false;
		if (this._pollAgain) { this._pollAgain = false; this._pollTiles(); }
	}
	// polling tout de suite (téléportation : le serveur doit connaître la nouvelle position pour envoyer ce qu'il y a autour)
	pollSoon() { if (this.tiled && net.logged) this._pollTiles(); }

	// ------------------------------------------------------------------ tuiles (en ligne, le jeu)
	// tuiles à moins de radius de (px, py) : demandées les plus proches d'abord ; celles au-delà de radius + UNLOAD_HYST, oubliées.
	// Renvoie les clés "tx,ty" voulues. Recalculé seulement si l'on a bougé d'un kube (appelé à chaque image).
	_ensureTiles(px, py, radius) {
		// téléportation en cours (whenReady) : seul le monde autour de l'arrivée compte. Sinon l'image suivante redemandait celui du
		// départ et oubliait celui de l'arrivée, et ainsi de suite (radar et terrain qui clignotent, milliers de tuiles demandées)
		const pin = this._pin;
		if (pin) { px = pin.x; py = pin.y; radius = pin.r; this.focus = { x: px, y: py }; }
		if (this.visR) radius = Math.min(radius, this.visR);
		const w = this._want;
		if (w && w.r === radius && Math.abs(w.x - px) < 1 && Math.abs(w.y - py) < 1 && performance.now() - w.t < 1000) return w.needed;
		const needed = new Set(), now = performance.now(), q = [];
		forTilesWithin(px, py, radius, (tx, ty, d) => {
			const k = tx + ',' + ty;
			needed.add(k);
			if (this.loaded.has(k) || this.flight.has(k)) return;
			const at = this.refused.get(k);
			if (at !== undefined && now - at < REFUSED_WAIT) return;
			q.push([tx, ty, d]);
		});
		q.sort((a, b) => a[2] - b[2]);
		this.tq = q;
		for (const k of [...this.loaded]) {
			const [tx, ty] = k.split(',').map(Number);
			if (tileDist(tx, ty, px, py) > radius + UNLOAD_HYST) this._unloadTile(tx, ty);
		}
		this._want = { x: px, y: py, r: radius, t: now, needed };
		this._pumpTiles();
		return needed;
	}
	_pumpTiles() {
		while (this.flights < TILE_FLIGHTS && this.tq.length && !net.kicked) {
			const batch = this.tq.splice(0, TILE_BATCH);
			for (const [tx, ty] of batch) this.flight.set(tx + ',' + ty, { tx, ty, edits: [], stale: 0 });
			this.flights++;
			this._fetchTiles(batch).finally(() => { this.flights--; this._want = null; this._pumpTiles(); });
		}
	}
	async _fetchTiles(batch) {
		const keys = batch.map(([tx, ty]) => tx + ',' + ty);
		let buf = null;
		try {
			const r = await fetch(TILES_URL, {
				method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Kube': '1' },
				body: JSON.stringify({ t: batch.flatMap(([tx, ty]) => [tx, ty]), p: this.focus ? [+this.focus.x.toFixed(2), +this.focus.y.toFixed(2)] : null, vd: this.vd }),
			});
			if (r.ok) buf = await r.arrayBuffer();
		} catch (e) { }
		if (!buf) {   // réseau coupé, serveur absent : redemandées un peu plus tard
			const now = performance.now();
			for (const k of keys) { this.flight.delete(k); this.refused.set(k, now); }
			return;
		}
		const dv = new DataView(buf), u8 = new Uint8Array(buf), rev = dv.getFloat64(0, true), n = dv.getUint16(8, true), got = [];
		let o = 10;
		for (let i = 0; i < n; i++) {
			const tx = dv.getInt32(o, true), ty = dv.getInt32(o + 4, true), ok = u8[o + 8];
			o += 9;
			if (!ok) { got.push({ tx, ty, ok: false }); continue; }
			const len = dv.getUint32(o, true);
			const data = u8.subarray(o + 4, o + 4 + len);
			o += 4 + len;
			const m = dv.getUint32(o, true);
			o += 4;
			const cells = new Uint16Array(buf.slice(o, o + 2 * m)), kubes = u8.subarray(o + 2 * m, o + 3 * m);
			o += 3 * m;
			got.push({ tx, ty, ok: true, raw: inflate(data), cells, kubes });
		}
		const now = performance.now();
		for (const g of got) {
			const k = g.tx + ',' + g.ty, f = this.flight.get(k);
			if (!g.ok) { this.flight.delete(k); this.refused.set(k, now); continue; }
			let raw;
			try { raw = await g.raw; } catch (e) { raw = null; }
			if (this.flight.get(k) !== f || !f) continue;   // oubliée entre-temps
			this.flight.delete(k);
			if (!raw || raw.length !== TILE * TILE * (1 + ZSIZE) || f.stale > rev) { this.refused.set(k, 0); continue; }   // à redemander
			this._installTile(g.tx, g.ty, raw, g.cells, g.kubes, rev, f.edits);
		}
		if (this.rev === 0) this.rev = rev;
		if (this.onTilesDone) this.onTilesDone();
	}
	// tuile reçue : terrain, kubes posés (au moment de rev), puis les changements arrivés pendant le trajet
	_installTile(tx, ty, raw, cells, kubes, rev, later) {
		const zx = tx >> 4, zy = ty >> 4, k = this.key(zx, zy);
		let zone = this.zones.get(k);
		if (!zone) { zone = this._newZone(zx, zy); this.zones.set(k, zone); }
		const lx0 = (tx & 15) << 4, ly0 = (ty & 15) << 4, b = zone.blocks, t = (tx & 15) | ((ty & 15) << 4);
		for (let y = 0; y < TILE; y++) zone.biome.set(raw.subarray(y * TILE, y * TILE + TILE), lx0 + ((ly0 + y) << 8));
		for (let z = 0; z < ZSIZE; z++)
			for (let y = 0; y < TILE; y++) {
				const s = 256 + ((y << 4) | (z << 8));
				b.set(raw.subarray(s, s + TILE), lx0 | ((ly0 + y) << 8) | (z << 16));
			}
		for (let i = 0; i < cells.length; i++) {
			const c = cells[i], a = (lx0 + (c & 15)) | ((ly0 + ((c >> 4) & 15)) << 8) | ((c >> 8) << 16);
			b[a] = kubes[i];
			zone.edits.set(a, kubes[i]);
		}
		zone.tiles[t] = 1;
		zone.trev[t] = rev;
		zone.nt++;
		this.loaded.add(tx + ',' + ty);
		const mine = later.length ? new Set(this.pendingEdits().map(e => e[0] + ',' + e[1] + ',' + e[2])) : null;
		for (const [id, x, y, z, block] of later) {
			if (id <= rev || mine.has(x + ',' + y + ',' + z)) continue;
			const a = (x & 255) | ((y & 255) << 8) | (z << 16);
			b[a] = block;
			zone.edits.set(a, block);
		}
		for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) this._updateTop(zone, lx0 + x, ly0 + y);
		if (this.onTileLoaded) this.onTileLoaded(tx * TILE, ty * TILE);
	}
	// tuile oubliée : ses cases redeviennent inconnues (et vides, le dessin lit les grandes zones directement)
	_unloadTile(tx, ty) {
		const k = this.key(tx >> 4, ty >> 4), zone = this.zones.get(k), t = (tx & 15) | ((ty & 15) << 4);
		this.loaded.delete(tx + ',' + ty);
		if (!zone || zone.tiles[t] !== 1) return;
		zone.tiles[t] = 0;
		zone.nt--;
		if (!zone.nt) { this.zones.delete(k); if (this.onZoneUnloaded) this.onZoneUnloaded(zone); }
		else {
			const lx0 = (tx & 15) << 4, ly0 = (ty & 15) << 4, b = zone.blocks;
			for (let z = 0; z < ZSIZE; z++) for (let y = 0; y < TILE; y++) { const a = lx0 | ((ly0 + y) << 8) | (z << 16); b.fill(0, a, a + TILE); }
			for (let y = 0; y < TILE; y++) {
				const a = lx0 + ((ly0 + y) << 8);
				zone.top.fill(0, a, a + TILE); zone.height.fill(0, a, a + TILE);
			}
			for (const a of zone.edits.keys()) if (tileIdx(a & 255, (a >> 8) & 255) === t) zone.edits.delete(a);
		}
		if (this.onTileUnloaded) this.onTileUnloaded(tx * TILE, ty * TILE);
	}

	// attend que le monde autour de (px, py) soit là (tuiles reçues ou refusées ; grandes zones générées), 15 s au plus
	async whenReady(px, py, radius) {
		const needed = this.ensureAround(px, py, radius);
		if (!this.tiled) { await Promise.all([...needed].map(k => { const [zx, zy] = k.split(',').map(Number); return this.request(zx, zy); })); return; }
		const t0 = performance.now(), pin = this._pin = { x: px, y: py, r: radius };
		this._want = null;
		try {
			for (let w = this.ensureAround(px, py, radius); performance.now() - t0 < 15000; w = this.ensureAround(px, py, radius)) {
				if ([...w].every(k => this.loaded.has(k) || (!this.flight.has(k) && this.refused.has(k)))) return;
				await sleep(40);
			}
		} finally { if (this._pin === pin) { this._pin = null; this._want = null; } }
	}

	// charge les zones autour d'un point ; décharge les plus lointaines
	ensureAround(px, py, radius) {
		this.focus = { x: px, y: py };
		if (this.tiled) return this._ensureTiles(px, py, radius);
		const z0x = Math.floor((px - radius) / XYSIZE), z1x = Math.floor((px + radius) / XYSIZE);
		const z0y = Math.floor((py - radius) / XYSIZE), z1y = Math.floor((py + radius) / XYSIZE);
		const needed = new Set();
		for (let zx = z0x; zx <= z1x; zx++)
			for (let zy = z0y; zy <= z1y; zy++) {
				needed.add(this.key(zx, zy));
				this.request(zx, zy);
			}
		if (this.zones.size > this.maxZones) {
			const list = [...this.zones.values()].filter(z => !needed.has(this.key(z.zx, z.zy)));
			list.sort((a, b) => Math.hypot(b.zx * XYSIZE + 128 - px, b.zy * XYSIZE + 128 - py) - Math.hypot(a.zx * XYSIZE + 128 - px, a.zy * XYSIZE + 128 - py));
			while (this.zones.size > this.maxZones && list.length) {
				const z = list.shift();
				this.flush(z);
				this.zones.delete(this.key(z.zx, z.zy));
				if (this.onZoneUnloaded) this.onZoneUnloaded(z);
			}
		}
		return needed;
	}

	_scheduleSave() {
		if (this._saveTimer) return;
		this._saveTimer = setTimeout(() => { this._saveTimer = null; this.flushAll(); }, 1500);
	}

	flush(zone) {
		if (!this.dirty.has(zone)) return;
		this.dirty.delete(zone);
		saveEdits(this.universe, zone);
	}

	flushAll() {
		for (const z of [...this.dirty]) this.flush(z);
		if (this.outbox.length) this._send();
	}
}

function loadEdits(universe, zx, zy) {
	try {
		const s = localStorage.getItem(KEY + universe + '.' + zx + ',' + zy);
		return s ? JSON.parse(s) : [];
	} catch (e) { return []; }
}

function saveEdits(universe, zone) {
	const arr = [];
	for (const [a, id] of zone.edits) arr.push(a, id);
	try {
		localStorage.setItem(KEY + universe + '.' + zone.zx + ',' + zone.zy, JSON.stringify(arr));
	} catch (e) {
		console.warn('Sauvegarde impossible', e);
	}
}

// kube vu du dessus pour les cartes : on regarde à travers les kubes invisibles (îles mirages)
export function mapTop(zone, a, invisible) {
	let id = zone.top[a], h = zone.height[a];
	if (id !== invisible) return [id, h];
	for (let z = h - 1; z >= 0; z--) {
		const b = zone.blocks[a | (z << 16)];
		if (b && b !== invisible) return [b, z];
	}
	return [0, 0];
}

// ------------------------------------------------------------------ monde en ligne (envoyé par le serveur)
// Une grande zone : deflate brut de [biome 65 536 octets][kubes 2 Mo]. Refusée (403) si elle est trop loin de la position du
// joueur connue du serveur (juste après une téléportation par exemple) : on redemande toutes les 2 s pendant une minute.
const CHUNK_URL = new URL('api/chunk', document.baseURI).href;   // à côté des pages
const TILES_URL = new URL('api/tiles', document.baseURI).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// une tuile compressée (deflate brut) -> Uint8Array
const inflate = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
// modifications des joueurs dans une grande zone : redemandées tant qu'elles n'arrivent pas (réseau coupé, zone refusée un instant)
async function loadChanges(zx, zy) {
	for (let n = 0; n < 30 && !net.kicked; n++) {
		try { return await api('zone', { bx: zx, by: zy }); } catch (e) { }
		await sleep(Math.min(2000, 250 * (n + 1)));
	}
	return null;
}
async function loadChunk(zx, zy) {
	for (let n = 0; n < 30; n++) {
		let r = null;
		try {
			r = await fetch(CHUNK_URL, {
				method: 'POST', credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json', 'X-Kube': '1' }, body: JSON.stringify({ bx: zx, by: zy }),
			});
			if (r.ok) {
				const raw = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
				return { biome: raw.slice(0, XYSIZE * XYSIZE), blocks: new Uint8Array(raw.buffer, XYSIZE * XYSIZE) };
			}
			if (r.status === 401) return null;   // déconnecté
		} catch (e) { }
		await sleep(2000);
	}
	return null;
}

// grandes zones chargées, par « zx,zy ». at(zx, zy) retient la dernière trouvée : la construction d'un tronçon lit des
// dizaines de milliers de kubes, presque tous dans la même grande zone (sans ça, une clé texte fabriquée à chaque kube)
class ZoneMap extends Map {
	at(zx, zy) {
		if (zx === this._zx && zy === this._zy && this._z) return this._z;
		const z = super.get(zx + ',' + zy);
		if (z) { this._zx = zx; this._zy = zy; this._z = z; }
		return z;
	}
	set(k, v) { this._z = null; return super.set(k, v); }
	delete(k) { this._z = null; return super.delete(k); }
	clear() { this._z = null; super.clear(); }
}

// ------------------------------------------------------------------ Monde d'origine (archive Eternaltwin du monde français, 2020-2022)
// Une grande zone = un fichier archive/w/<zx div 16>/<zx>_<zy>.bin : en-tête 0x11, puis RLE compressé en deflate brut
// (format de l'outil eternaltwin/kube/tools). Les kubes sont rangés x + y*256 + z*65536, comme ici, avec les mêmes numéros.
// Une grande zone absente de l'archive (jamais visitée par l'archiviste) devient de la mer (le serveur répond 204, sans contenu).
const ARCHIVE_URL = new URL('archive/w/', document.baseURI).href;
const CHUNK = XYSIZE * XYSIZE * ZSIZE;
async function loadArchive(zx, zy) {
	const blocks = new Uint8Array(CHUNK);
	try {
		const r = await fetch(`${ARCHIVE_URL}${Math.floor(zx / 16)}/${zx}_${zy}.bin`);
		if (r.ok) {
			const raw = new Uint8Array(await r.arrayBuffer());
			if (raw[0] === 0x11) {
				const rle = new Uint8Array(await new Response(new Blob([raw.subarray(1)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
				rleDecode(rle, blocks);
				for (let i = 0; i < CHUNK; i++) if (blocks[i] > 77) blocks[i] = 0;   // 78 = « Inconnu »
				return blocks;
			}
		}
	} catch (e) { console.warn('Monde d\'origine : grande zone illisible', zx, zy, e); }
	blocks.fill(2, 0, XYSIZE * XYSIZE);   // mer (eau à la hauteur 0)
	return blocks;
}
// RLE de l'outil Eternaltwin : un octet d'en-tête (bit 7 = répétition ; longueur sur 6, 13 ou 21 bits ; 0 = 2^21)
function rleDecode(src, out) {
	let i = 0, o = 0;
	while (i < src.length && o < out.length) {
		const f = src[i];
		let len;
		if ((f & 0x60) === 0x60) { len = ((f << 16) | (src[i + 1] << 8) | src[i + 2]) & 0x1FFFFF; i += 3; }
		else if ((f & 0x40) === 0x40) { len = ((f << 8) | src[i + 1]) & 0x1FFF; i += 2; }
		else { len = f & 0x3F; i += 1; }
		if (len === 0) len = 0x200000;
		if (f & 0x80) { out.fill(src[i], o, o + len); i++; }
		else { out.set(src.subarray(i, i + len), o); i += len; }
		o += len;
	}
}
