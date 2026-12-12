// Boucle de jeu — portage de Kube.hx (Motion Twin, CC BY-NC-SA 4.0)
// Les règles absentes du code client (serveur non publié) suivent Twinpedia : twin.tithom.fr/muxxu/kube
import { B, SOILS, buildBlockTable, K_INVISIBLE } from './blocks.js';
import { ZSIZE, Perlin, KIND_LABELS } from './worldgen.js';
import { ZoneStore } from './zones.js';
import { VIS_PAD, GLASS_BONUS } from './vision.js';
import { addPhoto, migrateOldPhotos } from './photos.js';
import { Renderer, GLASSES } from './renderer.js';
import { UI } from './ui.js';
import { net, api } from './net.js';
import { Realtime } from './realtime.js';
import { Chat } from './chat.js';
import { notifApply, notifInGame } from './notifs.js';
import { TouchControls } from './touch.js';
import { avatarLook } from './look.js';
import { onServerSync, applySync, rentalsMap, pushState, SHOP, gpsOk } from './save.js';
import { canRentZone, loadState, saveState, defaultState, today, newDay, loadWallet, saveWallet, loadForums, saveForums, REWARDS, POWER, ZONE, BAG_SIZES, PHOTO_SIZES, START_ZONES, isPublicZone } from './save.js';

const DEF_AZ = -0.15;
// Contrôles modernes, bouton gardé enfoncé : délai avant de prendre / poser en continu (un clic normal n'y arrive jamais), puis
// une action toutes les HOLD_EVERY ms. Jamais en continu : coffre, dolmen, forum (on ne les ouvre pas sans le vouloir).
const HOLD_DELAY = 450, HOLD_EVERY = 220;
const SWIM_MAX_DIST = 32;
const SWIM_SUIT_MULT = 2;       // « nager deux fois plus loin »
const AFK_MS = 5 * 60 * 1000;   // sans toucher à rien pendant 5 min : AFK, le temps de jeu ne compte plus
const FPS = 40;                 // les constantes d'origine sont exprimées par image, à 40 images/s
const WALK_SPEED = 0.15 * FPS, SWIM_SPEED = WALK_SPEED * 0.3;   // marche et nage sans équipement, en kubes par seconde

const TEXTS = {
	// textes d'origine (client2/client.xml de l'archive Motion Twin)
	cannot_act: 'Vous ne pouvez plus effectuer d\'action pour aujourd\'hui car vous n\'avez plus d\'énergie...',
	inv_full: 'Vous avez atteint le maximum de kubes de ce type que vous pouvez transporter.',
	inv_empty: 'Vous n\'avez plus d\'exemplaire de ce kube dans votre inventaire.',
	cant_put_on_water: 'Vous ne pouvez pas poser de kube directement sur l\'eau.',
	fixed_block: 'Vous ne pouvez pas construire sur un kube béton.',
	take_fixed_block: 'Les kubes béton ne peuvent être pris que dans une zone louée.',
	take_dolmen: 'Les dolmens sont inamovibles et éternels.',
	cant_teleport: 'Aucun téléporteur libre n\'est aligné avec celui-ci.',
	drown: 'Vous vous retrouvez à nouveau sur terre, vous vous êtes noyé, ou ce n\'était qu\'un rêve ??',
	lava: 'Vous vous retrouvez à nouveau sur terre... La lave, ça brûle ! Ou ce n\'était qu\'un mauvais rêve ??',
	loading: 'Chargement du Monde...',
	dolmen_new: 'Vous touchez le Dolmen : les zones des alentours apparaissent sur votre carte !',
	dolmen_old: 'Toucher ce Dolmen ne vous sera pas utile : vous avez déjà découvert les zones des alentours !',
	cant_edit_zone: 'Cette zone est louée par un autre joueur : vous ne pouvez pas la modifier.',
	beton_place: 'Un kube béton ne peut être posé que collé à un autre kube béton.',
	beton_public: 'On ne peut pas poser de kube béton dans une zone publique.',
	exile: (zx, zy, until) => `Mégakube de Téléport ! Vous vous êtes exilé : la zone [${zx}][${zy}] est louée à votre nom pendant 100 jours,`
		+ ` jusqu'au ${new Date(until).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}.`,
};
// exil (mégakube de 27 Téléports) : au plus à 500 zones, sur chaque coordonnée, d'une zone louée ou publique (EXILE_REACH, server/game/constants.mjs)
const EXILE_REACH = 500;
const DOLMEN_DEL_ENERGY = 10;   // énergie pour supprimer un Dolmen en doublon (même valeur que dans server/controllers/game.mjs)
const HOLD_SKIP = new Set([B.BChest, B.BDolmen, B.BMessage]);   // jamais pris / ouverts en continu (voir HOLD_DELAY)

// textes du tutoriel (les trois premiers sont ceux du jeu, relevés sur une vidéo de 2011)
export const TUTO = [
	'Bienvenue sur <b>Kube</b> ! Pour vous déplacer dans le jeu, utilisez les flèches directionnelles de votre clavier. Essayez d\'avancer avec la flèche vers le <b>HAUT</b> et de reculer avec la flèche vers le <b>BAS</b>.',
	'Très bien ! Les flèches <b>GAUCHE</b> et <b>DROITE</b> vous permettent de tourner sur vous-même. Faites un tour complet pour admirer le paysage.',
	'Une touche très importante est la touche <b>Espace</b>. Elle vous permettra d\'effectuer des <b>sauts</b> et d\'accéder à différents endroits. Sautez plusieurs fois pour tester.',
	'Passons maintenant à la <b>souris</b>. Le monde est composé de <b>kubes</b> que vous pouvez ramasser en cliquant dessus à condition qu\'ils soient proches. Ramassez <b>trois kubes</b> grâce à la souris en vous rapprochant si nécessaire.',
	'Les kubes ramassés sont dans votre <b>inventaire</b>, à gauche. Choisissez-en un, puis cliquez dans le décor pour le <b>poser</b>. Posez <b>trois kubes</b>.',
	'Maintenez le <b>bouton de la souris appuyé</b> et déplacez-la pour regarder autour de vous. Les flèches gauche et droite vous permettent alors de vous déplacer latéralement.',
	'Bravo ! Vous savez tout. Explorez le monde de <b>Kube</b>, ouvrez les <b>Coffres</b>, collectionnez les kubes rares et devenez un grand architecte !',
];

// Coffre : « s'ouvre pour laisser place à un kube Sombre, Or, Ressort, Forum, Rubix ou Caisse »
const CHEST_LOOT = [
	[B.BGold, 30], [B.BCrate, 20], [B.BMulticol, 15], [B.BJump, 15], [B.BDolpart, 15], [B.BMessage, 5],
];

// mégakubes : 27 kubes identiques en 3x3x3 (Twinpedia, « Les mégakubes »)
const MEGAKUBES = new Map([
	[B.BDolpart, [B.BDolmen, 3]],
	[B.BAmethyste, [B.BFog, 3]],
	[B.BGold, [B.BLight, 3]],
	[B.BEmeraude, [B.BShade, 3]],
	[B.BRubis, [B.BShade, 3]],
	[B.BSaphir, [B.BShade, 3]],
	[B.BShade, [B.BTeleport, 2]],
	[B.BLight, [B.BTeleport, 2]],
	[B.BTeleport, null],
	[B.BCrate, [B.BMTwin, 1]],
	[B.BMulticol, [B.BMTwin, 1]],
]);

const TAU = Math.PI * 2;
// Monde d'origine (musée) : une partie à part, énergie illimitée, départ sur la zone [10][4]
// (la Forêt d'Automne d'origine) ou là où l'on s'était arrêté
const MUSEUM_KEY = 'kube.museum2';   // « 2 » : tout le monde repart une fois de l'entrée ci-dessous
function museumState() {
	const s = defaultState();
	s.tuto = 9; s.infinite = true; s.day = today();
	// la Montre Kwatch du joueur marche aussi au musée, avec la même heure choisie (touche L) que dans sa partie
	let real = null;
	try { real = loadState(); } catch (e) { }
	// équipement du joueur qui change la façon de se déplacer : le même qu'au monde de base (Baskets, Maillot de bain, Palmes,
	// Protection Kraft contre la lave) ; rien de ce qui pose, prend ou rapporte (sac, appareil photo, bétonneuse, gants)
	const ri = (real && real.items) || {};
	s.items = { bag: 0, camera: 0, compass: true, kwatch: !!ri.kwatch, baskets: ri.baskets || 0, swimsuit: !!ri.swimsuit, fins: ri.fins || 0, lava: !!ri.lava };
	s.glasses = glassesPref(real);
	let pos = null;
	try { pos = JSON.parse(localStorage.getItem(MUSEUM_KEY)); } catch (e) { }
	if (pos && pos.px != null) Object.assign(s, pos);
	// entrée du musée : juste à l'extérieur de « L'Origine des Axes » [0][0], côté est (zone [1][0], libre), le regard tourné vers elle
	else { s.px = 44.5; s.py = 16.5; s.pz = 31; s.angle = Math.PI; }
	return s;
}
// heure de la Montre Kwatch (touche L) : un choix d'affichage du joueur, gardé dans ce navigateur, le même au musée et dans sa partie
function glassesPref(s) { const v = localStorage.getItem('kube.glasses'); return v !== null ? +v || 0 : +(s && s.glasses) || 0; }
// apparence des autres joueurs (choisie d'après leur numéro) : couleurs naturelles, comme des vêtements
// couleurs, tenue et équipements des autres joueurs : js/look.js (Garde-robe)

