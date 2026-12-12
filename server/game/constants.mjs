// Règles fixes du jeu tenues par le serveur (mêmes valeurs que le jeu : src/js/save.js, src/js/look.js, src/js/game.js).

// ------------------------------------------------------------------ kubes
export const CHAT_PROX = 50;     // chat de proximité : les joueurs à 50 zones au plus de l'auteur (en x comme en y)
export const B_FIXED = 1;       // kube béton
export const B_WATER = 2;
export const B_LAVA = 54;       // Lave : la prendre sans Protection Kraft, c'est mourir (le jeu n'envoie jamais cette prise)
export const B_DOLMEN = 56;
export const B_INVISIBLE = 61;  // kube Mirage
export const B_MESSAGE = 70;    // kube Forum
export const B_TELEPORT = 71;
export const B_JUMP = 72;
export const B_CHEST = 73;
export const B_NOEL = 77;       // Kube de Noël (cadeaux semés par l'admin)

export const POWER = 10000;     // jauge d'énergie du jeu
export const ONLINE_SECONDS = 30;
export const PASS_MIN = 8;      // longueur minimale des nouveaux mots de passe (les anciens restent valables)

// ------------------------------------------------------------------ réglages modifiables dans l'admin (valeurs d'origine)
// Affichage : valeurs par défaut des joueurs qui n'ont pas fait leur propre choix (distance de vue et zoom : pour tous les non-admins).
export const GAME_DEFAULTS = {
	hd: false, players: true, names: true, mouse: false, fov: 0, viewdist: 96, zoom: '1',
	welcome: 300, bonus: 100, bonus5: 0, bonus5h: 2, energy: 125, chests: 40, megakubes: 30,
	// jetons : Dolmen posé (mégakube de Sombre) sans autre Dolmen dans les 5 x 5 zones autour ; Dolmen touché pour la 1re fois (pas les siens)
	dolmen_mk: 5, dolmen_touch: 1,
	// location : « nouveau joueur » sous rent_pts points de récompenses (rent_new_days jours d'avance, rent_new_zones zones au plus) ;
	// tout le monde : rent_max_days jours d'avance au plus (voir rentLimits, server/controllers/rent.mjs)
	rent_pts: 100, rent_new_days: 14, rent_new_zones: 3, rent_max_days: 365,
	// loyers en jetons (RENT_OFFERS : offre spéciale 2 semaines, une semaine, un mois, six mois), réglables dans l'admin
	rent_special: 20, rent_week: 25, rent_month: 90, rent_six: 500,
};
export const GAME_DISPLAY = ['hd', 'players', 'names', 'mouse', 'fov', 'viewdist', 'zoom'];

