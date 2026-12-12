// Vision des joueurs : la part du monde que le serveur leur envoie. Partagé par le jeu (zones.js) et le serveur (game/vision.mjs).
//
// Le monde en ligne arrive par tuiles de TILE x TILE colonnes (toute la hauteur, 32 kubes). Un joueur ne reçoit que les tuiles
// dont le point le plus proche est à moins de sa distance de vue (+ VIS_PAD) de sa position, celle que le serveur accepte : ce
// qu'il n'a pas reçu, aucun programme ne peut l'afficher. Un admin (hors test anti-triche) reçoit tout.
// Une grande zone (256 x 256) compte 16 x 16 tuiles ; numéro d'une tuile dans sa grande zone : (tx & 15) | (ty & 15) << 4.

export const TILE = 16;
export const TILE_BITS = 4;
export const VIS_PAD = 6;   // kubes de plus que la distance de vue (le brouillard est opaque avant elle : rien ne manque à l'écran)

// distance horizontale entre (x, y) et le point le plus proche de la tuile (tx, ty) ; 0 dessus
export function tileDist(tx, ty, x, y) {
	const x0 = tx * TILE, y0 = ty * TILE;
	const dx = x < x0 ? x0 - x : x > x0 + TILE ? x - x0 - TILE : 0;
	const dy = y < y0 ? y0 - y : y > y0 + TILE ? y - y0 - TILE : 0;
	return Math.sqrt(dx * dx + dy * dy);
}

// tuiles à moins de d de (x, y) : fn(tx, ty, distance)
export function forTilesWithin(x, y, d, fn) {
	const t0x = Math.floor((x - d) / TILE), t1x = Math.floor((x + d) / TILE);
	const t0y = Math.floor((y - d) / TILE), t1y = Math.floor((y + d) / TILE);
	for (let ty = t0y; ty <= t1y; ty++)
		for (let tx = t0x; tx <= t1x; tx++) {
			const dist = tileDist(tx, ty, x, y);
			if (dist <= d) fn(tx, ty, dist);
		}
}

// « bug » du jeu Flash, gardé (demande des joueurs) : à travers un kube transparent (verre teinté : pierres précieuses, Ombre,
// Lumière, Brouillard), on voit un peu plus loin que le brouillard (renderer.js, render). Le serveur ne sait pas ce que
// le joueur regarde : la vision de tous compte ces kubes en plus.
export const GLASS_BONUS = 8;   // avec VIS_PAD : le brouillard du verre finit à 96 + 6 + 8 = 110 kubes, ~20 de plus que les 90 habituels

// rayon de vision d'un joueur pour une distance de vue réglée (96 : Normale), vue à travers le verre comprise
export const visRadius = viewDist => viewDist + VIS_PAD + GLASS_BONUS;