export class Game {
	// opts.museum : visite du Monde d'origine (archive) — rien ne se pose ni ne se prend, la vraie partie n'est pas touchée
	// opts.touch : téléphone ou tablette (ce que renvoie touchLayout, js/touch.js)
	constructor(root, atlasImg, atlasMeta, opts = {}) {
		this.root = root;
		this.museum = !!opts.museum;
		this.touchMode = !!opts.touch;
		// vol, vitesse, énergie et oxygène illimités : administrateurs (d'après le serveur), musée, jeu hors ligne. Pour les autres, frame()
		// les remet à zéro : afficher les cases cachées de la page ne sert à rien
		this.freeMode = this.museum || !net.online || !!(net.me && net.me.admin);
		this.canvas = root.querySelector('#view');
		this.atlasImg = atlasImg;
		this.blocks = buildBlockTable(atlasMeta);
		this.POWER = POWER;
		this.state = this.museum ? museumState() : loadState();
		this.setBlockPower();
		newDay(this.state);
		for (const id of Object.keys(this.state.inv))
			if (!this.blocks[id] || !(this.state.inv[id] >= 0)) delete this.state.inv[id];
		this.keepFound(this.state.inv);
		// les anciens messages des kubes Forum deviennent les premiers messages du forum de leur zone
		const msgs = this.state.messages || {};
		if (!net.logged && Object.keys(msgs).length) {
			const forums = loadForums();
			for (const [k, text] of Object.entries(msgs)) {
				const [x, y] = k.split(',').map(Number);
				const zk = Math.floor(x / ZONE) + ',' + Math.floor(y / ZONE);
				(forums[zk] = forums[zk] || []).push({ author: loadWallet().pseudo, date: Date.now(), text });
			}
			saveForums(forums);
			this.state.messages = {};
		}
		// génération du monde en parallèle sur plusieurs cœurs
		if (!net.logged) migrateOldPhotos(this.state, loadWallet().pseudo).then(done => { if (done) this.persist(this.state); });
		this.store = new ZoneStore(this.state.universe, { live: !this.museum, archive: this.museum, maxZones: 25, workers: Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)) });
		this.renderer = new Renderer(this.canvas, atlasImg, this.blocks);
		this.renderer.anyShape = this.touchMode;
		if (!this.museum) this.state.glasses = glassesPref(this.state);
		this.renderer.fx = this.hasWatch() ? (+this.state.glasses || 0) % GLASSES.length : 0;
		this.renderer.setWorld(this.store);
		this.store.onZoneLoaded = z => { this.renderer.markZoneDirty(z.zx, z.zy); if (this.ui) this.ui.miniTimer = 0; };
		// en ligne, le monde arrive par tuiles de 16 x 16 (zones.js) : on refait les tronçons autour (côte, lumière : 10 kubes)
		this.store.onTileLoaded = this.store.onTileUnloaded = (x, y) => { this.renderer.markArea(x - 10, y - 10, x + 26, y + 26); if (this.ui) this.ui.miniTimer = 0; };
		this.store.onBlockChanged = (x, y, z) => this.renderer.markDirty(x, y, z);
		// monde partagé : les autres joueurs proches (position envoyée et reçue à chaque polling)
		this.others = new Map();
		this.looks = new Map();   // apparence des autres joueurs (action « looks ») : id => { a: tableau de look_out, t: demandée à }
		this.showPlayers = true;   // options « Joueurs » et « Pseudos » (jouer.html)
		this.showNames = true;
		this.vanish = false;       // admin invisible : caché aux autres mais il les voit (option « Invisible », vérifiée par le serveur)
		// balise GPS : [{ pseudo, x, y }] des amis réciproques (centre de leur kube), flèches vertes sur la mini-carte (ui.js)
		this.gpsFriends = [];
		this.store.onGps = l => { this.gpsFriends = l.map(([, pseudo, x, y]) => ({ pseudo, x: x + 0.5, y: y + 0.5 })); };
		this.store.pollExtra = () => {
			if (!this.ready) return {};
			const extra = { pos: [this.px, this.py, this.pz, ((this.angle % TAU) + TAU) % TAU], hide: this.showPlayers && !this.vanish ? 0 : 1 };
			// notifications : toutes les 10 envois (~20 s), pas pour un visiteur
			if (net.me && !net.me.guest && (this._nfPoll = ((this._nfPoll || 0) + 1) % 10) === 1) extra.nf = 1;
			// balise GPS (Boussole niveau 4) : positions des amis réciproques, toutes les 5 envois (~10 s), pour la mini-carte
			if (gpsOk(this.state.items) && (this._gpsPoll = ((this._gpsPoll || 0) + 1) % 5) === 1) extra.gps = 1;
			// rendu (statistiques de l'admin) : 8 | lunettes de la montre Kwatch (0 rendu d'origine, 1 plein jour, 2 crépuscule,
			// 3 nuit) | 4 si Mode HD ; envoyé seulement s'il change, et une fois par minute
			const g = 8 | ((this.renderer.fx || 0) & 3) | (this.renderer.hd ? 4 : 0);
			if (g !== this._gfxSent || (this._gfxN = (this._gfxN || 0) + 1) >= 30) { extra.g = g; this._gfxSent = g; this._gfxN = 0; }
			if (this.idle()) extra.idle = 1;   // AFK : le serveur ne compte plus le temps de jeu
			if (this.tpDest) { extra.tp = this.tpDest; extra.tpn = this.tpCount || 1; this.tpDest = null; this.tpCount = 0; }   // téléport(s) pris depuis le dernier envoi
			return extra;
		};
		this.store.onPlayers = list => this.updateOthers(list);
		this.store.onNotif = nf => notifApply(nf);
		this.nameLayer = document.createElement('div');
		this.nameLayer.className = 'names';
		this.canvas.after(this.nameLayer);
		// temps réel : positions fluides, kubes des autres instantanés, chat (touche T)
		this.chat = net.logged ? new Chat(this, { museum: this.museum }) : null;   // au musée : son propre salon
		this.rt = net.logged && net.rt ? new Realtime(net.rt, {
			players: (list, gone) => this.rtPlayers(list, gone),
			edits: list => { for (const [x, y, z, b, reveal] of list) this.store.setRemote(x, y, z, b, !!reveal); },
			chat: m => { if (this.chat) this.chat.receive(m); },
			chatdel: id => { if (this.chat) this.chat.remove(id); },
			kick: why => { net.kicked = true; this.kick(why); },
			fix: p => { if (p.every(Number.isFinite) && this.store.onCorrect) this.store.onCorrect(p); },
			act: id => { const o = this.others.get(id); if (o) o.hitAt = performance.now(); },
		}, { renew: this.museum ? 'rt_museum' : 'rt_token' }) : null;
		this.ui = new UI(this, root);
		if (net.logged && !this.museum) notifInGame(this.ui);   // rappel des notifications pendant la partie

		this.px = 0; this.py = 0; this.pz = 0;
		this.angle = this.state.angle || 0;
		this.angleZ = DEF_AZ;
		this.viewZ = 1.5;
		this.gravity = 0;
		this.swimming = false;
		this.swimDistance = 0;
		this.pushPower = 0;
		this.walking = false;
		this.flying = false;
		this.flyVZ = 0;
		this.runBoost = 0;
		this.standingBlock = null;
		this.build = 0;
		this.select = null;
		this.clickMode = false;   // mode construction (jouer.js) ; mouseAct : clic en attente, 'take' ou 'put'
		this.mouseAct = null;
		this.underReq = null;   // tour : kube à poser sous ses pieds dès qu'on est assez haut (underFeet)
		this.hold = null;   // Contrôles modernes : bouton gardé enfoncé (prendre / poser en continu après un court délai)
		this.fadeFX = null;
		this.lastBlock = null;
		this.chestsOpening = new Set();   // Coffres envoyés au serveur, pas encore ouverts
		this.recalAngleZ = false;
		this.drag = null;
		this.mouse = null;
		this.keys = new Set();
		this.toggled = new Set();
		this.time = 0;
		this.ready = false;
		this.lock = false;
		this.safe = null;
		this.showFPS = false;
		this.fps = 0;
		this.tutoState = {};
		this.moving = false;

		this.touch = opts.touch ? new TouchControls(this, opts.touch) : null;
		this.tap = null;

		this.bindInput();
		this.ui.redraw();
		this.skyNoise = [new Perlin(156), new Perlin(157), new Perlin(158)];
		this.sky = { lx: null, ly: null, col: [0.6, 0.6, 0.8], col2: [0.3, 0.3, 0.4] };
		this.paintLoading();
		this.start();
	}

	// écran « Chargement du Monde... » : la couleur du ciel de l'endroit où l'on va arriver (comme à l'époque), pas un fond blanc
	// Le résultat est aussi gardé (localStorage) : au prochain chargement, jouer.html l'applique dès le premier affichage de
	// la page, avant même le démarrage du jeu (sinon on voyait d'abord le fond par défaut, puis le bon ciel).
	paintLoading() {
		const el = document.getElementById('loading'), s = this.state;
		if (!el) return;
		let look = null;
		// lunettes « shaders » (Montre Kwatch) : le ciel du shader (Jour, Crépuscule ou Nuit), du zénith à l'horizon,
		// avec le même ton (ACES puis gamma 2,2) que le rendu
		const L = this.renderer.fx ? this.renderer._luxParams() : null;
		if (L) {
			const aces = x => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
			const tone = c => `rgb(${c.map(v => Math.round(255 * Math.pow(aces(v * L.exp), 1 / 2.2))).join(',')})`;
			// nuit : le bleu foncé du texte ne se lirait pas
			look = { bg: `linear-gradient(${tone(L.top)}, ${tone(L.hor)})`, color: L.night ? '#dfe6ff' : '', shadow: L.night ? '0 0 3px #000' : '' };
		} else if (s.px != null && s.py != null) {
			const lx = Math.floor(s.px) >> 2, ly = Math.floor(s.py) >> 2;
			const c = this.skyNoise.map(p => Math.min(1, 0.35 + p.fractal(lx << 2, ly << 2, 512, 4) / 255 * 0.65));
			const rgb = k => `rgb(${c.map(v => Math.round(255 * (v * (1 - k) + k))).join(',')})`;
			look = { bg: `linear-gradient(${rgb(0)}, ${rgb(0.45)})`, color: '', shadow: '' };
		}
		if (!look) return;
		el.style.background = look.bg; el.style.color = look.color; el.style.textShadow = look.shadow;
		try { localStorage.setItem('kube.loadingSky' + (this.museum ? '.musee' : ''), JSON.stringify(look)); } catch (e) { }
	}

	// distance de vue (option admin) : plus de zones gardées en mémoire quand on voit plus loin
	// téléportation admin : au centre de la zone [zx][zy], posé sur le kube le plus haut
	async teleportToZone(zx, zy) { return this.teleportTo(zx * ZONE + ZONE / 2, zy * ZONE + ZONE / 2, null, `la zone [${zx}][${zy}]`); }

	// téléportation (admin) vers un point ; z connu (un joueur) ou, sinon, le sol à cet endroit
	async teleportTo(tx, ty, tz, label) {
		if (this.fadeFX || this.lock) return;
		const x = Math.floor(tx), y = Math.floor(ty);
		this.ui.notice(`Téléportation vers ${label}...`);
		this.lock = true;
		await this.store.whenReady(x, y, this.loadDist());
		const zone = this.store.getZone(x >> 8, y >> 8);
		const h = zone ? zone.height[(x & 255) + (y & 255) * 256] : 0;
		this.px = tz == null ? x + 0.5 : tx; this.py = tz == null ? y + 0.5 : ty;
		this.pz = tz == null ? Math.min(ZSIZE - 1.6, h + 1) : Math.max(tz, 1.05);
		this.gravity = 0; this.swimming = false; this.swimDistance = 0; this.standingBlock = null;
		this.safe = { x: this.px, y: this.py, z: this.pz };
		while (this.renderer.update(this.px, this.py, 40) > 0) await new Promise(r => setTimeout(r, 0));
		this.lock = false;
		this.state.stats.teleports++;
		this.store.pollSoon();
		this.save();
		this.ui.clearInfo();
	}

	setViewDist(d) {
		this.renderer.setViewDist(d);
		const n = Math.ceil(2 * (d + 40) / 256) + 1;
		this.store.maxZones = Math.max(25, n * n);
		if (this.store.tiled) { this.store.vd = d; this.store.visR = 0; }   // admin : le serveur suit sa distance de vue
	}
	// monde chargé autour du joueur : par tuiles, ce que le serveur accepte d'envoyer (vision.js : vue à travers le verre comprise) ;
	// sinon de la marge (40, plus que GLASS_BONUS)
	loadDist() { return this.renderer.viewDist + (this.store.tiled ? VIS_PAD + GLASS_BONUS : 40); }

	invMax() { return BAG_SIZES[this.state.items.bag || 0]; }
	maxSwimDistance() { return (this.state.items.swimsuit ? SWIM_SUIT_MULT : 1) * SWIM_MAX_DIST; }
	// barre d'oxygène vide (dans l'eau) ou noyade / brûlure en cours : ni saut ni vol
	noEscape() { return !!this.dying || (this.swimming && this.swimDistance >= this.maxSwimDistance()); }
	get power() { return this.state.infinite ? POWER : this.state.power; }

	async start() {
		const s = this.state;
		// prix de l'Eau Minérale Vital réglé dans l'admin (lien sous « plus d'énergie »)
		if (net.online) api('shop_prices').then(r => { const p = r.prices && r.prices['water:0']; if (p !== undefined) this._waterPrice = p; }).catch(() => { });
		if (!this.museum && (s.spawn || s.px === null)) {
			// la machine de télétransportation dépose le joueur sur la zone de départ choisie
			const sz = START_ZONES.find(z => z.id === (s.spawn || 'automne')) || START_ZONES[1];
			const p = await this.findStart(sz);
			s.px = p.x + 0.5; s.py = p.y + 0.5; s.pz = p.z;
			s.angle = p.angle;
			delete s.spawn;
			s.swimDistance = 0;
			this.persist(s);
		}
		this.px = s.px; this.py = s.py; this.pz = s.pz;
		this.angle = s.angle;
		this.paintLoading();   // nouvelle partie : la position n'était connue qu'ici
		// le souffle est conservé : recharger la page ne remet pas l'oxygène à 100 %
		this.swimDistance = Math.min(s.swimDistance || 0, this.maxSwimDistance());
		this.swimming = this.swimDistance > 0;
		// tout ce qui est visible est généré et construit avant d'afficher le jeu : pas de trou au démarrage
		await this.store.whenReady(this.px, this.py, this.loadDist());
		let h = Math.max(1, Math.floor(this.pz));
		const ix = Math.floor(this.px), iy = Math.floor(this.py);
		while (h < ZSIZE - 2 && this.has(ix, iy, h)) h++;
		while (h > 1 && !this.has(ix, iy, h - 1)) h--;
		this.pz = h;
		this.safe = { x: this.px, y: this.py, z: this.pz };
		while (this.renderer.update(this.px, this.py, 40) > 0) await new Promise(r => setTimeout(r, 0));
		this.ui.miniTimer = 0;
		if (!s.dayStart) { s.dayStart = { x: this.px, y: this.py, z: this.pz }; this.persist(s); }
		this.ready = true;
		this.ui.clearInfo();
		this.last = performance.now();
		this.saveTimer = 0;
		requestAnimationFrame(t => this.frame(t));
		window.addEventListener('beforeunload', () => this.save());
		// achats faits dans la boutique (autre onglet)
		window.addEventListener('storage', e => {
			if (e.key !== 'kube.player' || !e.newValue) return;
			const n = loadState();
			this.state.inv = n.inv;
			this.state.items = n.items;
			this.state.power = n.power;
			this.state.rentals = n.rentals;
			this.ui.redraw();
		});
		document.addEventListener('visibilitychange', () => { if (document.hidden) this.save(); });
		// en ligne : objets, zones louées et actions de l'administration arrivent avec chaque sauvegarde
		onServerSync(r => this.serverSync(r));
		this.store.onRefused = reasons => {
			if (reasons.includes('energie')) { this.state.power = 0; this.noEnergy(); }
			else if (reasons.includes('zone')) this.ui.warning(TEXTS.cant_edit_zone);
			else if (reasons.includes('cadence')) this.ui.warning("Doucement ! Trop de kubes d'un coup, attendez quelques secondes.");
			else this.ui.warning('Action refusée par le serveur.');
		};
		// erreur du serveur sur un lot : les kubes posés reviennent dans le sac, les kubes pris en ressortent
		this.store.onFailed = (batch, e) => {
			for (const [, , , id, old, chest] of batch) {
				if (chest) continue;   // Coffre : rien n'avait changé dans l'inventaire
				if (id) this.updateInventory(id, 1, true); else if (old) this.updateInventory(old, -1, true);
			}
			this.ui.redraw();
			this.ui.warning(e.message);
		};
		// énergie comptée par le serveur : la jauge la suit. À la baisse, tout de suite. À la hausse, si le serveur le dit deux fois de suite
		// sans kube en attente : une réponse partie juste avant minuit (ou juste avant une Eau Vital) et arrivée après laissait la jauge à
		// zéro toute la journée, et le serveur refusait l'Eau puisque la barre était pleine pour lui
		this._energyUp = 0;
		this.store.onEnergy = e => {
			const st = this.state, p = Math.min(POWER, e * this.BLOCK_POWER);
			if (st.infinite) return;
			if (p <= st.power) { st.power = p; this._energyUp = 0; }
			else if (this.store.pendingEdits().length) this._energyUp = 0;
			else if (++this._energyUp >= 2) { st.power = p; this._energyUp = 0; }
		};
		// inventaire tenu par le serveur : il fait foi (les kubes pas encore confirmés sont recomptés par-dessus)
		this.store.onInv = inv => this.applyServerInv(inv);
		this.store.posFn = () => [this.px, this.py, this.pz];
		this.store.infFn = () => !!this.state.infinite;   // admin : énergie non comptée par le serveur   // envoyée avec chaque kube posé / pris (portée vérifiée par le serveur)
		// Coffre ouvert : c'est le serveur qui tire le kube qui en sort
		this.store.onLoot = list => { for (const [x, y, z, id] of list) this.store.setRemote(x, y, z, id); };
		// déplacement refusé par le serveur : retour à la dernière position acceptée
		this.store.onCorrect = ([x, y, z]) => {
			this.px = x; this.py = y; this.pz = z; this.gravity = 0; this.flying = false;
			this.ui.warning('Déplacement refusé par le serveur.');
		};
		// une seule partie ouverte : celle-ci s'arrête si le jeu est ouvert ailleurs
		net.onKicked = why => this.kick(why);
		if (net.logged && 'BroadcastChannel' in window) {
			this.channel = new BroadcastChannel('kube.play');
			this.channel.onmessage = e => { if (e.data && e.data.play && e.data.play !== net.play) { net.kicked = true; this.kick(); } };
			this.channel.postMessage({ play: net.play });
		}
	}

	// partie arrêtée : ouverte ailleurs, ou Dématérialisateur utilisé (why = 'dtc') depuis une autre fenêtre
	kick(why) {
		if (this.kicked) return;
		this.kicked = true;
		clearInterval(this.store._poller);
		if (this.rt) this.rt.close();
		if (why === 'dtc') {
			this.ui.gameWindow(`<p class="kwinTitle">Vous avez utilisé le Dématérialisateur Tri-Chromé.</p>
				<p>Cette partie est terminée&nbsp;: relancez le jeu pour choisir votre nouvelle zone de départ.</p>`,
				[['Relancer le jeu', () => { location.href = 'choisir'; }]], { dim: true });
			return;
		}
		this.ui.gameWindow(`<p class="kwinTitle">Kube est ouvert dans une autre fenêtre<br>(ou sur un autre appareil).</p>
			<p>On ne peut jouer qu'à un seul endroit à la fois&nbsp;: cette partie est arrêtée, rien n'est perdu.</p>`,
			[['Jouer ici', () => location.reload()]], { dim: true });
	}

	// [id, pseudo, x, y, z, angle] : nouvelles cibles ; les personnages y glissent en douceur (voir stepOthers)
	// AFK : plus aucune entrée depuis AFK_MS (avant l'installation des écoutes : jamais)
	idle() { return performance.now() - this.lastInput >= AFK_MS; }

	updateOthers(list) {
		const seen = new Set(), now = performance.now();
		for (const [id, pseudo, x, y, z, a, , , admin] of list) {
			seen.add(id);
			const o = this.other(id, pseudo, x, y, z, a, admin);
			if (o.rt && now - o.rtAt < 3000) continue;
			o.rt = false;
			Object.assign(o, { tx: x, ty: y, tz: z, ta: a });
		}
		for (const [id, o] of this.others) if (!seen.has(id) && !(o.rt && now - o.rtAt < 3000)) this.dropOther(id);
	}

	other(id, pseudo, x, y, z, a, admin = 0) {
		let o = this.others.get(id);
		if (!o) {
			o = { id, x, y, z, a, tx: x, ty: y, tz: z, ta: a, snaps: [], bodyA: a, pitch: 0, sneak: 0, amp: 0,
				...avatarLook(id, this.looks.get(id)?.a), tag: document.createElement('div') };
			o.tag.className = 'name';
			this.nameLayer.appendChild(o.tag);
			this.others.set(id, o);
		}
		// le pseudo dans un span : la couleur (arc-en-ciel : dégradé dans les lettres) sans toucher au fond sombre de l'étiquette
		if (o.pseudo !== pseudo) { o.pseudo = pseudo; o.tag.replaceChildren(Object.assign(document.createElement('span'), { textContent: pseudo })); o.nc = undefined; }
		if (o.admin !== !!admin) { o.admin = !!admin; o.nc = undefined; }
		o.tag.classList.toggle('admin', !!admin);   // pseudo des administrateurs en rouge
		this.paintName(o);
		this.wantLook(id);
		return o;
	}

	// tenue (Garde-robe) et équipements visibles d'un joueur croisé : demandés au serveur par lots, puis toutes les minutes
	// (un changement de tenue se voit donc au plus tard une minute après)
	wantLook(id) {
		if (!net.online || id <= 0) return;
		const l = this.looks.get(id), now = performance.now();
		if (l && now - l.t < 60000) return;
		this.looks.set(id, { a: l?.a, t: now });
		(this._lookQ ??= new Set()).add(id);
		this._lookTimer ??= setTimeout(() => {
			const ids = [...this._lookQ];
			this._lookQ.clear(); this._lookTimer = null;
			api('looks', { ids }).then(r => {
				for (const [k, a] of Object.entries(r.looks || {})) {
					const i = +k;
					this.looks.set(i, { a, t: this.looks.get(i)?.t ?? performance.now() });
					const o = this.others.get(i);
					if (o) Object.assign(o, avatarLook(i, a));
				}
				// couleur du pseudo (points de récompenses) : le nom au-dessus de chaque joueur demandé, blanc s'il n'en a pas
				for (const i of ids) {
					const c = (r.colors || {})[i], o = this.others.get(i);
					(this.nameColors ??= new Map()).set(i, c || '');
					if (o) this.paintName(o);
				}
			}, () => { });   // erreur : réessayé une minute plus tard
		}, 300);
	}

	// couleur du pseudo au-dessus d'un joueur : #rrggbb, « gold » ou « rainbow » (classes de port.css), comme au chat
	paintName(o) {
		const c = o.admin ? '' : (this.nameColors ??= new Map()).get(o.id) || '';   // un admin reste en rouge
		if (o.nc === c) return;
		o.nc = c;
		const sp = o.tag.firstChild;
		if (!sp) return;
		sp.className = c === 'gold' || c === 'rainbow' ? c : '';
		sp.style.color = /^#[0-9a-f]{6}$/i.test(c) ? c : '';
	}

	dropOther(id) { const o = this.others.get(id); if (o) { o.tag.remove(); this.others.delete(id); } }

	// relais temps réel : positions horodatées à la réception, affichées avec 120 ms de retard pour être interpolées
	rtPlayers(list, gone) {
		const now = performance.now();
		for (const [id, pseudo, x, y, z, a, p = 0, s = 0, admin = 0, held = 0] of list) {
			const o = this.other(id, pseudo, x, y, z, a, admin);
			o.tp = p; o.ts = s; o.held = held;
			if (!o.rt) { o.snaps = []; o.rt = true; }
			o.rtAt = now;
			const l = o.snaps[o.snaps.length - 1];
			if (!l || l.x !== x || l.y !== y || l.z !== z || l.a !== a || l.p !== p || now - l.t > 500) o.snaps.push({ t: now, x, y, z, a, p });
			if (o.snaps.length > 30) o.snaps.splice(0, o.snaps.length - 30);
		}
		for (const id of gone) this.dropOther(id);
	}

	stepOthers(dt) {
		const k = Math.min(1, dt * 2.5), out = [], now = performance.now();
		this.nameLayer.style.display = this.showPlayers && this.showNames ? '' : 'none';
		for (const o of this.others.values()) {
			if (o.rt) {
				if (now - o.rtAt > 5000) { this.dropOther(o.id); continue; }
				const s = o.snaps, t = now - 120;
				let i = s.length - 1;
				while (i > 0 && s[i].t > t) i--;
				const p = s[i], q = s[i + 1];
				if (q && p.t <= t) {
					const f = (t - p.t) / (q.t - p.t);
					if (Math.hypot(q.x - p.x, q.y - p.y) > 16) { o.x = q.x; o.y = q.y; o.z = q.z; }   // téléportation : pas de glissade
					else { o.x = p.x + (q.x - p.x) * f; o.y = p.y + (q.y - p.y) * f; o.z = p.z + (q.z - p.z) * f; }
					const da = Math.atan2(Math.sin(q.a - p.a), Math.cos(q.a - p.a));
					o.a = p.a + da * f;
					o.lookZ = (p.p ?? 0) + ((q.p ?? 0) - (p.p ?? 0)) * f;
				} else { const l = s[s.length - 1]; if (l) { o.x = l.x; o.y = l.y; o.z = l.z; o.a = l.a; o.lookZ = l.p ?? 0; } }
				this.animOther(o, dt);
				if (!o.dead && Math.hypot(o.x - this.px, o.y - this.py) < this.renderer.viewDist) out.push(o);
				continue;
			}
			if (Math.hypot(o.tx - o.x, o.ty - o.y, o.tz - o.z) > 16) { o.x = o.tx; o.y = o.ty; o.z = o.tz; }   // téléportation
			o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; o.z += (o.tz - o.z) * k;
			let da = o.ta - o.a;
			da = Math.atan2(Math.sin(da), Math.cos(da));
			o.a += da * Math.min(1, dt * 5);
			this.animOther(o, dt);
			if (!o.dead && Math.hypot(o.x - this.px, o.y - this.py) < this.renderer.viewDist) out.push(o);
		}
		return out;
	}

	// animation d'un autre joueur, recalculée à chaque image à partir de ses positions interpolées :
	// foulée et brasse réglées sur la vitesse (plus rapides avec des Baskets ou des Palmes),
	// pose en l'air (saut, chute), respiration à l'arrêt, frappe du bras droit (pose / prise de kube), sneak, regard
	animOther(o, dt) {
		const now = performance.now(), sec = now / 1000;
		const px = o.ax ?? o.x, py = o.ay ?? o.y, pz = o.az ?? o.z;
		const d = Math.hypot(o.x - px, o.y - py);
		const tele = d > 3;                                   // téléportation : pas d'animation de course
		o.ax = o.x; o.ay = o.y; o.az = o.z;
		const k = f => Math.min(1, dt * f);
		o.spd = (o.spd || 0) + ((dt > 0 && !tele ? d / dt : 0) - (o.spd || 0)) * k(6);
		o.vz = (o.vz || 0) + ((dt > 0 && !tele ? (o.z - pz) / dt : 0) - (o.vz || 0)) * k(8);
		o.amp += (Math.min(1, o.spd / 2.5) - o.amp) * k(7);
		// sneak : une fois baissé, il le reste au moins 0,7 s (appuis répétés sur Maj = sneak continu, sans rebond)
		if (o.ts & 1) o.sneakUntil = now + 700;
		o.sneak += ((now < (o.sneakUntil || 0) ? 1 : 0) - o.sneak) * k(7);
		// nage : l'état ne change que s'il dure 0,3 s (au bord de l'eau, il peut alterner très vite)
		const swimNow = o.ts & 2 ? 1 : 0;
		if (swimNow !== o.swimWant) { o.swimWant = swimNow; o.swimSince = now; }
		if (now - (o.swimSince || 0) > 300) o.swimOn = o.swimWant;
		o.swim = (o.swim || 0) + ((o.swimOn || 0) - (o.swim || 0)) * k(4);
		// rythme de la brasse, sans à-coups quand la vitesse change ; avec des Palmes (nage x2, x3, x4), le geste s'accélère avec la
		// vitesse : x1,6, x2,2, x2,8 (moins que la vitesse elle-même, sinon les bras moulinent)
		const swimMul = Math.max(1, Math.min(4, o.spd / SWIM_SPEED));
		o.swPhase = (o.swPhase || 0) + dt * (3 + 2 * o.amp) * (1 + 0.6 * (swimMul - 1));
		// ---- animation de Minecraft (HumanoidModel.setupAnim), formules d'origine, en « ticks » de 1/20 s.
		// Signes : chez Minecraft xRot < 0 = membre vers l'avant ; ici angle > 0 = vers l'avant (d'où les signes inversés).
		// Vitesse : Kube marche à 6 kubes/s, Minecraft à 4,3 m/s → ramenée à l'échelle de Minecraft (× 0,72).
		const ticks = dt * 20, age = sec * 20;
		const target = Math.min(1, (o.spd * 0.72 / 20) * 4);                       // walkAnimation : vitesse cible
		o.limbAmt = (o.limbAmt || 0) + (target - (o.limbAmt || 0)) * (1 - Math.pow(0.6, ticks));   // += (cible - v) * 0.4 par tick
		// Minecraft plafonne la cadence à la vitesse de marche ; avec des Baskets (course x1,8 à x4), les jambes et les bras
		// s'accélèrent avec la vitesse : x1,5 à x1,8, x2 à x3, x2,6 à x4 (au plus x2,6, vitesses d'admin comprises)
		const runMul = Math.max(1, Math.min(4, o.spd / WALK_SPEED));
		if (!tele) o.limbSwing = (o.limbSwing || 0) + o.limbAmt * ticks * (1 + 0.53 * (runMul - 1));
		const ls = (o.limbSwing || 0) * 0.6662, la = o.limbAmt * (1 - 0.5 * o.sneak);
		o.armR = -Math.cos(ls + Math.PI) * 2 * la * 0.5;
		o.armL = -Math.cos(ls) * 2 * la * 0.5;
		o.legR = -Math.cos(ls) * 1.4 * la;
		o.legL = -Math.cos(ls + Math.PI) * 1.4 * la;
		o.kneeL = o.kneeR = o.elbowL = o.elbowR = 0;
		o.pitch = Math.max(-1.4, Math.min(1.4, Math.atan(o.lookZ ?? 0)));
		// kube en main : pose « objet tenu » de Minecraft (bras droit à moitié du balancement, un peu levé devant)
		if (o.held) o.armR = o.armR * 0.5 + Math.PI / 10;
		// sneak : comme Minecraft, les bras avancent de 0,4 (le buste reste droit, au rendu)
		o.armL += 0.4 * o.sneak; o.armR += 0.4 * o.sneak;
		// bras qui ondulent (bobArms de Minecraft)
		o.rollR = -(Math.cos(age * 0.09) * 0.05 + 0.05); o.rollL = Math.cos(age * 0.09) * 0.05 + 0.05;
		o.armR -= Math.sin(age * 0.067) * 0.05; o.armL += Math.sin(age * 0.067) * 0.05;
		// épuisé : respiration rapide
		o.tired = (o.tired || 0) + ((o.ts & 16 ? 1 : 0) - (o.tired || 0)) * k(4);
		if (o.tired > 0.01) { const pant = Math.sin(sec * 7 + o.id); o.armL += o.tired * 0.04 * pant; o.armR -= o.tired * 0.04 * pant; }
		o.bob = 0; o.lean = 0; o.twist = 0;
		// frappe (setupAttackAnimation de Minecraft, 6 ticks = 0,3 s)
		if (o.hitAt) {
			const f = (now - o.hitAt) / 300;
			if (f >= 1) o.hitAt = 0;
			else {
				o.twist = Math.sin(Math.sqrt(f) * Math.PI * 2) * 0.2;            // body.yRot
				o.armL -= o.twist;                                               // leftArm.xRot += body.yRot
				const f1 = 1 - Math.pow(1 - f, 4), f2 = Math.sin(f1 * Math.PI);
				const f3 = Math.sin(f * Math.PI) * (o.pitch + 0.7) * 0.75;      // -(headPitch - 0.7) * 0.75, regard vers le bas = plus ample
				o.armR += f2 * 1.2 + f3;
				o.rollR += Math.sin(f * Math.PI) * 0.4;                          // rightArm.zRot -= 0.4 : le bras rentre vers le corps
			}
		}
		o.sink = 0; o.tint = null;
		// nage (brasse) : à moitié dans l'eau, bras qui balaient vers l'extérieur coudes pliés, jambes qui battent genoux pliés
		if (o.swim > 0.01) {
			const w = o.swim, st = o.swPhase + o.id, out = Math.max(0, Math.sin(st)), mix = (v, t) => v * (1 - w) + t * w;
			o.armL = mix(o.armL, 1.05 + 0.25 * Math.cos(st)); o.armR = mix(o.armR, 1.05 + 0.25 * Math.cos(st));
			o.rollL = -0.75 * out * w; o.rollR = mix(o.rollR || 0, 0.75 * out);
			o.elbowL = mix(o.elbowL, 0.9 - 0.6 * out); o.elbowR = mix(o.elbowR, 0.9 - 0.6 * out);
			o.legL = mix(o.legL, 0.25 + 0.3 * Math.sin(st * 1.3)); o.legR = mix(o.legR, 0.25 - 0.3 * Math.sin(st * 1.3));
			o.kneeL = mix(o.kneeL, -0.7 - 0.3 * Math.cos(st * 1.3)); o.kneeR = mix(o.kneeR, -0.7 + 0.3 * Math.cos(st * 1.3));
			o.lean = mix(o.lean, -0.12 - 0.25 * o.amp);
			o.bob = mix(o.bob, 0.04 * Math.sin(st * 0.5));
			o.sink = 1.0 * w;
		}
		// noyade / lave : il se débat, bras levés, puis coule ; dans la lave il rougit, clignote et noircit
		const dying = o.ts & 12;
		if (dying && !o.dieAt) o.dieAt = now;
		if (!dying) o.dieAt = 0;
		// à la fin de l'animation de mort, le personnage disparaît (jusqu'à sa réapparition)
		o.dead = !!dying && now - o.dieAt > 2000;
		if (dying) {
			const d = Math.min(1, (now - o.dieAt) / 1600), fl = sec * 13;
			o.armL = 2.5 + 0.45 * Math.sin(fl); o.armR = 2.5 + 0.45 * Math.sin(fl + 1.7);
			o.rollL = -0.3 + 0.2 * Math.sin(fl * 0.7); o.rollR = 0.3 - 0.2 * Math.sin(fl * 0.7);
			o.elbowL = o.elbowR = 0.35;
			o.legL = 0.3 * Math.sin(fl * 0.8); o.legR = -o.legL; o.kneeL = o.kneeR = -0.5;
			o.pitch = 0.6; o.lean = 0;
			if (o.ts & 8) {
				const fire = 0.55 + 0.25 * Math.sin(sec * 23) * (1 - d);
				o.tint = [1 - 0.85 * d, 0.38 * (1 - d) + 0.05, 0.08, Math.min(0.95, fire + 0.4 * d)];
				o.sink = 0.35 + 1.1 * d;
			} else {
				o.tint = [0.15, 0.3, 0.65, 0.35 * d];
				o.sink = 1.0 + 1.3 * d;
			}
		}
		// le corps suit la tête : en marchant il s'aligne, à l'arrêt seulement si la tête tourne de plus de 50°
		const diff = Math.atan2(Math.sin(o.a - o.bodyA), Math.cos(o.a - o.bodyA));
		if (o.amp > 0.15) o.bodyA += diff * k(6);
		else if (Math.abs(diff) > 0.87) o.bodyA = o.a - Math.sign(diff) * 0.87;
		o.headYaw = Math.atan2(Math.sin(o.a - o.bodyA), Math.cos(o.a - o.bodyA));
	}

	// gouttes de sueur : jaillissent de chaque côté du front des joueurs épuisés, retombent et disparaissent (0,8 s)
	stepSweat(dt, avatars) {
		const drops = this.sweat || (this.sweat = []);
		for (const o of avatars) {
			if (!(o.ts & 16) || o.dead || o.sink > 0.5) continue;
			o.sweatT = (o.sweatT || 0) - dt;
			if (o.sweatT > 0) continue;
			o.sweatT = 0.12 + Math.random() * 0.14;
			const side = Math.random() < 0.5 ? -1 : 1, yaw = (o.bodyA ?? o.a) + (o.headYaw || 0);
			const fx = Math.cos(yaw), fy = Math.sin(yaw), sx = -fy * side, sy = fx * side;   // devant, et côté gauche / droit
			const hz = o.z + 1.62 - 0.2 * (o.sneak || 0) + (o.bob || 0);
			drops.push({ x: o.x + sx * 0.24 + fx * 0.1, y: o.y + sy * 0.24 + fy * 0.1, z: hz + Math.random() * 0.15,
				vx: sx * (0.6 + Math.random() * 0.5) + fx * 0.2, vy: sy * (0.6 + Math.random() * 0.5) + fy * 0.2, vz: 0.8 + Math.random() * 0.5, life: 0.7 });
		}
		for (const d of drops) {
			d.vz -= 6 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; d.life -= dt;
			d.s = 0.06 * Math.min(1, d.life / 0.3);
		}
		this.sweat = drops.filter(d => d.life > 0).slice(-120);
		return this.sweat;
	}

	// Ronds dans l'eau (lunettes « shaders », voir uRip dans renderer.js), autour des autres joueurs seulement (les siens gênaient
	// la vue ; les autres, eux, voient les nôtres puisque chacun les calcule pour les joueurs qu'il voit) : un petit rond de
	// temps en temps quand on nage (plus souvent en avançant), un grand rond quand on tombe dans l'eau, d'autant plus fort que la
	// chute est rapide. Seulement des vagues : pas d'éclaboussures ni de gouttes.
	stepRipples(avatars) {
		const t = this.time, rip = this.ripples || (this.ripples = []), seen = this._ripState || (this._ripState = new Map());
		// dessus de l'eau à cet endroit (le nageur a les pieds dans le kube d'eau du dessus)
		const surf = (x, y, z) => {
			const ix = Math.floor(x), iy = Math.floor(y);
			let h = Math.max(0, Math.floor(z) - 1);
			while (h > 0 && this.get(ix, iy, h) !== B.BWater) h--;
			while (h < ZSIZE - 1 && this.get(ix, iy, h) === B.BWater) h++;
			return h;
		};
		const step = (key, x, y, z, swim, speed, fall) => {
			let st = seen.get(key);
			if (!st) seen.set(key, st = { swim, t: -9 });
			if (swim && !st.swim) {
				rip.push({ x, y, z: surf(x, y, z), t, a: Math.min(1.6, 0.5 + fall * 0.3) });
				st.t = t;
			} else if (swim && t - st.t > (speed > 0.5 ? 0.35 : 1.4)) {
				rip.push({ x, y, z: surf(x, y, z), t, a: speed > 0.5 ? 0.45 : 0.2 });
				st.t = t;
			}
			st.swim = swim;
		};
		for (const o of avatars) if (o.id !== undefined) step(o.id, o.x, o.y, o.z, o.swimOn === 1 && !o.dead, o.spd || 0, Math.max(0, -(o.vz || 0)) / 3);
		if (seen.size > 64) for (const k of seen.keys()) if (!avatars.some(o => o.id === k)) seen.delete(k);
		this.ripples = rip.filter(q => t - q.t < 4).slice(-8);
		return this.ripples;
	}
	// pseudo au-dessus de la tête, caché derrière les kubes et au-delà de 48 kubes
	updateNameTags() {
		const c = this.canvas, L = this.nameLayer, e = this.renderer.eye;
		if (!this.others.size || !e) return;
		// tailles lues une seule fois, avant toute écriture : lire clientWidth après avoir changé le style d'un pseudo forçait le
		// navigateur à refaire la mise en page, une fois par pseudo et par image
		const cw = c.clientWidth, ch = c.clientHeight, box = `${c.offsetLeft},${c.offsetTop},${cw},${ch}`;
		if (L._box !== box) { L._box = box; Object.assign(L.style, { left: c.offsetLeft + 'px', top: c.offsetTop + 'px', width: cw + 'px', height: ch + 'px' }); }
		this._tagTick = (this._tagTick || 0) + 1;
		for (const o of this.others.values()) {
			const head = o.z + 2.0 - 0.07 * (o.sneak || 0) - (o.sink || 0), p = this.renderer.project(o.x, o.y, head);
			if (this._tagTick % 10 === 0 || o.hidden === undefined) o.hidden = this.occluded(e, o.x, o.y, head - 0.3);
			// discret de loin : taille normale jusqu'à 6 kubes, puis plus petit ; s'estompe après 20 kubes, caché après 32
			const show = p && !o.dead && p.d < 32 && !o.hidden && p.x > -0.1 && p.x < 1.1 && p.y > -0.1 && p.y < 1.1;
			if (o.tag._show !== show) { o.tag._show = show; o.tag.style.display = show ? '' : 'none'; }
			if (show) {
				// taille d'après la hauteur du personnage à l'écran (distance, vue large, zoom, plein écran) : 1 pour 100 px
				const feet = this.renderer.project(o.x, o.y, o.z - (o.sink || 0));
				const hPx = feet ? Math.abs(feet.y - p.y) * ch : 0;
				const sc = Math.max(0.4, Math.min(1, hPx / 100)), op = Math.max(0, Math.min(1, 1 - (p.d - 20) / 12));
				const tr = `translate(${(p.x * cw).toFixed(1)}px, ${(p.y * ch).toFixed(1)}px) translate(-50%, -100%) scale(${sc.toFixed(2)})`, opS = op.toFixed(2);
				if (o.tag._tr !== tr) { o.tag._tr = tr; o.tag.style.transform = tr; o.tag.style.transformOrigin = '50% 100%'; }
				if (o.tag._op !== opS) { o.tag._op = opS; o.tag.style.opacity = opS; }
			}
		}
	}

	occluded(e, x, y, z) {
		const dx = x - e[0], dy = y - e[1], dz = z - e[2], d = Math.hypot(dx, dy, dz), n = Math.ceil(d / 0.4);
		for (let i = 1; i < n - 1; i++) {
			const t = i / n, b = this.store.get(Math.floor(e[0] + dx * t), Math.floor(e[1] + dy * t), Math.floor(e[2] + dz * t));
			if (b > 0 && b !== B.BWater) return true;
		}
		return false;
	}

	// Gants de terrassier : 25 actions de plus par jour et par niveau (la jauge d'énergie reste la même, chaque kube en coûte moins)
	setBlockPower() {
		const g = this.state.items && this.state.items.gloves;
		// en ligne : le serveur donne le nombre de kubes par jour (réglage de l'admin + Gants) ; sinon 125 + 25 par niveau de Gants
		this.BLOCK_POWER = POWER / (net.energyCap || (125 + 25 * (g === true ? 1 : +g || 0)));
	}

	// plus d'énergie : le message d'origine, et juste en dessous un lien pour boire une Eau Minérale Vital sans passer par la boutique
	noEnergy() {
		if (this.museum || this.state.infinite) { this.ui.warning(TEXTS.cannot_act); return; }
		this.ui.warningAction(TEXTS.cannot_act, `Eau Vital : ${this.waterPrice()} jetons`, () => this.buyWater());
	}
	waterPrice() { return this._waterPrice ?? SHOP.find(it => it.id === 'water').price; }
	// comme la boutique (achat sans confirmation pour l'Eau, bue tout de suite) ; en ligne, le serveur vérifie et débite
	async buyWater() {
		if (this._buyingWater) return;
		const st = this.state, w = loadWallet(), price = this.waterPrice();
		if (net.logged && st.day !== today()) { this.ui.setInfo('Relancez le jeu pour retrouver votre énergie.', 'warning'); return; }
		if (st.power > POWER / 2) { this.ui.notice("Vous n'avez pas encore soif !"); return; }
		if (w.tokens < price) { this.ui.noticeLink('Pas assez de jetons.', 'Obtenir des jetons', 'jetons'); return; }
		this._buyingWater = true;
		try {
			if (net.logged) {
				this.save();
				await pushState();
				const r = await api('buy', { id: 'water', level: 0, name: 'Eau Minérale Vital' });
				w.tokens = r.tokens;
			} else {
				w.tokens -= price;
				if (price) w.history.unshift({ date: Date.now(), n: -price, label: 'Kube : Eau Minérale Vital' });
			}
			st.power = POWER;
			st.stats.waters = (st.stats.waters || 0) + 1;
			saveWallet(w);
			this.persist(st);
			const tok = document.querySelector('li.token a');   // jetons affichés dans la barre du haut
			if (tok && tok.firstChild) tok.firstChild.nodeValue = w.tokens + ' ';
			this._warnedPower = false;
			this.ui.notice('Glou glou... Votre énergie est de nouveau au maximum !');
		} catch (e) { this.ui.warning(e.message); }
		this._buyingWater = false;
	}

	// les kubes déjà découverts gardent leur case à 0 dans l'inventaire : le serveur n'envoie que les kubes qu'on a (ils ne
	// doivent pas disparaître en rechargeant la page)
	keepFound(inv) {
		if (this.museum) return;
		for (const id of this.state.found || []) if (this.blocks[id] && inv[id] === undefined) inv[id] = 0;
	}

	applyServerInv(inv) {
		if (this.museum) return;
		const v = {};
		for (const k of Object.keys(this.state.inv)) v[k] = 0;   // les kubes épuisés gardent leur case
		for (const [k, n] of Object.entries(inv)) v[k] = n;
		for (const e of this.store.pendingEdits()) {
			if (e[5]) continue;   // Coffre : rien ne change dans l'inventaire
			if (e[3] === 0) { if (e[4]) v[e[4]] = (v[e[4]] || 0) + 1; }
			else v[e[3]] = Math.max(0, (v[e[3]] || 0) - 1);
		}
		for (const k of Object.keys(v)) if (!this.blocks[k]) delete v[k];
		this.keepFound(v);
		this.state.inv = v;
		if (this.build && !(v[this.build] > 0)) this.ui.redraw();
		this.ui.redraw();
	}

	serverSync(r) {
		if (r.energyCap) net.energyCap = r.energyCap;
		if (r.items || r.energyCap) { if (r.items) this.state.items = r.items; this.setBlockPower(); this.ui.redraw(); }
		if (r.inv) this.applyServerInv(r.inv);
		if (r.found && !this.museum) { this.state.found = r.found; this.keepFound(this.state.inv); }   // kubes découverts : la liste du serveur fait foi
		if (r.discovered && !this.museum) this.state.discovered = r.discovered;   // zones découvertes : idem
		if (r.rentals) { this.state.rentals = rentalsMap(r.rentals); this.ui.zoneKey = null; }
		if (r.rewards && r.rewards.length) {
			const n = r.rewards.reduce((a, [, t]) => a + t, 0);
			this.ui.notice(`Récompense${r.rewards.length > 1 ? 's' : ''} : +${n} jetons (${r.rewards.map(([l]) => l).join(', ')}) !`);
		}
		for (const p of r.pending || []) {
			if (p.type === 'teleport') this.teleportToZone(p.zx, p.zy);
			else if (p.type === 'energy') { this.state.power = POWER; this.ui.notice("L'administration vous a rendu toute votre énergie !"); }
			else if (p.type === 'items') this.ui.notice("L'administration a modifié votre équipement.");
			else if (p.type === 'inv') {   // joueur : l'inventaire du serveur arrive avec la réponse (r.inv) ; admin : celui de l'action
				if (p.inv && !r.inv && !this.museum) { const v = {}; for (const [k, n] of Object.entries(p.inv)) if (this.blocks[k]) v[k] = n; this.keepFound(v); this.state.inv = v; this.ui.redraw(); }
				this.ui.notice("L'administration a modifié votre inventaire.");
			}
			else if (p.type === 'message' && p.text) this.ui.notice(p.text);
			else if (p.type === 'rename' && p.pseudo) { saveWallet({ ...loadWallet(), pseudo: p.pseudo }); this.ui.notice(`L'administration a changé votre pseudo : vous êtes maintenant ${p.pseudo}.`); }
		}
	}

	// zone louée par un autre joueur : il faut ses droits pour poser ou prendre
	zoneAllows(zx, zy, put) {
		const r = this.rentalOf(zx, zy), w = loadWallet();
		if (!r || w.admin || !r.ownerId || r.ownerId === w.id) return true;
		const g = (r.rights || []).find(x => (x.name || '').toLowerCase() === (w.pseudo || '').toLowerCase())
			|| (r.rights || []).find(x => x.name === '*');   // « Tout le monde » : après les joueurs nommés
		return !!(g && g[put ? 'put' : 'take']);
	}

	// cherche, autour de la zone de départ, une île du bon type
	async findStart(sz) {
		const cx = sz.zx * ZONE + ZONE / 2, cy = sz.zy * ZONE + ZONE / 2;
		const zx0 = Math.floor(cx / 256), zy0 = Math.floor(cy / 256);
		let best = null, any = null;
		// en ligne : seulement ce que le serveur envoie autour de l'île (tuiles) ; hors ligne : jusqu'à 2 grandes zones autour
		if (this.store.tiled) await this.store.whenReady(cx, cy, this.loadDist());
		for (let r = 0; r <= 2 && !best; r++) {
			let zones;
			if (this.store.tiled) { if (r) break; zones = [...this.store.zones.values()]; }
			else {
				const jobs = [];
				for (let dx = -r; dx <= r; dx++)
					for (let dy = -r; dy <= r; dy++)
						if (Math.max(Math.abs(dx), Math.abs(dy)) === r) jobs.push(this.store.request(zx0 + dx, zy0 + dy));
				zones = await Promise.all(jobs);
			}
			for (const zone of zones) {
				if (!zone) continue;
				for (let i = 0; i < 65536; i += 3) {
					if (!zone.tiles[((i >> 4) & 15) | ((i >> 8) & 240)]) continue;
					const id = zone.top[i], h = zone.height[i];
					if (h < 2 || h > ZSIZE - 4 || !SOILS.has(id) || id === B.BLava) continue;
					const x = zone.zx * 256 + (i & 255), y = zone.zy * 256 + (i >> 8);
					const d = Math.hypot(x - cx, y - cy);
					if (zone.biome[i] === sz.kind + 1 && (!best || d < best.d)) best = { x, y, z: h + 1, d };
					if (!any || d < any.d) any = { x, y, z: h + 1, d };
				}
			}
		}
		const p = best || any || { x: cx, y: cy, z: 1 };
		// on regarde vers l'intérieur de l'île plutôt que vers la mer
		let sx = 0, sy = 0, n = 0;
		for (let dx = -20; dx <= 20; dx += 2)
			for (let dy = -20; dy <= 20; dy += 2) {
				const x = p.x + dx, y = p.y + dy;
				const zone = this.store.getZone(x >> 8, y >> 8);
				if (!zone) continue;
				const id = zone.top[(x & 255) + (y & 255) * 256];
				if (id && id !== B.BWater) { sx += dx; sy += dy; n++; }
			}
		p.angle = n ? Math.atan2(sy, sx) : 0;
		return p;
	}

	get pseudo() { return loadWallet().pseudo; }

	// location de zones (Twinpedia, « Location de zones »)
	rentalOf(zx, zy) {
		const r = (this.state.rentals || {})[zx + ',' + zy];
		return r && r.until > Date.now() ? r : null;
	}

	// on ne peut louer qu'une zone non habitée, collée à une zone publique ou à une zone déjà louée
	canRent(zx, zy) {
		return canRentZone(this.state, zx, zy);
	}

	has(x, y, z) { return this.store.get(x, y, z) !== 0; }
	get(x, y, z) { const v = this.store.get(x, y, z); return v < 0 ? 0 : v; }

	// sauvegarde : la partie normale, ou seulement la position de visite du musée
	persist(s) {
		if (!this.museum) { saveState(s); return; }
		try { localStorage.setItem(MUSEUM_KEY, JSON.stringify({ px: s.px, py: s.py, pz: s.pz, angle: s.angle })); } catch (e) { }
	}

	save() {
		if (this.kicked) return;   // partie ouverte ailleurs : ne plus rien écrire
		const s = this.state;
		if (this.ready) {
			s.px = this.px; s.py = this.py; s.pz = this.pz; s.angle = this.angle % (Math.PI * 2);
			this.paintLoading();   // ciel de l'écran de chargement du prochain rechargement : celui d'ici
			s.swimDistance = this.swimming ? this.swimDistance : 0;
		}
		this.persist(s);
		this.store.flushAll();
	}

	zoneOf(x, y) { return { zx: Math.floor(x / ZONE), zy: Math.floor(y / ZONE) }; }

	// ------------------------------------------------------------ entrées
	bindInput() {
		const c = this.canvas;
		const gameKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'AltLeft', 'AltRight']);
		const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyQ', 'KeyC']);
		// AFK : dernière touche, clic, mouvement de souris ou d'un doigt (temps de jeu compté seulement en dessous de AFK_MS)
		this.lastInput = performance.now();
		for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'])
			window.addEventListener(ev, () => { this.lastInput = performance.now(); }, { capture: true, passive: true });
		window.addEventListener('keydown', e => {
			if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
			if (e.code === 'KeyT' && this.chat && this.ready && !e.ctrlKey && !e.altKey && !e.metaKey) {
				e.preventDefault();
				this.keys.clear();
				this.chat.open();
				return;
			}
			// touche / (admin) : le chat s'ouvre avec « / » déjà écrit, pour taper une commande
			if (e.key === '/' && this.chat && this.chat.cmd && this.ready && !e.ctrlKey && !e.altKey && !e.metaKey) {
				e.preventDefault();
				this.keys.clear();
				this.chat.open('/');
				return;
			}
			if (gameKeys.has(e.code)) e.preventDefault();
			// Ctrl (saut, comme l'original) + une touche de déplacement : pas de raccourci du navigateur (Ctrl+S enregistrer, Ctrl+D favori...)
			else if ((e.ctrlKey || e.metaKey) && MOVE_KEYS.has(e.code)) e.preventDefault();
			this.press(e.code);
			if (e.code === 'Enter' || e.code === 'Home') this.toggleFullScreen();
		});
		window.addEventListener('keyup', e => this.keys.delete(e.code));
		// Maj : lue aussi sur la souris et sur les lettres. Un Firefox protégé contre le pistage (privacy.resistFingerprinting, LibreWolf,
		// Tor) n'envoie pas l'appui sur Maj lui-même : ni marche lente, ni Maj + clic. Lettres sauf en Verr. Maj (la majuscule y fait croire à Maj)
		const syncShift = e => {
			if (e.code !== undefined && (!/^Key/.test(e.code) || e.getModifierState('CapsLock'))) return;
			if (!e.shiftKey) { this.keys.delete('ShiftLeft'); this.keys.delete('ShiftRight'); }
			else if (!this.isDown('ShiftLeft', 'ShiftRight')) this.keys.add('ShiftLeft');
		};
		for (const ev of ['mousemove', 'mousedown', 'mouseup', 'keydown']) window.addEventListener(ev, syncShift, true);
		window.addEventListener('blur', () => { this.keys.clear(); this.hold = null; });
		c.addEventListener('contextmenu', e => e.preventDefault());
		c.addEventListener('mousedown', e => {
			e.preventDefault();
			c.focus();
			this.drag = { x: e.clientX, sx: e.clientX, sy: e.clientY, az: this.angleZ, active: false };
			// gardé enfoncé sans bouger, le bouton agit en continu : Contrôles modernes, gauche prend et droit pose ; sinon le clic
			// gauche d'origine (prendre avec la main, ou poser le kube choisi)
			const act = this.clickMode ? (e.button === 2 ? 'put' : e.button === 0 ? 'take' : null) : e.button === 0 ? 'click' : null;
			this.hold = act ? { act, next: performance.now() + HOLD_DELAY, started: false } : null;
		});
		// position du pointeur sur la vue, et glissement (regarder autour de soi) : souris ou doigt
		const point = e => {
			const r = c.getBoundingClientRect();
			const k = r.width ? c.clientWidth / r.width : 1;   // zoom du jeu (transform) : on revient aux pixels du canvas
			this.mouse = { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k, inside: e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom };
		};
		const look = e => {
			const d = this.drag;
			if (!d) return;
			const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
			if (!d.active && Math.hypot(dx, dy) > 10) {
				if (this.hold && this.hold.started) return;   // en continu : la souris vise, elle ne fait pas tourner la vue
				this.hold = null;
				d.active = true;
				d.az = this.angleZ;
				d.y0 = e.clientY;
				c.classList.add('dragging');
			}
			if (d.active) {
				this.recalAngleZ = false;
				this.angle += (e.clientX - d.x) / 100;
				d.x = e.clientX;
				const amax = Math.PI / 2.01;
				this.angleZ = Math.max(-amax, Math.min(amax, d.az - (e.clientY - d.y0) / 100));
			}
		};
		window.addEventListener('mousemove', e => { point(e); look(e); });
		window.addEventListener('mouseup', e => {
			const d = this.drag, held = this.hold && this.hold.started;
			this.drag = null;
			this.hold = null;
			c.classList.remove('dragging');
			if (!d || d.active || held || e.target !== c) return;
			// clic molette (les deux modes) : choisir dans l'inventaire le kube visé, si l'on en a ; à l'image suivante, comme les autres
			if (e.button === 1) { this.mouseAct = 'pick'; return; }
			// mode construction : l'action est faite à l'image suivante, avec la bonne case visée (le kube ou la place libre)
			if (this.clickMode) { this.mouseAct = e.button === 2 ? 'put' : e.button === 0 ? 'take' : null; return; }
			this.click();
		});
		// mode construction : la molette fait défiler les kubes de l'inventaire
		// tant qu'on n'a pas cliqué en dehors du jeu, la molette reste au jeu, même si le curseur a glissé sur la page
		let wheelHeld = false;
		const box = document.getElementById('game') || c.parentElement;
		document.addEventListener('pointerdown', e => {
			if (e.target === c) wheelHeld = true;
			else if (!box.contains(e.target)) wheelHeld = false;
		}, true);
		window.addEventListener('wheel', e => {
			if (!this.clickMode || this.museum || (e.target !== c && !wheelHeld)) return;
			e.preventDefault();
			const list = this.ui.invList();
			if (!list.length) return;
			const i = list.indexOf(this.build), n = list.length;
			this.selectBlock(list[i < 0 ? (e.deltaY > 0 ? 0 : n - 1) : (i + (e.deltaY > 0 ? 1 : -1) + n) % n]);
		}, { passive: false });
		// doigt ou stylet : glisser pour regarder, toucher pour prendre / poser (le kube visé s'éclaire tant que le doigt reste posé)
		let finger = null, downAt = 0;
		c.addEventListener('touchstart', e => e.preventDefault(), { passive: false });   // ni zoom, ni faux clic de souris ensuite
		c.addEventListener('pointerdown', e => {
			if (e.pointerType === 'mouse') return;
			e.preventDefault();
			if (this.chat && this.chat.isOpen) { this.chat.close(); return; }
			if (finger !== null) return;
			finger = e.pointerId; downAt = performance.now();
			c.setPointerCapture(finger);
			point(e);
			this.drag = { x: e.clientX, sx: e.clientX, sy: e.clientY, az: this.angleZ, active: false };
		});
		c.addEventListener('pointermove', e => { if (e.pointerId === finger) { point(e); look(e); } });
		const lift = e => {
			if (e.pointerId !== finger) return;
			finger = null;
			const d = this.drag;
			this.drag = null;
			c.classList.remove('dragging');
			// action faite à l'image suivante (frame), une fois trouvé le kube sous le doigt ; appui long : ramasse un kube Forum
			if (e.type === 'pointerup' && d && !d.active) { point(e); this.tap = { long: performance.now() - downAt > 500 }; }
			else this.mouse = null;
		};
		for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) c.addEventListener(ev, lift);
		c.tabIndex = 0;
	}

	// touche du clavier, ou bouton tactile équivalent
	press(code) {
		if (!this.keys.has(code)) {
			this.toggled.add(code);
			// Baskets Konverse : double appui sur « avancer » pour courir
			if (['ArrowUp', 'KeyW', 'KeyZ', 'Numpad8'].includes(code)) {
				const now = performance.now();
				// une course en cours continue si l'on réappuie sur « avancer » sans s'être arrêté
				this.running = !!this.state.items.baskets && (this.running || now - (this._lastForward || 0) < 300);
				this._lastForward = now;
			}
			// vol : double appui sur Espace (si l'option est cochée)
			if (code === 'Space' && this.state.fly && !this.noEscape()) {   // pas sans oxygène ni pendant une noyade / brûlure
				const now = performance.now();
				if (now - (this._lastSpace || 0) < 300) {
					this.flying = !this.flying;
					this.gravity = 0;
					this._lastSpace = 0;
				} else this._lastSpace = now;
			}
		}
		this.keys.add(code);
	}

	isDown(...codes) { return codes.some(k => this.keys.has(k)); }
	// Montre Kwatch : achetée (ou admin ; hors ligne, sans serveur, tout le monde)
	hasWatch() { return !!(this.state.items && this.state.items.kwatch) || !net.online || !!(net.me && net.me.admin); }
	isToggled(...codes) { return codes.some(k => this.toggled.has(k)); }

	selectBlock(id) {
		id = id | 0;
		if (id && this.state.inv[id] === undefined) id = 0;
		this.build = id;
		this.ui.select(id);
	}

	toggleFullScreen() {
		const el = this.touchMode ? document.body : this.root;   // tactile : la page entière, le jeu y occupe déjà tout l'écran
		if (document.fullscreenElement) document.exitFullscreen();
		else if (el.requestFullscreen) el.requestFullscreen();
	}

	// photo : rendue à la définition de l'appareil ; le Kubix 3000 peut masquer les coordonnées (touche P)
	takePhoto() {
		const lvl = this.state.items.camera || 0;
		if (!lvl) return;
		const [w, h] = PHOTO_SIZES[lvl];
		const out = document.createElement('canvas');
		out.width = w; out.height = h;
		const ctx = out.getContext('2d');
		ctx.imageSmoothingEnabled = true;
		if (this._shot) {
			// chaque appareil a sa vraie définition : l'image est rendue exprès à sa taille (400 x 300, 800 x 600 ou 1024 x 768),
			// nette, au lieu d'agrandir l'écran (300 lignes, flou du moteur de 2010)
			const r = this.renderer, hd = r.hd;
			r.hd = true; r.forceSize = { w, h };
			r.render(this._shot.cam, this._shot.opts);
			ctx.drawImage(this.canvas, 0, 0, w, h);
			r.hd = hd; r.forceSize = null;   // l'image suivante reprend la taille de l'écran
		} else ctx.drawImage(this.canvas, 0, 0, w, h);
		const z = this.zoneOf(this.px, this.py);
		const priv = lvl === 3 && !!this.state.privatePhoto;   // mode privé (touche P) : aucune coordonnée, nulle part
		// plus de « Zone [x][y] » écrit dans l'image (2026-12-12, demande de l'utilisateur) : la zone reste notée avec la photo
		// (zx, zy), sauf en mode privé
		// la photo va sur « Ma page » (comme sur le site d'origine), pas dans les téléchargements
		const th = document.createElement('canvas');
		th.width = 100; th.height = 75;
		th.getContext('2d').drawImage(out, 0, 0, 100, 75);
		const start = START_ZONES.find(p => p.zx === z.zx && p.zy === z.zy), rent = this.rentalOf(z.zx, z.zy);
		addPhoto({
			img: out.toDataURL('image/jpeg', 0.92), thumb: th.toDataURL('image/jpeg', 0.8), w, h,
			zx: z.zx, zy: z.zy, private: priv,
			title: !priv && start ? start.name : !priv && rent && rent.name ? rent.name : 'Sans nom',   // photo prise hors d'une zone nommée (le joueur peut la renommer)
			author: this.pseudo, date: Date.now(),
		}).then(id => this.ui.noticeLink('Clic-clac !', 'Voir la photo', `photo?id=${id}`))
			.catch(e => this.ui.warning(net.logged ? e.message   // le serveur dit pourquoi (limite par jour, pas d'appareil...)
				: 'La photo n\'a pas pu être enregistrée (plus de place dans le navigateur ?).'));
		this.state.stats.photos++;
	}

	// ------------------------------------------------------------ actions (Kube.click)
	click(long = false) {
		if (!this.ready || this.fadeFX || this.lock) return;
		if (this.museum) { if (this.select) this.ui.warning('Monde d\'origine : c\'est un musée, on ne peut ni poser ni prendre de kubes.'); return; }
		const s = this.select;
		if (!s) return;
		const build = this.build;
		const st = this.state;
		const block = this.get(s.x, s.y, s.z);

		if (!build) {
			if (!block) return;
			this.tutoEvent('touch', block);
			switch (block) {
				case B.BDolmen:
					if (this.isDown('ShiftLeft', 'ShiftRight') || long) {
						// admin : Maj + clic (tactile : appui long) enlève le Dolmen kube par kube, partout, au lieu de le toucher
						if (net.me && net.me.admin) break;
						// joueur : dans une zone louée, Maj + clic supprime un Dolmen en doublon (ses 3 kubes), confirmé par un 2e Maj + clic
						this.deleteDolmen(s.x, s.y, s.z); return;
					}
					this.touchDolmen(s.x, s.y, s.z); return;
				case B.BMessage:
					// le kube Forum ouvre le forum de sa zone ; on ne le prend qu'avec Maj + clic (tactile : appui long)
					if (!this.isDown('ShiftLeft', 'ShiftRight') && !long) { this.openForum(s.x, s.y); return; }
					break;
			}
		}
		if (this.power <= 0) { this.noEnergy(); return; }
		const zs = this.zoneOf(s.x, s.y);
		if (!this.zoneAllows(zs.zx, zs.zy, !!build)) { this.ui.warning(TEXTS.cant_edit_zone); return; }

		if (!build) {
			switch (block) {
				case B.BChest: this.openChest(s.x, s.y, s.z); return;
				case B.BLava:
					if (!st.items.lava) { this.startGameOver('lava'); return; }
					break;
				case B.BFixed: {
					const z = this.zoneOf(s.x, s.y);
					// hors zone louée, le béton ne se prend pas ; les admins, partout (ils peuvent aussi le poser partout)
					if (!this.rentalOf(z.zx, z.zy) && !(net.me && net.me.admin)) { this.ui.warning(TEXTS.take_fixed_block); return; }
					break;
				}
			}
			// Dolmen enlevé par un admin : il disparaît, il ne va pas dans le sac
			if (block !== B.BDolmen && !this.updateInventory(block, 1)) { this.ui.warning(TEXTS.inv_full); return; }
			st.stats.taken++;
			if (block !== B.BDolmen && !st.found.includes(block)) st.found.push(block);
		} else {
			if (s.under) { this.underFeet(s); return; }
			// sur l'eau, un kube doit toucher un autre kube, sauf dans une zone louée (Kube.hx : on y fait des ponts)
			// les admins posent partout : sur l'eau sans kube autour, même hors zone louée
			const admin = !!(net.me && net.me.admin);
			const bridge = s.z === 1 && !this.rentalOf(zs.zx, zs.zy) && !admin;
			if (bridge && !this.hasBlockAround(s.x, s.y, s.z)) { this.ui.warning(TEXTS.cant_put_on_water); return; }
			if (build !== B.BFixed && !admin)   // les admins construisent sur le béton, comme dans Kube.hx
				for (let dz = 1; dz <= 2; dz++) {
					const z = s.z - dz;
					if (z > 0 && this.get(s.x, s.y, z) === B.BFixed) { this.ui.warning(TEXTS.fixed_block); return; }
				}
			// zone publique : on n'y pose pas de béton (on ne l'y prend pas non plus : seulement dans une zone louée) ; les admins, si
			if (build === B.BFixed && !admin && isPublicZone(zs.zx, zs.zy)) { this.ui.warning(TEXTS.beton_public); return; }
			// kube béton : seulement collé à un autre kube béton, dans une zone louée aussi (Kube.hx) ; les admins, partout
			if (build === B.BFixed && !(net.me && net.me.admin)
				&& ![[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([dx, dy, dz]) => this.get(s.x + dx, s.y + dy, s.z + dz) === B.BFixed)) {
				this.ui.warning(TEXTS.beton_place); return;
			}
			if (!this.updateInventory(build, -1)) { this.ui.warning(TEXTS.inv_empty); return; }
			st.stats.placed++;
			this.tutoEvent('put');
		}
		if (!st.infinite) st.power = Math.max(0, st.power - this.BLOCK_POWER);
		this.store.set(s.x, s.y, s.z, build);
		if (this.rt) this.rt.act();   // les autres voient le bras frapper
		this.lastBlock = { x: s.x, y: s.y, z: s.z, build, old: block, at: performance.now() };
		this.select = null;
		if (build) this.checkMegakube(s.x, s.y, s.z, build);
	}

	// faire une tour : poser à ses propres pieds fait sauter (si l'on est au sol), et le kube est posé dès que les pieds sont
	// au-dessus de la case, au lieu de devoir cliquer pile au sommet du saut (on n'y reste qu'un sixième de seconde)
	underFeet(s) {
		if (this.underReq) return;
		if (this.gravity === 0) this.jumpReq = true;
		this.underReq = { x: s.x, y: s.y, z: s.z, build: this.build, until: performance.now() + 900, waitJump: this.gravity === 0 };
	}
	stepUnderFeet() {
		const u = this.underReq;
		if (!u) return;
		if (this.gravity !== 0) u.waitJump = false;
		const moved = Math.floor(this.px) !== u.x || Math.floor(this.py) !== u.y;
		// raté : déplacé ailleurs, retombé sans être monté assez haut, kube changé, ou trop tard
		if (moved || this.build !== u.build || performance.now() > u.until || (this.gravity === 0 && !u.waitJump) || this.flying) { this.underReq = null; return; }
		if (this.pz < u.z + 1) return;
		this.underReq = null;
		if (this.get(u.x, u.y, u.z)) return;
		const keep = this.select;
		this.select = { x: u.x, y: u.y, z: u.z };
		this.click();
		this.select = keep && keep.under ? null : keep;
	}

	// forum de la zone : une page à part, accessible seulement s'il y a un kube Forum dans la zone
	openForum(x, y) {
		const z = this.zoneOf(x, y);
		this.save();   // la page du forum relit la zone : les kubes posés doivent être enregistrés
		// le panneau de droite affiche un lien vers le forum ; la page s'ouvre quand on clique dessus
		this.ui.forumLink(z.zx, z.zy);
	}

	cancelLastBlock() {
		const l = this.lastBlock;
		if (!l) return;
		this.lastBlock = null;
		if (this.get(l.x, l.y, l.z) !== l.build) return;
		if (net.logged && performance.now() - (l.at || 0) > 58000) { this.ui.warning('Trop tard pour annuler ce kube (1 minute au plus).'); return; }
		if (l.build) this.updateInventory(l.build, 1, true);
		if (l.old && !l.build) this.updateInventory(l.old, -1, true);   // prise annulée (Eau comprise) ; une pose dans l'eau ne rend pas d'Eau
		// l'action défaite ne compte plus (comme sur le serveur) : poser / annuler à l'infini ne fait pas monter les statistiques
		const stt = this.state.stats;
		if (l.build) stt.placed = Math.max(0, stt.placed - 1); else stt.taken = Math.max(0, stt.taken - 1);
		this.store.set(l.x, l.y, l.z, l.old);
		if (!this.state.infinite) this.state.power = Math.min(POWER, this.state.power + this.BLOCK_POWER);
	}

	updateInventory(id, count, force) {
		const inv = this.state.inv;
		const max = this.invMax();
		let k = inv[id];
		if (k === undefined) k = 0;
		if (count < 0 && k <= 0) return false;
		if (count > 0 && k >= max && !force) return false;
		inv[id] = Math.max(0, k + count);
		this.ui.redraw();
		return true;
	}

	hasBlockAround(x, y, z) {
		if (z < ZSIZE - 1 && this.get(x, y, z + 1)) return true;
		if (z > 1 && this.get(x, y, z - 1)) return true;
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++) {
				if (dx === 0 && dy === 0) continue;
				if (this.get(x + dx, y + dy, z)) return true;
			}
		return false;
	}

	// le Coffre se transforme sur place en un kube tiré au sort
	openChest(x, y, z) {
		// ouvrir un Coffre n'est jamais une annulation : s'il vient d'être posé, U ne défait plus sa pose (le serveur l'oublie aussi)
		const lb = this.lastBlock;
		if (lb && lb.x === x && lb.y === y && lb.z === z) this.lastBlock = null;
		// en ligne, c'est le serveur qui tire le kube (réponse « loot ») : le Coffre reste fermé jusque-là (pas de kube
		// au hasard aussitôt remplacé par celui du serveur).
		if (net.logged) {
			const k = x + ',' + y + ',' + z;
			if (this.chestsOpening.has(k)) return;   // déjà demandé (double clic) : pas de deuxième ouverture refusée
			this.chestsOpening.add(k);
			setTimeout(() => this.chestsOpening.delete(k), 5000);
			this.store.set(x, y, z, B.BChest, { chest: true, keep: true });
			this.state.stats.chests++;
			return;
		}
		const total = CHEST_LOOT.reduce((a, [, w]) => a + w, 0);
		let r = Math.random() * total, id = CHEST_LOOT[0][0];
		for (const [b, w] of CHEST_LOOT) { if ((r -= w) < 0) { id = b; break; } }
		this.store.set(x, y, z, id, { chest: true });
		this.state.stats.chests++;
	}

	touchDolmen(x, y, z) {
		const st = this.state;
		// en ligne : le serveur vérifie le Dolmen et tient la liste des zones découvertes (la carte du site ne montre qu'elles)
		if (net.logged) {
			api('dolmen', { x, y, z, play: net.play, pos: [this.px, this.py, this.pz] }).then(r => {
				st.discovered = r.discovered;
				if (r.won) applySync({ tokens: r.tokens });   // jetons d'un Dolmen jamais touché
				const won = r.won ? `\n+${r.won} jeton${r.won > 1 ? 's' : ''}` : '';
				this.ui[r.added || won ? 'notice' : 'warning']((r.added ? TEXTS.dolmen_new : won ? 'Les zones des alentours sont déjà sur votre carte.' : TEXTS.dolmen_old) + won);
			}, e => this.ui.warning(e.message));
			return;
		}
		const c = this.zoneOf(x, y);
		let added = 0;
		for (let dx = -2; dx <= 2; dx++)
			for (let dy = -2; dy <= 2; dy++) {
				const k = (c.zx + dx) + ',' + (c.zy + dy);
				if (!st.discovered.includes(k)) { st.discovered.push(k); added++; }
			}
		this.ui[added ? 'notice' : 'warning'](added ? TEXTS.dolmen_new : TEXTS.dolmen_old);
	}

	// Dolmen en doublon supprimé (Maj + clic, tactile : appui long) : seulement en ligne, dans une zone louée où l'on peut construire,
	// s'il y a un autre Dolmen dans la même zone ; coûte DOLMEN_DEL_ENERGY d'énergie ; toute la tour disparaît (rien dans
	// le sac). Le serveur vérifie tout (action dolmen_del, server/controllers/game.mjs) : à blanc (dry) au 1er Maj + clic, qui annonce
	// qu'il faut confirmer ; le 2e Maj + clic sur le même Dolmen (10 s au plus) le supprime.
	deleteDolmen(x, y, z) {
		if (!net.logged) { this.ui.warning(TEXTS.take_dolmen); return; }
		const zs = this.zoneOf(x, y);
		if (!this.rentalOf(zs.zx, zs.zy)) { this.ui.warning('On ne peut supprimer un Dolmen en doublon que dans une zone louée.'); return; }
		if (!this.zoneAllows(zs.zx, zs.zy, true) || !this.zoneAllows(zs.zx, zs.zy, false)) { this.ui.warning(TEXTS.cant_edit_zone); return; }
		const cost = DOLMEN_DEL_ENERGY * this.BLOCK_POWER;
		if (this.power < cost - 1e-6) { this.ui.warning(`Pas assez d'énergie : il en faut ${DOLMEN_DEL_ENERGY} pour supprimer un Dolmen.`); return; }
		if (this._dolmenDel) return;
		// inf : option admin « Énergie illimitée » (le serveur ne l'écoute que pour un admin)
		const data = () => ({ x, y, z, pos: [this.px, this.py, this.pz], ...(this.state.infinite ? { inf: 1 } : {}) });
		// 2e Maj + clic sur le même Dolmen, dans les 10 secondes : la suppression est confirmée
		const p = this._dolmenAsk;
		this._dolmenAsk = null;
		if (p && p.x === x && p.y === y && performance.now() - p.at < 10000) {
			this._dolmenDel = true;
			const cells = [];
			for (let k = p.z0; k <= p.z1; k++) cells.push([x, y, k, 0]);
			this.store.megakube('dolmen_del', data(), cells).then(res => {
				if (!this.state.infinite) this.state.power = Math.max(0, this.state.power - cost);
				if (res && res.energy !== undefined && this.store.onEnergy) this.store.onEnergy(res.energy);
				this.lastBlock = null;
				this.ui.notice('Dolmen supprimé.');
			}, e => {
				for (const [cx, cy, cz] of cells) this.store.setRemote(cx, cy, cz, B.BDolmen);
				this.ui.warning(e.message);
			}).finally(() => { this._dolmenDel = false; });
			return;
		}
		// 1er Maj + clic : le serveur vérifie à blanc (dry), puis le jeu annonce qu'il faut confirmer
		this._dolmenDel = true;
		api('dolmen_del', { ...data(), dry: 1, play: net.play }).then(r => {
			this._dolmenAsk = { x, y, z0: r.z0, z1: r.z1, at: performance.now() };
			// message court (le cadre est petit), dans sa propre couleur : une question, pas une erreur
			this.ui.ask(`${this.touchMode ? 'Appui long' : 'Maj + clic'} encore pour supprimer ce Dolmen (−${DOLMEN_DEL_ENERGY} énergie)`);
		}, e => this.ui.warning(e.message)).finally(() => { this._dolmenDel = false; });
	}

	// mégakube : 27 kubes identiques en 3x3x3 se transmutent ; le résultat apparaît sur la colonne centrale
	checkMegakube(x, y, z, id) {
		if (!MEGAKUBES.has(id)) return;
		for (let ox = x - 2; ox <= x; ox++)
			for (let oy = y - 2; oy <= y; oy++)
				for (let oz = z - 2; oz <= z; oz++) {
					if (oz < 1 || oz + 3 > ZSIZE) continue;
					let full = true;
					for (let i = 0; i < 27 && full; i++)
						if (this.get(ox + i % 3, oy + ((i / 3) | 0) % 3, oz + ((i / 9) | 0)) !== id) full = false;
					if (!full) continue;
					const res = MEGAKUBES.get(id);
					// pas de Dolmen dans une zone publique (zone de départ) ; les admins, si (le serveur refuse aussi : action mk)
					if (res && res[0] === B.BDolmen && !(net.me && net.me.admin)) {
						const zz = this.zoneOf(ox + 1, oy + 1);
						if (isPublicZone(zz.zx, zz.zy)) { this.ui.warning('Pas de Dolmen dans une zone publique.'); return; }
					}
					const cube = [];
					for (let i = 0; i < 27; i++) cube.push([ox + i % 3, oy + ((i / 3) | 0) % 3, oz + ((i / 9) | 0)]);
					// en ligne, le serveur refait la transformation lui-même (anti-triche) ; s'il refuse, tout revient comme avant
					const online = (action, data, cells) => this.store.megakube(action, data, cells).catch(e => {
						for (const [cx, cy, cz] of cube) this.store.setRemote(cx, cy, cz, id);
						this.ui.warning(e.message);
						throw e;
					});
					if (!res) {
						// mégakube de téléports : un « exil », la zone est louée 100 jours, même isolée
						const zz = this.zoneOf(ox + 1, oy + 1);
						const st = this.state, k = zz.zx + ',' + zz.zy;
						const exiled = (until) => this.ui.notice(TEXTS.exile(zz.zx, zz.zy, until));
						if (net.logged) online('exile', { x: ox, y: oy, z: oz, pos: [this.px, this.py, this.pz] }, cube.map(c => [...c, 0])).then(r => { applySync(r); exiled(r.until); }, () => { });
						else {
							// mêmes règles que le serveur (server/controllers/rent.mjs, action exile)
							if (START_ZONES.some(p => p.zx === zz.zx && p.zy === zz.zy)) { this.ui.warning('Un exil est impossible sur une zone publique.'); return; }
							const near = (x, y) => Math.abs(x - zz.zx) <= EXILE_REACH && Math.abs(y - zz.zy) <= EXILE_REACH;
							const anchors = [...START_ZONES.map(p => [p.zx, p.zy]),
								...Object.entries(st.rentals).filter(([, r]) => r.until > Date.now()).map(([key]) => key.split(',').map(Number))];
							if (!anchors.some(([x, y]) => near(x, y))) {
								this.ui.warning(`Trop loin : un exil ne peut se faire qu'à ${EXILE_REACH} zones au plus d'une zone louée ou publique.`);
								return;
							}
							for (const [cx, cy, cz] of cube) this.store.set(cx, cy, cz, 0);
							const r = st.rentals[k] && st.rentals[k].until > Date.now() ? st.rentals[k] : { name: '', desc: '', rights: [] };
							r.until = Math.max(Date.now(), r.until || 0) + 100 * 86400000;
							r.exile = true;
							st.rentals[k] = r;
							exiled(r.until);
						}
						st.stats.megakubes++;
						this.lastBlock = null;
						this.ui.zoneKey = null;
						return;
					}
					if (net.logged) {
						const cells = cube.map(c => [...c, 0]);
						for (let k = 0; k < res[1]; k++) cells.push([ox + 1, oy + 1, oz + k, res[0]]);
						online('mk', { x: ox, y: oy, z: oz, id, pos: [this.px, this.py, this.pz] }, cells).then(r => {
							// Dolmen posé dans une zone sans Dolmen : jetons
							if (r && r.won) { applySync({ tokens: r.tokens }); this.ui.notice(`Premier Dolmen de la région : +${r.won} jeton${r.won > 1 ? 's' : ''} !`); }
						}, () => { });
					} else {
						for (const [cx, cy, cz] of cube) this.store.set(cx, cy, cz, 0);
						for (let k = 0; k < res[1]; k++) this.store.set(ox + 1, oy + 1, oz + k, res[0]);
					}
					this.state.stats.megakubes++;
					this.lastBlock = null;
					return;
				}
	}

	// Kube.startGameOver : l'image se teinte progressivement (bleu pour la noyade, rouge pour la lave),
	// puis on se réveille au point de départ choisi ce jour-là
	startGameOver(reason) {
		if (this.fadeFX) return;
		const col = reason === 'lava' ? [1, 0, 0] : [0, 0, 1];
		this.dying = reason === 'lava' ? 'lava' : 'water';   // les autres joueurs voient la noyade / la brûlure
		// et le chat l'annonce à tous, seulement loin de la zone de départ du jour (à plus de 50 zones) ; le serveur n'en fait
		// au plus qu'une toutes les 10 à 20 minutes par joueur
		const st = this.state.dayStart || this.safe, Z = 32;
		const far = !st || Math.max(Math.abs(Math.floor(this.px / Z) - Math.floor(st.x / Z)), Math.abs(Math.floor(this.py / Z) - Math.floor(st.y / Z))) > 50;
		if (this.chat) this.chat.death(this.dying, far);   // repère de la carte toujours, annonce seulement loin
		this.fadeFX = {
			t: 0, speed: 1, dz: 0.2, col, hold: true, done: () => {
				this.lock = true;
				if (reason !== 'lava') this.state.stats.drowned++;
				else this.state.stats.burned = (this.state.stats.burned || 0) + 1;
				this.ui.popup(reason === 'lava' ? TEXTS.lava : TEXTS.drown, () => {
					const p = this.state.dayStart || this.safe;
					this.px = p.x; this.py = p.y; this.pz = p.z + 0.01;
					this.gravity = 0;
					this.swimming = false;
					this.swimDistance = 0;
					this.standingBlock = null;
					this.fadeFX = null;
					this.dying = null;
					this.lock = false;
				});
			},
		};
	}

	doTeleport(x, y, z) {
		const found = [];
		for (let d = 1; d < 32 * 3; d++) {
			const chk = (dx, dy, dz) => { if (this.get(x + dx, y + dy, z + dz) === B.BTeleport) found.push({ x: dx, y: dy, z: dz, a: 0 }); };
			chk(d, 0, 0); chk(-d, 0, 0); chk(0, d, 0); chk(0, -d, 0); chk(0, 0, -d); chk(0, 0, d);
		}
		const ok = found.filter(f => !this.has(x + f.x, y + f.y, z + f.z + 1) && !this.has(x + f.x, y + f.y, z + f.z + 2));
		if (!ok.length) { this.ui.warning(TEXTS.cant_teleport); return; }
		let a0 = this.angle % (Math.PI * 2);
		if (a0 < -Math.PI) a0 += Math.PI * 2;
		if (a0 > Math.PI) a0 -= Math.PI * 2;
		for (const f of ok) {
			if (f.z !== 0) { f.a = Math.PI * 2 + Math.abs(f.z); continue; }
			let a = (Math.atan2(f.y, f.x) - a0) % (Math.PI * 2);
			if (a < -Math.PI) a += Math.PI * 2;
			if (a > Math.PI) a -= Math.PI * 2;
			f.a = Math.abs(a);
		}
		ok.sort((f1, f2) => f1.a === f2.a ? (f1.x * f1.x + f1.y * f1.y) - (f2.x * f2.x + f2.y * f2.y) : (f1.a > f2.a ? 1 : -1));
		const t = ok[0];
		this.fadeFX = {
			t: 0, speed: 6, dz: 1.0, col: [0.5, 0.5, 0.5], done: () => {
				this.px = t.x + x + 0.5;
				this.py = t.y + y + 0.5;
				this.pz = t.z + z + 0.01;   // comme l'original : la physique remonte le joueur sur le kube
				this.state.stats.teleports++;
				this.tpDest = [this.px, this.py, this.pz];   // signalé au serveur (anti-triche) avec la prochaine position
				this.tpCount = (this.tpCount || 0) + 1;
				this.store.pollSoon();   // le serveur doit connaître la nouvelle position pour envoyer le monde autour
			},
		};
	}

	// ------------------------------------------------------------ déplacement (Kube.doMove)
	doMove(dt, speed, strafe) {
		if (!this.flying) this.pz -= this.gravity * dt;
		let a = this.angle;
		if (speed !== 0 || strafe !== 0) {
			const s = Math.sqrt(speed * speed + strafe * strafe);
			a += Math.atan2(strafe / s, speed / s);
			speed = s;
		}
		// touche U : le dernier kube reste annulable tant qu'on reste à portée (l'original l'oubliait au moindre pas, même en
		// montant sur sa propre colonne). Distance au sol seulement : un ascenseur ou un ressort fait monter bien plus haut sans
		// qu'on s'éloigne. Le serveur vérifie la même distance (UNDO_REACH, server/game/constants.mjs), pendant 60 secondes.
		const lb = this.lastBlock;
		if (lb && Math.hypot(lb.x + 0.5 - this.px, lb.y + 0.5 - this.py) > 8) this.lastBlock = null;
		const foots = [0, Math.PI * 2 / 3, -Math.PI * 2 / 3].map(da => ({
			ix: Math.floor(this.px + Math.cos(a + da) * 0.1), iy: Math.floor(this.py + Math.sin(a + da) * 0.1),
		}));
		if (this.flying) this.flyStep(dt, foots);
		else {
		// tête
		if (this.gravity < 0) {
			if (this.pz > ZSIZE - 1.5) {
				this.pz = ZSIZE - 1.5;
				this.gravity = -this.gravity;
			} else {
				const iz = Math.floor(this.pz + 1.5);
				if (foots.some(f => this.has(f.ix, f.iy, iz))) {
					this.pz = iz - 1.5;
					this.gravity = -this.gravity;
				}
			}
		}
		// pieds
		// en montée (saut, trampoline), on n'est jamais au sol : à grande vitesse (admin), les sous-pas sont si courts que les pieds
		// sont encore à moins de 0,01 du sol au pas suivant le saut, qui était aussitôt annulé (vitesse d'origine : inchangé)
		const col = this.gravity >= 0 && foots.some(f => this.has(f.ix, f.iy, Math.floor(this.pz - 0.01)));
		if (!col) {
			this.standingBlock = null;
			this.gravity += 0.03 * dt;
			if (this.gravity > 0.9) this.gravity = 0.9;
		} else {
			let h = Math.floor(this.pz);
			while (foots.some(f => this.has(f.ix, f.iy, h))) h++;
			this.pz = h;
			const feet = this.get(Math.floor(this.px), Math.floor(this.py), h - 1);
			if (feet) this.swimming = feet === B.BWater;
			if (!this.swimming) this.swimDistance = 0;
			if (feet !== this.standingBlock) {
				this.standingBlock = feet;
				if (feet === B.BTeleport) this.doTeleport(Math.floor(this.px), Math.floor(this.py), h - 1);
			}
			this.gravity = 0;
			if ((this.jumpReq || this.pushPower > 1.4) && this.power > 0 && !this.fadeFX && !this.noEscape()) {
				if (this.swimDistance < this.maxSwimDistance()) {
					this.gravity = this.swimming ? -0.35 : -0.27;
					if (this.jumpReq) this.tutoEvent('jump');
					if (this.swimming) this.climbOut(a, h);
				}
				this.pushPower = 0;
				this.jumpReq = false;
			}
			if (feet === B.BLava && !this.state.items.lava) this.startGameOver('lava');
			if (feet === B.BJump && this.gravity >= 0) this.gravity = -0.7;
			if (feet && feet !== B.BWater && feet !== B.BLava && !this.fadeFX && h > 1)
				this.safe = { x: this.px, y: this.py, z: h };
		}
		}
		// déplacement
		if (this.gravity === 0 && !this.swimming && !this.walking && speed > 0) a = this.bridgeAssist(a, dt);
		let dist = speed * dt;
		let ox = this.px, oy = this.py;
		this.px += dist * Math.cos(a);
		this.py += dist * Math.sin(a);
		if (this.swimming) {
			if (!this.state.infiniteAir) this.swimDistance += dist;
			const max = this.maxSwimDistance();
			if (this.swimDistance > max) {
				this.swimDistance = max;
				if (this.gravity === 0) this.startGameOver('water');
			}
		}
		if (dist === 0) dist = 0.01;
		const old = this.pushPower;
		// en vol au ras de l'eau, le corps est celui du nageur : on passe sous un plafond d'un kube comme à la nage (sinon le haut
		// du corps touchait le plafond et le joueur était repoussé en arrière, sans fin). Posé sur l'eau à moins d'un demi-kube
		// au-dessus, ou quelle que soit la hauteur s'il y a un plafond juste au-dessus (pas la place d'être debout)
		let low = this.swimming;
		const fz = Math.floor(this.pz);
		if (this.flying && this.get(Math.floor(this.px), Math.floor(this.py), fz - 1) === B.BWater
			&& ((!(this.flyVZ > 0) && this.pz - fz < 0.5) || foots.some(f => this.has(f.ix, f.iy, fz + 1)))) {
			this.pz = Math.floor(this.pz);
			low = true;
		}
		const dzs = low ? [0, 0.5, 0.9] : [0, 0.5, 1, 1.3];
		const bx = ox, by = oy;   // position avant ce pas (marcher sans tomber)
		for (const dz of dzs) {
			const iz = Math.floor(this.pz + dz);
			let recal = 20;
			while (--recal > 0) {
				let r = false;
				for (let k = 0; k < 16; k++) {
					const a2 = a + ((k & 1) * 2 - 0.99) * (k >> 1) * Math.PI / 8;
					const ix = Math.floor(this.px + Math.cos(a2) * 0.45);
					const iy = Math.floor(this.py + Math.sin(a2) * 0.45);
					if (this.has(ix, iy, iz) === (dz < 0)) continue;
					this.px -= Math.cos(a2) * dist / 20;
					this.py -= Math.sin(a2) * dist / 20;
					this.pushPower += dist / 20;
					r = true;
				}
				if (!r) break;
			}
		}
		// marcher sans tomber (Maj, Alt) : le pas est refusé s'il ferait tomber, c'est-à-dire si les pieds (3 points à 0,1 du centre,
		// comme la chute du jeu, ci-dessus) pourraient ne plus toucher de kube, quelle que soit l'orientation. On glisse alors le long
		// du bord (x seul, puis y seul). Avant, il fallait du sol à 0,45 tout autour : on ne passait pas par le coin d'un pont en diagonale.
		if (this.walking && !low && this.gravity === 0) {
			const gz = Math.floor(this.pz) - 1;
			const held = (x, y) => {
				// les 360 points du cercle des pieds (rayon 0,1, un par degré), puis chaque orientation : un des 3 pieds sur un kube
				const on = this._feetRing ||= new Uint8Array(360);
				for (let d = 0; d < 360; d++) { const t = d * Math.PI / 180; on[d] = this.has(Math.floor(x + Math.cos(t) * 0.1), Math.floor(y + Math.sin(t) * 0.1), gz) ? 1 : 0; }
				for (let d = 0; d < 120; d++) if (!on[d] && !on[d + 120] && !on[d + 240]) return false;
				return true;
			};
			if (held(bx, by) && !held(this.px, this.py)) {
				if (held(this.px, by)) this.py = by;
				else if (held(bx, this.py)) this.px = bx;
				else {
					// bloqué près d'un coin derrière lequel le pont continue en diagonale : on est guidé vers le coin, puis vers ce kube
					const cx = Math.round(bx), cy = Math.round(by), dist0 = Math.hypot(this.px - bx, this.py - by);
					const nx = cx - (Math.cos(a) < 0 ? 1 : 0), ny = cy - (Math.sin(a) < 0 ? 1 : 0);
					let tx = bx, ty = by;
					if (dist0 > 0 && Math.hypot(cx - bx, cy - by) < 0.35 && this.has(nx, ny, gz) && this.has(2 * cx - 1 - nx, 2 * cy - 1 - ny, gz)) {   // le kube d'où l'on vient, de l'autre côté du coin
						// parmi les pas possibles (tous les 15°), celui qui rapproche le plus du coin, puis du kube suivant
						const atCorner = Math.hypot(cx - bx, cy - by) < 0.03, gx = atCorner ? nx + 0.5 : cx, gy = atCorner ? ny + 0.5 : cy;   // le coin, puis le kube
						let best = Math.hypot(gx - bx, gy - by) - 0.001;
						for (const st of [dist0, Math.max(dist0, 0.03)]) for (let k = -11; k <= 12; k++) {   // tout autour : il faut parfois reculer un peu
							const t = a + k * Math.PI / 12, qx = bx + Math.cos(t) * st, qy = by + Math.sin(t) * st, dd = Math.hypot(gx - qx, gy - qy);
							if (dd < best && held(qx, qy)) { best = dd; tx = qx; ty = qy; }
						}
					}
					this.px = tx; this.py = ty;
				}
			}
		}
		ox -= this.px; oy -= this.py;
		const moved = Math.sqrt(ox * ox + oy * oy);
		// distance parcourue : seulement à pied ou à la nage, à la vitesse du jeu. Le vol (on tourne en rond dans les airs) et la vitesse
		// de marche des admins ne comptent pas ; les baskets et les palmes, si (c'est un vrai trajet).
		if (!this.flying) this.state.stats.distance += moved / Math.max(1, this.state.walkSpeed || 1);
		const far = Math.max(Math.abs(this.px), Math.abs(this.py));   // record d'éloignement : le plus loin du centre du monde en x ou en y
		if (far > this.state.stats.farthest) this.state.stats.farthest = far;
		if (this.walking || this.pushPower === old || moved > speed * dt * 0.5) this.pushPower = 0;
	}

	// Ponts étroits (ajout du portage, d'abord pour le tactile, aussi sur ordinateur) : sur un pont d'un kube de large (rien à gauche ni à droite sous les pieds), le stick
	// n'est jamais parfaitement droit et l'on tombait sur le côté, surtout en courant. Si l'on avance à peu près dans l'axe du pont
	// (moins de 35°), on le suit tout droit et l'on est ramené doucement au milieu du kube. Pour quitter le pont par le côté : se
	// tourner ou se décaler franchement, ou sauter. Au bout du pont, rien ne change (on peut toujours tomber en avançant).
	bridgeAssist(a, dt) {
		const fx = Math.floor(this.px), fy = Math.floor(this.py), gz = Math.floor(this.pz) - 1;
		if (!this.has(fx, fy, gz)) return a;
		const c = Math.cos(a), s = Math.sin(a), alongX = Math.abs(c) >= Math.abs(s);
		if (Math.abs(alongX ? s : c) > 0.57) return a;   // sin 35°
		if (alongX ? this.has(fx, fy - 1, gz) || this.has(fx, fy + 1, gz) : this.has(fx - 1, fy, gz) || this.has(fx + 1, fy, gz)) return a;
		const k = Math.min(1, 0.15 * dt);
		if (alongX) { this.py += (fy + 0.5 - this.py) * k; return c >= 0 ? 0 : Math.PI; }
		this.px += (fx + 0.5 - this.px) * k;
		return s >= 0 ? Math.PI / 2 : -Math.PI / 2;
	}

	// Sortie de l'eau sous un plafond (ajout du portage). Dans l'original, on sort de l'eau en sautant contre le bord ; mais un kube
	// 2 cases au-dessus de l'eau arrête le saut à mi-hauteur (la tête est à 1,5) et on reste coincé, même s'il y a 2 cases libres
	// sur le bord. Dans ce cas seulement, on monte directement sur la marche ; partout ailleurs le saut d'origine est inchangé.
	climbOut(a, h) {
		const fx = Math.floor(this.px + Math.cos(a) * 0.6), fy = Math.floor(this.py + Math.sin(a) * 0.6);
		const ox = Math.floor(this.px), oy = Math.floor(this.py);
		if (fx === ox && fy === oy) return;
		if (!this.has(ox, oy, h + 2)) return;                                     // rien au-dessus : le saut normal suffit
		const step = this.get(fx, fy, h);
		if (!step || step === B.BWater || step === B.BLava) return;               // une vraie marche, pas de l'eau ni de la lave
		if (this.has(fx, fy, h + 1) || this.has(fx, fy, h + 2)) return;          // il faut 2 cases libres sur la marche
		this.px += Math.cos(a) * 0.55;
		this.py += Math.sin(a) * 0.55;
		this.pz = h + 1;
		this.gravity = 0;
	}

	// plafond de vol : le haut du monde (32 kubes) ; l'option admin « Sans plafond » laisse le joueur
	// monter jusqu'à 256 (les kubes, eux, restent limités à 32 de haut)
	flyCeiling() {
		return this.state.noCeiling ? 256 : ZSIZE - 1.6;
	}

	// vol (option du portage, comme le mode créatif) : Espace pour monter, Maj ou C pour descendre ;
	// toucher le sol en descendant arrête le vol
	flyStep(dt, foots) {
		this.gravity = 0;
		this.standingBlock = null;
		this.swimming = false;
		const vz = this.flyVZ * dt;
		if (vz > 0) {
			const nz = Math.min(this.flyCeiling(), this.pz + vz);
			const iz = Math.floor(nz + 1.5);
			// tête contre un plafond : on ne monte pas, sans redescendre sous le kube où l'on est (au ras de l'eau sous un plafond
			// d'un kube, on aurait été tiré dans l'eau)
			if (foots.some(f => this.has(f.ix, f.iy, iz))) this.pz = Math.max(Math.min(this.pz, iz - 1.5), Math.floor(this.pz));
			else this.pz = nz;
		} else if (vz < 0) {
			const nz = this.pz + vz, iz = Math.floor(nz);
			if (iz < 1 || foots.some(f => this.has(f.ix, f.iy, iz))) {
				this.pz = Math.max(this.pz, iz + 1);
				this.flying = false;   // sans message
			} else this.pz = nz;
		}
	}

	// récompenses : une notification en haut de la page dès qu'une récompense est débloquée
	checkRewards() {
		if (this.museum) return;
		const st = this.state;
		const done = REWARDS.filter(r => r.stat(st) >= r.n).map(r => r.label);
		if (!st.rewardsSeen) { st.rewardsSeen = done; return; }   // première fois : rien à annoncer pour les anciennes
		for (const r of REWARDS) {
			if (st.rewardsSeen.includes(r.label) || !done.includes(r.label)) continue;
			st.rewardsSeen.push(r.label);
			this.ui.rewardToast(r);
		}
	}

	// ------------------------------------------------------------ tutoriel (Tuto.hx)
	// sur ordinateur seulement : sur un téléphone, il cache le décor (les commandes sont expliquées dans l'aide)
	tutoEvent(ev) {
		if (this.touchMode) return;
		const t = this.state.tuto, ts = this.tutoState;
		const count = n => { ts.n = (ts.n || 0) + 1; if (ts.n >= n) this.nextTuto(); };
		if (t === 2 && ev === 'jump') count(3);
		else if (t === 3 && ev === 'touch') count(3);
		else if (t === 4 && ev === 'put') count(3);
	}
	nextTuto() {
		this.state.tuto++;
		this.tutoState = {};
	}
	updateTuto(dt) {
		if (this.touchMode) return;
		const t = this.state.tuto, ts = this.tutoState;
		if (t >= TUTO.length) { this.ui.setTuto(null); return; }
		this.ui.setTuto(TUTO[t]);
		if (t === 0) {
			if (ts.x === undefined) { ts.x = this.px; ts.y = this.py; ts.d = 0; }
			ts.d += Math.hypot(this.px - ts.x, this.py - ts.y); ts.x = this.px; ts.y = this.py;
			if (ts.d > 10) this.nextTuto();
		} else if (t === 1) {
			if (ts.a === undefined) { ts.a = this.angle; ts.d = 0; }
			ts.d += Math.abs(this.angle - ts.a); ts.a = this.angle;
			if (ts.d > Math.PI * 2) this.nextTuto();
		} else if (t === 5) {
			if (this.drag && this.drag.active) { ts.time = (ts.time || 0) + dt; if (ts.time > 1.5) this.nextTuto(); }
		} else if (t === 6) {
			ts.time = (ts.time || 0) + dt;
			if (ts.time > 20) this.nextTuto();
		}
	}

	// ------------------------------------------------------------ couleur du ciel (Kube.updateBgColor)
	updateSky() {
		const lx = Math.floor(this.px) >> 2, ly = Math.floor(this.py) >> 2;
		if (lx === this.sky.lx && ly === this.sky.ly) return;
		this.sky.lx = lx; this.sky.ly = ly;
		// perlinNoise(512, 512, 4 octaves, graine 156) : une teinte pastel qui varie selon l'endroit
		const n = this.skyNoise.map(p => p.fractal(lx << 2, ly << 2, 512, 4) / 255);
		this.sky.target = n.map(v => Math.min(1, 0.35 + v * 0.65));
		if (!this.sky.init) { this.sky.col = this.sky.target.slice(); this.sky.init = true; }
	}

	// ------------------------------------------------------------ image
	frame(now) {
		if (this.kicked) return;
		// mode HD décoché : 40 images par seconde, comme le Kube de 2010 (Flash)
		if (this.fps40) {
			if (now - (this._lastFrame || 0) < 1000 / 40 - 2) { requestAnimationFrame(t => this.frame(t)); return; }
			this._lastFrame = now;
		}
		const dtSec = Math.min(0.25, (now - this.last) / 1000);
		this.last = now;
		this.time += dtSec;
		this.fps = this.fps * 0.95 + (dtSec > 0 ? 1 / dtSec : 0) * 0.05;
		const tmod = Math.min(10, dtSec * FPS);
		const st = this.state;
		if (!this.freeMode) { st.fly = st.infinite = st.infiniteAir = st.noCeiling = this.vanish = false; st.walkSpeed = 1; }
		// temps de jeu : onglet visible seulement (le navigateur arrête les images sinon), et pas quand le joueur ne touche plus à rien
		if (!this.idle()) st.stats.playTime += dtSec;

		// minuit : en ligne, la partie continue avec l'énergie de la veille (et sans Eau Vital) ; la nouvelle journée commence en
		// relançant le jeu, avec le choix du point de départ
		if (net.logged && !this.museum) {
			if (st.day !== today() && !this._midnight) {
				this._midnight = true;
				this.ui.notice('Minuit ! Relancez le jeu pour une nouvelle journée.');
			}
		} else if (newDay(st)) this.ui.notice('Une nouvelle journée commence : votre énergie est au maximum !');

		// contrôles (Kube.update)
		let speed = 0, strafe = 0;
		const dragging = this.drag && this.drag.active;
		let move = false;
		if (this.lock || this.dying) this.autoWalk = false;   // fenêtre ouverte, noyade, lave : la marche auto s'arrête
		// marche auto dans l'eau : elle s'arrête quand il reste 60 % de l'oxygène ou moins (le temps de faire demi-tour)
		if (this.autoWalk && this.swimming && !this.state.infiniteAir && this.swimDistance >= this.maxSwimDistance() * 0.4) {
			this.autoWalk = false;
			this.ui.setInfo('Marche auto arrêtée : plus que 60 % de votre oxygène !', 'warning');
		}
		if (!this.lock) {
			if (this.isDown('ArrowRight', 'KeyD', 'Numpad6')) {
				if (dragging) strafe += 0.15; else this.angle += 0.04 * tmod;
				move = true;
			}
			if (this.isDown('ArrowLeft', 'KeyA', 'KeyQ', 'Numpad4')) {
				if (dragging) strafe -= 0.15; else this.angle -= 0.04 * tmod;
				move = true;
			}
			// marche auto : X (tactile : bouton Auto) avance tout seul jusqu'au prochain appui, ou jusqu'à ce qu'on recule
			if (this.isToggled('KeyX')) {
				this.autoWalk = !this.autoWalk;
				this.ui.notice(!this.autoWalk ? 'Marche auto arrêtée.' : this.touchMode ? 'Marche auto : touchez Auto ou tirez le stick vers vous pour vous arrêter.'
					: 'Marche auto : X ou flèche du bas pour vous arrêter.');
			}
			if (this.autoWalk && (this.isDown('ArrowDown', 'KeyS', 'Numpad2') || (this.touch && this.touch.y < -0.5))) this.autoWalk = false;
			if (this.autoWalk || this.isDown('ArrowUp', 'KeyW', 'KeyZ', 'Numpad8')) {
				speed += 0.15;
				move = true;
				this.recalAngleZ = true;
			} else if (!(this.touch && this.touch.y > 0.3)) this.pushPower = 0;
			if (this.isDown('ArrowDown', 'KeyS', 'Numpad2')) {
				speed -= 0.15;
				move = true;
				this.recalAngleZ = true;
			}
			// stick tactile : avancer / reculer et se décaler, la vitesse suit l'inclinaison (le doigt sur la vue, lui, fait tourner)
			if (this.touch && (this.touch.x || this.touch.y)) {
				speed = Math.min(0.15, speed + 0.15 * this.touch.y); strafe += 0.15 * this.touch.x;   // pas deux fois plus vite avec la marche auto
				move = true;
			}
			// descendre : Maj ou C (comme Minecraft) ; plus Ctrl, qui gardé enfoncé avec les touches de déplacement déclenchait les
			// raccourcis du navigateur (Ctrl+W ferme même l'onglet, sans qu'une page puisse l'empêcher)
			if (this.flying) this.flyVZ = (this.isDown('Space') ? 0.25 : 0) - (this.isDown('ShiftLeft', 'ShiftRight', 'KeyC') ? 0.25 : 0);
			// saut : touche gardée enfoncée = on resaute à chaque atterrissage, comme l'original
			else if (this.isDown('Space', 'ControlLeft', 'ControlRight')) this.jumpReq = true;
			if (this.isToggled('Escape', 'Tab')) this.selectBlock(0);
			if (this.isToggled('KeyU')) this.cancelLastBlock();
			if (this.isToggled('KeyF')) this.showFPS = !this.showFPS;
			// Montre Kwatch (boutique) : L fait défiler l'heure du monde : rendu d'origine, jour, crépuscule, nuit ; choix gardé
			if (this.isToggled('KeyL', 'KeyH')) {   // H : même effet (« heure »)
				if (this.hasWatch()) {
					st.glasses = ((+st.glasses || 0) + 1) % GLASSES.length;
					this.renderer.fx = st.glasses;
					try { localStorage.setItem('kube.glasses', String(st.glasses)); } catch (e) { }
					this.paintLoading();   // le prochain écran de chargement prend ce ciel-là
					this.ui.notice(["Montre Kwatch : rendu d'origine.", 'Montre Kwatch : plein jour.', 'Montre Kwatch : crépuscule.', 'Montre Kwatch : nuit.'][st.glasses]);
				} else if (!this.museum) this.ui.notice('Il vous faut une Montre Kwatch (Boutique) !');
			}
			if (this.isToggled('KeyP')) {
				if (st.items.camera === 3) {
					st.privatePhoto = !st.privatePhoto;
					this.ui.notice(st.privatePhoto ? 'Mode privé : les coordonnées ne figureront pas sur vos photos.' : 'Mode privé désactivé.');
				}
			}
		}
		this.toggled.clear();
		// la course (Baskets Konverse) dure tant qu'une touche de déplacement reste enfoncée : on peut tourner
		// ou se décaler sans la perdre
		if (!move || this.lock) this.running = false;
		if (!st.fly) this.flying = false;
		// barre d'oxygène vide, noyade (ou lave) en cours : ni vol ni saut jusqu'au réveil
		if (this.noEscape()) { this.flying = false; this.flyVZ = 0; this.jumpReq = false; }

		// course : double appui sur « avancer » (avec des baskets) ;
		// Konverse : x1,8 tout de suite ; Kuma Turbo : accélération progressive de x1,5 à x3 (+1 par seconde de course) ;
		// Kuma Éclair : même départ et même accélération que la Kuma Turbo, mais ça continue de monter jusqu'à x4.
		// runBoost = secondes de course accumulées (plafonnées), le multiplicateur vaut 1,5 + runBoost
		const shoes = +st.items.baskets || 0;
		// pas de course dans l'eau : en nageant, ce sont les palmes qui comptent
		// course (baskets) : double appui sur « avancer », R (ou Verr. Maj) enfoncée, ou marche auto (X). Maj (ou Alt) reste toujours la marche lente,
		// avec ou sans baskets
		const shift = this.isDown('ShiftLeft', 'ShiftRight'), alt = this.isDown('AltLeft', 'AltRight') || !!(this.touch && this.touch.slow),
			sprint = this.isDown('KeyR', 'CapsLock') || !!(this.touch && this.touch.run) || !!this.autoWalk;
		const run = shoes > 0 && move && !this.lock && !this.swimming && !this.flying && (this.running || sprint) && !shift && !alt;
		if (run && shoes >= 2) this.runBoost = Math.min(shoes >= 3 ? 2.5 : 1.5, (this.runBoost || 0) + dtSec);
		else this.runBoost = Math.max(0, (this.runBoost || 0) - dtSec * 4.5);
		const runMul = !run ? 1 : shoes >= 2 ? 1.5 + this.runBoost : 1.8;
		// vitesse de marche réglable (option du portage, 1 = vitesse d'origine) ; la course agit de la même façon,
		// sur tous les déplacements (avant, arrière, de côté), comme un multiplicateur
		const mul = (st.walkSpeed > 0 ? st.walkSpeed : 1) * runMul * (this.flying ? 2 : 1);
		speed *= mul; strafe *= mul;
		// marche lente (on ne tombe pas au bord des kubes) : Maj comme l'original, ou Alt
		this.walking = this.gravity === 0 && !this.flying && (alt || shift);
		// nage : x2 avec les Palmes Kubéa, x3 avec les Palmes Kubéa Pro, x4 avec les Palmes Kubéa Or (jamais plus de souffle)
		const fins = +st.items.fins || 0;
		const slow = this.swimming ? 0.3 * (1 + Math.min(3, fins)) : this.walking ? 0.3 : 1;
		speed *= slow; strafe *= slow;
		if (this.power <= 0 && (speed !== 0 || strafe !== 0)) {
			if (!this._warnedPower) this.noEnergy();
			this._warnedPower = true;
			speed = strafe = 0;
		} else this._warnedPower = false;

		let fadeColor = null;
		if (this.fadeFX) {
			speed = strafe = 0;
			move = true;
			const f = this.fadeFX;
			if (!f.ended) {
				f.t += tmod * f.speed / 100;
				if (f.t > 1) {
					f.t = 1;
					f.ended = true;
					if (!f.hold) this.fadeFX = null;
					f.done();
				}
			}
			fadeColor = { col: f.col, t: f.t };
		}

		const zoneReady = this.store.isLoaded(Math.floor(this.px), Math.floor(this.py));
		if (zoneReady && !this.lock && !(this.fadeFX && this.fadeFX.ended)) {
			// plus de sous-pas quand on va vite (vitesse x10, course, vol) : on ne traverse jamais un mur
			const k = Math.ceil(tmod * 10 * Math.max(1, Math.hypot(speed, strafe) / 0.3, Math.abs(this.flyVZ || 0) / 0.3));
			const dt = tmod / k;
			for (let i = 0; i < k; i++) this.doMove(dt, speed, strafe);
		}
		if (this.gravity !== 0) move = true;
		this.jumpReq = false;
		this.stepUnderFeet();

		this.store.ensureAround(this.px, this.py, this.loadDist());

		// point de vue
		let targetZ = this.swimming ? (this.gravity < 0 ? 0.9 : 0.2) : 1.5;
		if (this.fadeFX) targetZ -= this.fadeFX.t * this.fadeFX.dz;
		if (this.viewZ !== targetZ) {
			const p = Math.pow(this.viewZ < targetZ ? 0.8 : 0.9, tmod);
			this.viewZ = this.viewZ * p + targetZ * (1 - p);
			if (Math.abs(this.viewZ - targetZ) < 0.01) this.viewZ = targetZ;
			move = true;
		}
		if (this.recalAngleZ && this.angleZ !== DEF_AZ && !dragging) {
			this.angleZ -= DEF_AZ;
			this.angleZ *= Math.pow(0.8, tmod);
			if (Math.abs(this.angleZ) < 0.0001) this.angleZ = 0;
			this.angleZ += DEF_AZ;
			move = true;
		}
		if (dragging) move = move || this._lastAngle !== this.angle || this._lastAZ !== this.angleZ;
		this._lastAngle = this.angle; this._lastAZ = this.angleZ;

		// caméra 0,44 kube derrière le joueur, comme le jeu d'origine (vue à 60°). Avec une vue large (option du portage), le grand angle
		// éloigne ce qui est proche : collé à un mur, on semblait en être loin. La caméra recule donc moins (rien ne change en vue d'origine,
		// ni les collisions) : 70° 0,36 ; 90° 0,21 ; 110° 0,05.
		const vf = this.renderer.vfov, back = !vf ? 0.44 : Math.max(0.05, Math.min(0.44, 0.44 - (vf - 60) * 0.0078));
		const cam = {
			x: this.px - Math.cos(this.angle) * back,
			y: this.py - Math.sin(this.angle) * back,
			// jamais sous la surface de la mer (z = 1) : en se noyant, on ne voit pas le dessous du monde
			z: Math.max(1.06, Math.min(this.pz > ZSIZE - 1.6 ? this.flyCeiling() + 2 : ZSIZE - 0.01, this.pz + this.viewZ)),
			angle: this.angle, angleZ: this.angleZ,
		};
		// tête collée à un plafond : les yeux (pz + 1,5) arrivent pile sous le kube du dessus, et avec la caméra un peu en arrière,
		// le plan proche entre dans ce kube : on voyait à travers le plafond. La caméra reste un peu sous le kube au-dessus
		// (colonne du joueur et colonne de la caméra) ; pas l'eau, qu'on traverse
		{
			const iz = Math.floor(cam.z + 0.12);
			const solid = (x, y) => { const b = this.store.get(Math.floor(x), Math.floor(y), iz); return b > 0 && b !== B.BWater; };
			if (iz > Math.floor(this.pz) && iz < ZSIZE && (solid(cam.x, cam.y) || solid(this.px, this.py)))
				cam.z = Math.max(this.pz + 0.2, Math.min(cam.z, iz - 0.12));
		}

		// sélection sous la souris
		const pickAt = build => {
			if (!this.mouse || !this.mouse.inside || dragging || this.fadeFX || this.lock) return null;
			const s = this.renderer.pick(cam, this.mouse.x, this.mouse.y, build);
			if (!s) return null;
			const dx = this.px - s.x - 0.5, dy = this.py - s.y - 0.5, dz = this.pz - s.z;
			const ix = Math.floor(this.px), iy = Math.floor(this.py), iz = Math.floor(this.pz);
			const own = s.x === ix && s.y === iy && (s.z === iz || s.z === iz + 1);
			if (Math.sqrt(dx * dx + dy * dy + dz * dz) > 6 || s.z === 0) return null;
			// faire une tour : la place à ses propres pieds est acceptée (voir underFeet), le kube y sera posé en sautant
			if (own && build && s.z === iz && !this.flying && !this.swimming && !this.get(s.x, s.y, s.z)) { s.under = true; return s; }
			return own ? null : s;
		};
		// mode construction : pas d'aperçu du kube à poser, seulement le kube sous le curseur
		this.select = pickAt(!!this.build && !this.clickMode);
		// mode construction : clic gauche = prendre le kube sous le curseur, même avec un kube en main ; clic droit = y poser le kube choisi
		// bouton gardé enfoncé : une action toutes les HOLD_EVERY ms, seulement le curseur sur le jeu
		let repeat = false;
		const h = this.hold;
		if (h && !this.mouseAct && !dragging && this.mouse && this.mouse.inside && performance.now() >= h.next) {
			h.started = true;
			h.next = performance.now() + HOLD_EVERY;
			if (h.act !== 'click') { this.mouseAct = h.act; repeat = true; }
			else {   // clic d'origine : le kube visé (ou la place où poser) est déjà dans this.select
				const st = this.state.stats, before = st.taken + st.placed;
				const t = this.select && !this.build ? this.get(this.select.x, this.select.y, this.select.z) : 0;
				if (!HOLD_SKIP.has(t)) this.click();
				if (this.select && st.taken + st.placed === before && !this.underReq) this.hold = null;
			}
		}
		if (this.mouseAct === 'pick') {
			this.mouseAct = null;
			const s = pickAt(false), id = s && this.get(s.x, s.y, s.z);
			if (id && this.ui.invList().includes(id)) this.selectBlock(id);
		}
		if (this.mouseAct) {
			const put = this.mouseAct === 'put', keep = this.build;
			this.mouseAct = null;
			if (put && !keep) {
				this.hold = null;
				this.ui.notice("Choisissez d'abord un kube (molette ou inventaire), puis clic droit pour le poser.");
			} else {
				if (!put) this.build = 0;
				this.select = pickAt(put);
				const st = this.state.stats, before = st.taken + st.placed;
				const t = this.select && !put ? this.get(this.select.x, this.select.y, this.select.z) : 0;
				// en continu, jamais de coffre, dolmen ou forum ouvert sans le vouloir
				if (!repeat || !HOLD_SKIP.has(t)) this.click();
				// rien de pris ni posé (énergie, zone interdite, inventaire plein...) : on arrête, sans répéter l'avertissement
				if (repeat && this.select && st.taken + st.placed === before && !this.underReq) this.hold = null;
				this.build = keep;
				this.select = pickAt(!!this.build && !this.clickMode);
			}
		}

		if (this.tap) {   // doigt levé sans avoir glissé
			const t = this.tap;
			this.tap = null;
			this.click(t.long);
			this.mouse = this.select = null;
		}

		this.updateSky();
		const sk = this.sky;
		if (sk.target) for (let i = 0; i < 3; i++) sk.col[i] += (sk.target[i] - sk.col[i]) * Math.min(1, dtSec * 2);
		sk.col2 = sk.col.map(v => v * 0.5);

		this.renderer.update(this.px, this.py, 8);
		let sel = null;
		// contrôles modernes, un kube en main, curseur sur un kube mirage (invisible, rien ne se dessine) : on montre le kube
		// à poser à côté, comme en mode classique. Les joueurs s'en servent pour repérer les îles mirages (« jumelles »)
		if (this.select && this.build && this.clickMode && this.renderer.blocks[this.select.id]?.kind === K_INVISIBLE) {
			const g = pickAt(true);
			if (g) sel = { x: g.x, y: g.y, z: g.z, id: this.build, ghost: true };
		} else if (this.select) {
			sel = this.build && !this.clickMode ? { x: this.select.x, y: this.select.y, z: this.select.z, id: this.build, ghost: true }
				: { x: this.select.x, y: this.select.y, z: this.select.z, id: this.select.id };
		}
		// en mouvement, l'original affichait une image deux fois plus petite et plus floue
		this.moving = move;
		if (this.rt) this.rt.sendPos(this.px, this.py, this.pz, ((this.angle % TAU) + TAU) % TAU, this.angleZ,
			(this.walking && !this.swimming ? 1 : 0) | (this.swimming ? 2 : 0) | (this.dying === 'water' ? 4 : 0) | (this.dying === 'lava' ? 8 : 0)
				| (!this.state.infinite && this.state.power <= 0 ? 16 : 0)    // 16 : plus d'énergie (gouttes de sueur)
				| (this.showPlayers && !this.vanish ? 0 : 32),                  // 32 : invisible pour les autres (« Joueurs » décoché, ou admin invisible)
			this.build && (this.state.inv[this.build] || 0) > 0 ? this.build : 0);   // plus de stock : la main est vide
		if (this.chat) this.chat.setZone(Math.floor(this.px / ZONE), Math.floor(this.py / ZONE));
		const avatars = this.showPlayers ? this.stepOthers(dtSec) : (this.stepOthers(dtSec), []);
		const particles = this.stepSweat(dtSec, avatars);
		const ripples = this.stepRipples(avatars);
		this._shot = { cam, opts: { time: this.time, sky: sk, select: null, fade: fadeColor, low: false, avatars, particles, ripples } };
		// mort (noyade, lave) : une fois l'image teintée, il ne reste que le ciel jusqu'au clic sur « Continuer »
		const skyOnly = !!(this.fadeFX && this.fadeFX.hold && this.fadeFX.ended);
		this.renderer.render(cam, { time: this.time, sky: sk, select: sel, fade: skyOnly ? null : fadeColor, low: move, avatars, particles, ripples, skyOnly });
		this.framesDrawn = (this.framesDrawn || 0) + 1;   // l'écran de chargement attend les premières images (jouer.js)
		this.updateNameTags();
		if (skyOnly) this.nameLayer.style.display = 'none';   // pseudos des autres joueurs masqués aussi

		this.ui.update(dtSec);
		if (this.touch) this.touch.update();
		this.updateTuto(dtSec);
		// compteur d'images : élément cherché une fois, texte et affichage écrits seulement s'ils changent
		const fpsEl = this._fpsEl === undefined ? (this._fpsEl = this.root.querySelector('#fps')) : this._fpsEl;
		if (fpsEl) {
			const show = !!this.showFPS, txt = show ? `${Math.round(this.fps)} i/s — ${Math.round(this.renderer.triCount / 1000)}k tri` : '';
			if (fpsEl._show !== show) { fpsEl._show = show; fpsEl.style.display = show ? '' : 'none'; }
			if (show && fpsEl._txt !== txt) { fpsEl._txt = txt; fpsEl.textContent = txt; }
		}
		this.saveTimer += dtSec;
		if (this.saveTimer > 3) { this.saveTimer = 0; this.save(); }
		this.rewardTimer = (this.rewardTimer || 0) + dtSec;
		if (this.rewardTimer > 0.5) { this.rewardTimer = 0; this.checkRewards(); }
		requestAnimationFrame(t => this.frame(t));
	}
}

export { KIND_LABELS };