// ------------------------------------------------------------------ récompenses payées en jetons (mêmes que REWARDS dans src/js/save.js)
// [statistique, seuil, jetons, libellé], rangées par série, du palier le plus facile au plus difficile
export const REWARDS = [
	['discovered', 25, 20, 'Zones découvertes x25'], ['discovered', 250, 100, 'Zones découvertes x250'], ['discovered', 2500, 500, 'Zones découvertes x2500'], ['discovered', 25000, 1000, 'Zones découvertes x25000'],
	['found', 20, 50, 'Kubes découverts x20'], ['found', 40, 200, 'Kubes découverts x40'], ['found', 60, 400, 'Kubes découverts x60'], ['found', 75, 1000, 'Collection complète (75 kubes)'],
	['edits', 500, 20, 'Kubes pris/posés x500'], ['edits', 5000, 100, 'Kubes pris/posés x5000'], ['edits', 50000, 500, 'Kubes pris/posés x50000'], ['edits', 500000, 2000, 'Kubes pris/posés x500000'],
	['chests', 20, 100, 'Coffres ouverts x20'], ['chests', 500, 300, 'Coffres ouverts x500'], ['chests', 5000, 800, 'Coffres ouverts x5000'],
	['megakubes', 10, 200, 'Mégakubes transmutés x10'], ['megakubes', 250, 500, 'Mégakubes transmutés x250'], ['megakubes', 2500, 1000, 'Mégakubes transmutés x2500'],
	['photos', 10, 50, 'Photos enregistrées x10'],
	['rentDays', 100, 100, 'Jours de location x100'], ['rentDays', 1000, 300, 'Jours de location x1000'], ['rentDays', 10000, 800, 'Jours de location x10000'],
	['teleports', 100, 100, 'Téléportations x100'],
	['distance', 100000, 100, 'Kubes parcourus x100000'], ['distance', 1000000, 400, 'Kubes parcourus x1000000'], ['distance', 10000000, 1000, 'Kubes parcourus x10000000'],
	['playTime', 300, 100, 'Temps de jeu x300 minutes'], ['playTime', 3000, 400, 'Temps de jeu x3000 minutes'], ['playTime', 30000, 1000, 'Temps de jeu x30000 minutes'],
	['drowned', 100, 50, 'Morts par noyade x100'],
	['waters', 100, 100, 'Buveur : Eau Vitale bue x100'], ['waters', 1000, 400, 'Buveur : Eau Vitale bue x1000'], ['waters', 10000, 1000, 'Buveur : Eau Vitale bue x10000'],
	['posts', 20, 50, 'Messages au forum x20'], ['posts', 500, 200, 'Messages au forum x500'], ['posts', 2000, 500, 'Messages au forum x2000'],
	['sold', 1000, 100, 'Jetons gagnés en ventes x1000'], ['sold', 10000, 400, 'Jetons gagnés en ventes x10000'], ['sold', 50000, 1000, 'Jetons gagnés en ventes x50000'],
	['exiles', 1, 200, 'Exils x1'], ['exiles', 10, 1000, 'Exils x10'],
	['beton', 100, 100, 'Bâtisseur : kubes béton posés x100'],
];

// ------------------------------------------------------------------ couleur du pseudo dans le chat, débloquée par les points de récompenses
// 1 point pour 10 jetons d'une récompense obtenue (jetons prévus, pas ceux réglés par l'admin) ; [clé, points, couleur, nom].
// Pas de rouge ni de saumon (admins, morts), ni de bleu clair ou de lavande (salons, système, jeu de rôle). Or (avec un halo) et arc-en-ciel (le pseudo change de couleur) : des noms de classe au lieu d'une couleur. Arc-en-ciel : toutes les récompenses
export const rewardPts = tok => Math.floor((Number(tok) || 0) / 10);
export const REWARD_PTS_ALL = REWARDS.reduce((a, r) => a + rewardPts(r[2]), 0);
// ordre : le tour de la roue des couleurs (du vert au rose), puis l'or, puis toutes les couleurs à la fois (arc-en-ciel) ; la première
// n'est pas donnée (150 points), puis des écarts de plus en plus grands. Jaune par défaut
export const CHAT_COLORS = [
	['menthe', 150, '#8fd14f', 'Vert menthe'], ['turquoise', 250, '#3cc8d8', 'Turquoise'], ['bleu', 400, '#5b7cff', 'Bleu roi'],
	['violet', 600, '#b28cff', 'Violet'], ['rose', 800, '#ff8ad8', 'Rose'], ['or', 1100, 'gold', 'Or'],
	['arcenciel', REWARD_PTS_ALL, 'rainbow', 'Arc-en-ciel'],
];

// ------------------------------------------------------------------ boutique (mêmes prix que src/js/save.js) : objet -> { niveau: prix }
export const SHOP = {
	water: { 0: 15 }, dtc: { 0: 0 }, compass: { 0: 50, 2: 150, 3: 300, 4: 500 },   // Boussole : niveau 2 = positions passées, 3 = 3 repères, 4 = balise GPS (amis)
	bag: { 1: 100, 2: 500, 3: 1000, 4: 3000, 5: 8000, 6: 20000 },
	swimsuit: { 0: 200 }, fins: { 1: 150, 2: 450, 3: 1200 }, lava: { 0: 300 }, kwatch: { 0: 400 },
	camera: { 1: 130, 2: 200, 3: 400 }, baskets: { 1: 250, 2: 700, 3: 2000 }, beton: { 1: 200, 2: 600, 3: 1500, 4: 4000, 5: 10000 }, gloves: { 1: 800, 2: 4000, 3: 10000 },
	// Garde-robe (src/js/look.js) : Teinturier (couleurs du t-shirt, du pantalon, des cheveux), chapeaux, motifs de t-shirt
	dye: { 0: 300 },
	hat_cap: { 0: 150 }, hat_straw: { 0: 200 }, hat_beanie: { 0: 150 }, hat_hard: { 0: 300 }, hat_crown: { 0: 5000 },
	hat_propeller: { 0: 400 }, hat_viking: { 0: 600 }, hat_top: { 0: 800 }, hat_wizard: { 0: 1500 },
	pat_stripes: { 0: 200 }, pat_logo: { 0: 250 }, pat_check: { 0: 250 }, pat_tux: { 0: 1000 }, pat_kube: { 0: 250 },
};
export const shopHas = (id, lv) => Object.hasOwn(SHOP, id) && Object.hasOwn(SHOP[id], lv);

// ------------------------------------------------------------------ apparence des personnages (mêmes listes que src/js/look.js)
export const LOOK_HATS = { 1: 'hat_cap', 2: 'hat_straw', 3: 'hat_beanie', 4: 'hat_hard', 5: 'hat_crown', 6: 'hat_propeller', 7: 'hat_viking', 8: 'hat_top', 9: 'hat_wizard' };
export const LOOK_PATS = { 1: 'pat_stripes', 2: 'pat_logo', 3: 'pat_check', 4: 'pat_tux', 5: 'pat_kube' };
export const LOOK_COLORS = { s: 16, p: 10, h: 10, k: 6 };   // nombre de teintes : t-shirt, pantalon, cheveux, peau
export const LOOK_EQUIP = ['bag', 'baskets', 'gloves', 'kwatch', 'camera', 'swimsuit', 'fins', 'lava'];

// ------------------------------------------------------------------ Dématérialisateur Tri-Chromé (action dtc)
// DTC_FREE fois gratuites par jour (jour du joueur), puis une fois par prix de DTC_PAID, puis plus rien jusqu'au lendemain
export const DTC_FREE = 3;
export const DTC_PAID = [5, 10];

// ------------------------------------------------------------------ zones (mêmes règles que src/js/save.js)
// [zx, zy, kubes découverts nécessaires] (Shinsekai : 40)
export const START_ZONES = [[-25, 11, 0], [-1, -3, 0], [-2, 25, 0], [17, 7, 0], [66, 7, 40]];
export const RENT_OFFERS = { special: { days: 14, price: 20 }, week: { days: 7, price: 25 }, month: { months: 1, price: 90 }, six: { months: 6, price: 500 } };
// Exil (mégakube de 27 Téléports) : à EXILE_REACH zones au plus, sur chaque coordonnée, d'une zone louée ou publique (Twinpedia)
export const EXILE_REACH = 500;
export const RENT_REACH = 1;   // une nouvelle location se fait depuis la zone ou une des 8 autour, pas à distance
// zones « secrètes » des autres : envoyées seulement aux joueurs qui y ont des droits ou qui sont à SECRET_SEE zones au plus
export const SECRET_SEE = 3;

// ------------------------------------------------------------------ anti-triche (voir anticheat.mjs)
// contenu d'un Coffre, tiré par le serveur (mêmes chances que CHEST_LOOT de src/js/game.js) : Or 30, Caisse 20, Rubix 15, Ressort 15,
// Fragment de Dolmen 15, Forum 5
export const CHEST_LOOT = [[69, 30], [76, 20], [74, 15], [72, 15], [55, 15], [70, 5]];
export const TP_CHAIN = 600;   // kubes : quelques sauts de kube Téléport (96 au plus chacun) entre deux positions
export const REACH = 7;        // kubes entre les pieds du joueur et le centre de la case visée (le jeu sélectionne jusqu'à 6)
// annulation (touche U) : le jeu oublie le dernier kube à plus de 8 kubes au sol (src/js/game.js, doMove), en hauteur sans limite.
// Un demi-kube de marge : le pas fait entre deux images (U est lu avant le déplacement), position envoyée arrondie.
export const UNDO_REACH = 8.5;
// mégakube : kube -> [kube obtenu, nombre]
export const MEGAKUBES = { 55: [56, 3], 62: [66, 3], 69: [68, 3], 63: [67, 3], 64: [67, 3], 65: [67, 3], 67: [B_TELEPORT, 2], 68: [B_TELEPORT, 2], 76: [75, 1], 74: [75, 1] };
export const ENERGY_SLACK = 10;      // marge (décalages réseau, annulations)
export const GLOVES_BONUS = 25;      // Gants de terrassier : actions en plus par jour et par niveau
export const BETON_DAILY = { 1: 3, 2: 6, 3: 10, 4: 15, 5: 25 };   // Bétonneuse Boch : kubes béton rendus chaque jour selon le niveau
// kubes rachetés par la boutique, valeurs d'origine (jetons par kube) ; modifiables dans l'admin
// (liste et non objet : l'ordre d'affichage est celui-ci, un objet à clés numériques serait trié)
export const RARE_SELL_LIST = [[75, 1200], [71, 800], [68, 200], [70, 150], [67, 50], [74, 40], [66, 40], [56, 40]];
export const RARE_SELL = Object.fromEntries(RARE_SELL_LIST);
export const SELL_DAY_CAP = 1500;    // jetons gagnés par jour en vendant des kubes
export const WALK = 6;               // kubes / s (0,15 par image à 40 images/s)
export const RUN = { 0: 1, 1: 2, 2: 3, 3: 4 };   // Baskets Konverse / Kuma Turbo / Kuma Éclair
export const RATE_MAX = 100;         // modifications par fenêtre de 10 s (clic gardé enfoncé : 4,5 / s ; clics rapides : jusqu'à 8-10 / s)
export const MOVE_CARRY = 12;        // kubes de marge (retards du réseau) pour la position annoncée avec un kube posé ou pris
export const MOVE_BANK = 5;          // secondes de déplacement d'avance au plus
export const MOVE_DEBT = 3;          // kubes : petits écarts, remboursés sur la suite
export const SWIM_MAX = 32;
export const AIR_POLLS = 3;
export const AIR_LEAP = 3;           // secondes
export const CHEAT_WEIGHT = { vitesse: 3, vol: 4, plafond: 5, portee: 2, cadence: 2, energie: 1, kofre: 3, megakube: 3, depart: 3, sauvegarde: 2, nage: 3, flottant: 2, beton: 2, mur: 3 };
// kubes des filons (Améthyste, Émeraude, Rubis, Saphir, Or, Fragment de Dolmen), cachés dans ce que reçoit le jeu
export const VEIN_KUBES = new Set([62, 63, 64, 65, 69, 55]);
// le Coffre et le Dolmen ne se ramassent jamais (ils s'activent) : hors collection, qui compte donc 75 kubes
export const NOT_COLLECTABLE = [56, 73];
export const COLLECTION = 75;

// ------------------------------------------------------------------ cadeaux semés par l'admin (Kubes de Noël)
export const GIFT_LAVA = 54, GIFT_RMAX = 100, GIFT_NMAX = 3000, GIFT_KEEP = 20000;
