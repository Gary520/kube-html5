// Rendu WebGL2 des kubes — inspiré de Render3D.hx (Motion Twin, CC BY-NC-SA 4.0)
import { K_SOLID, K_ALPHA, K_SPECIAL, K_INVISIBLE, NAMES, B } from './blocks.js';
import { ZSIZE } from './worldgen.js';
import { lookParts } from './look.js';
import { GLASS_BONUS, VIS_PAD } from './vision.js';

const CH = 32;            // taille d'un tronçon (colonnes)
const CHBITS = 5;
const GLOW_R = 9, LAVA_LEVEL = 8, LIGHT_LEVEL = 10;   // lumière des kubes : portée (en kubes) de la lave et des kubes Lumière

// ------------------------------------------------------------------ matrices
function invert(m) {
	const a = m, inv = new Float64Array(16);
	inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
	inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
	inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
	inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
	inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
	inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
	inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
	inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
	inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
	inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
	inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
	inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
	inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
	inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
	inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
	inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
	let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
	det = 1 / det;
	for (let i = 0; i < 16; i++) inv[i] *= det;
	return inv;
}

// ------------------------------------------------------------------ faces
// [dx,dy,dz, coins (x,y,z,u,v) x4, type d'ombrage (0 haut,1 bas,2 X,3 Y)]
// coordonnées de texture du Flash (Render3D.addQuad, textures tournées de 180° au chargement par Level.load) : sur nos images
// non tournées, u = 1 - (y sur les faces X, x sur les faces Y, le dessus et le dessous), v = 1 - (z sur les côtés, y dessus et
// dessous). Les faces opposées ont la même correspondance, comme dans le Flash : sur deux côtés, l'image se voit en miroir.
// Avant le 2026-12-11, le côté -X, le côté +Y, le dessus et le dessous étaient retournés par rapport au Flash (le « ? » des coffres
// en miroir).
const FACES = [
	{ n: [1, 0, 0], s: 2, c: [[1, 0, 0, 1, 1], [1, 1, 0, 0, 1], [1, 1, 1, 0, 0], [1, 0, 1, 1, 0]] },
	{ n: [-1, 0, 0], s: 2, c: [[0, 0, 0, 1, 1], [0, 0, 1, 1, 0], [0, 1, 1, 0, 0], [0, 1, 0, 0, 1]] },
	{ n: [0, 1, 0], s: 3, c: [[0, 1, 0, 1, 1], [0, 1, 1, 1, 0], [1, 1, 1, 0, 0], [1, 1, 0, 0, 1]] },
	{ n: [0, -1, 0], s: 3, c: [[0, 0, 0, 1, 1], [1, 0, 0, 0, 1], [1, 0, 1, 0, 0], [0, 0, 1, 1, 0]] },
	{ n: [0, 0, 1], s: 0, c: [[0, 0, 1, 1, 1], [1, 0, 1, 0, 1], [1, 1, 1, 0, 0], [0, 1, 1, 1, 0]] },
	{ n: [0, 0, -1], s: 1, c: [[0, 0, 0, 1, 1], [0, 1, 0, 1, 0], [1, 1, 0, 0, 0], [1, 0, 0, 0, 1]] },
];
for (const F of FACES) F.t = [0, 1, 2].filter(a => F.n[a] === 0);   // les deux axes dans le plan de la face

// rayons X (admin) : opacité du sol des îles, qui laisse voir ce qu'il y a dedans
const XRAY_ALPHA = 0.22;
// rayons X : les seuls kubes encore dessinés (tout le reste est du terrain : sol, eau, feuillages, herbes, buissons, bois...)
const XRAY_KEEP = new Set(['BFruit', 'BDolpart', 'BDolmen', 'BKoala', 'BAmethyste', 'BEmeraude', 'BRubis', 'BSaphir', 'BShade', 'BLight',
	'BGold', 'BMessage', 'BTeleport', 'BJump', 'BChest', 'BMulticol', 'BMTwin', 'BCrate', 'BNoel'].map(n => B[n]));

class Buf {
	constructor(n = 4096) { this.a = new Uint8Array(n); this.n = 0; }
	// sommet de 12 octets : x, y, z, tuile | drapeaux, ombrage, matériau, occlusion | lumière de la lave, des kubes Lumière, -, -
	push(a, b, c, d, e, f, g = 0, h = 255, i = 0, j = 0) {
		if (this.n + 12 > this.a.length) { const t = new Uint8Array(this.a.length * 2); t.set(this.a); this.a = t; }
		const o = this.n, A = this.a;
		A[o] = a; A[o + 1] = b; A[o + 2] = c; A[o + 3] = d; A[o + 4] = e; A[o + 5] = f; A[o + 6] = g; A[o + 7] = h; A[o + 8] = i; A[o + 9] = j;
		this.n += 12;
	}
}

// ------------------------------------------------------------------ shaders
const SKY_GLSL = `
uniform vec3 uSkyCol; uniform vec3 uSkyCol2; uniform float uSkyDy; uniform vec2 uView;
vec3 sky() {
	float h = clamp(1.0 - (gl_FragCoord.y / uView.y) * 0.5 - uSkyDy, 0.0, 1.0);
	return h < 0.4 ? uSkyCol2 * (1.0 - h * 2.5) + uSkyCol * h * 2.5 : uSkyCol * (1.0 - (h - 0.4) * 1.667) + vec3(1.0) * ((h - 0.4) * 1.667);
}`;

// feuillages et herbes qui ondulent (lunettes « shaders ») : même décalage pour l'image et pour la carte d'ombre
const WAVE_GLSL = `
vec3 wave(vec3 lp, float t) {
	float gust = 0.75 + 0.25 * sin(t * 0.4 + lp.x * 0.05 + lp.y * 0.07);   // rafales lentes
	return vec3(sin(t * 1.9 + lp.x * 0.9 + lp.z * 0.7 + lp.y * 0.3), cos(t * 1.5 + lp.y * 0.8 + lp.z * 0.5), sin(t * 2.3 + lp.x * 0.6 + lp.y * 0.6) * 0.4) * 0.06 * gust;
}`;
const VS = `#version 300 es
layout(location=0) in uvec4 aPos;   // x, y, z, tile
layout(location=1) in uvec4 aInfo;  // flags, shade, -, -
layout(location=2) in uvec2 aGlow;  // lumière reçue de la lave, des kubes Lumière (0..255)
uniform mat4 uProj; uniform vec3 uOrigin; uniform vec3 uEye; uniform int uLux; uniform float uTime; uniform vec3 uEyeW;
out vec2 vUV; flat out uint vTile; flat out uint vFlags; out float vShade; out float vDist; out vec3 vPos; flat out uint vMat; out float vAO; out vec2 vGlow;
${WAVE_GLSL}
void main() {
	vec3 p = vec3(aPos.xyz) + uOrigin;
	if (uLux != 0 && (aInfo.z & 16u) != 0u && (aInfo.x & 32u) == 0u) p += wave(p + uEyeW, uTime);   // 32 : coin tenu par un kube fixe
	gl_Position = uProj * vec4(p, 1.0);
	vUV = vec2(float(aInfo.x & 1u), float((aInfo.x >> 1) & 1u));
	vTile = aPos.w; vFlags = aInfo.x; vShade = float(aInfo.y) / 200.0;
	vDist = length(p - uEye); vPos = p; vMat = aInfo.z; vAO = float(aInfo.w) / 255.0; vGlow = vec2(aGlow) / 255.0;
}`;

const FS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uTex; uniform float uTime; uniform float uBright; uniform float uAlpha; uniform float uFogD2; uniform int uMaxLod;
uniform vec4 uSpecial[8]; uniform float uSpecialMult[8]; uniform int uMode;
uniform int uLux; uniform highp sampler2DShadow uShadow; uniform mat4 uLPV; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb;
uniform float uShadowTexel; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uEyeW; uniform float uExp; uniform float uNight;
uniform int uSandTile;
uniform vec4 uRip[8];   // ronds dans l'eau (nage, plongeon) : position par rapport à la caméra, âge en s (< 0 : aucun)
uniform float uRipA[8]; // ... et leur force
${SKY_GLSL}
in vec2 vUV; flat in uint vTile; flat in uint vFlags; in float vShade; in float vDist; in vec3 vPos; flat in uint vMat; in float vAO; in vec2 vGlow;
out vec4 outColor;
const vec3 NORMALS[6] = vec3[6](vec3(1, 0, 0), vec3(-1, 0, 0), vec3(0, 1, 0), vec3(0, -1, 0), vec3(0, 0, 1), vec3(0, 0, -1));
// ombre du soleil : carte d'ombre vue du soleil, 8 lectures filtrées (bords doux), fondue au bout de la zone couverte
float sunShadow(vec3 P) {
	vec4 l = uLPV * vec4(P, 1.0);
	vec3 s = l.xyz * 0.5 + 0.5;
	vec2 e = min(s.xy, 1.0 - s.xy);
	if (e.x < 0.0 || e.y < 0.0) return 1.0;
	float edge = smoothstep(0.0, 0.08, min(e.x, e.y));
	float sum = 0.0;
	const vec2 PO[8] = vec2[8](vec2(-0.94, -0.4), vec2(0.95, -0.77), vec2(-0.09, -0.93), vec2(0.34, 0.29),
		vec2(-0.92, 0.46), vec2(0.54, 0.91), vec2(-0.44, -0.07), vec2(0.13, 0.73));
	for (int i = 0; i < 8; i++) sum += texture(uShadow, vec3(s.xy + PO[i] * uShadowTexel * 1.6, s.z - 0.0012));
	return mix(1.0, sum / 8.0, edge);
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 skyDir(vec3 d) {
	float h = clamp(d.z, -0.2, 1.0);
	vec3 c = mix(uSkyHor, uSkyTop, smoothstep(-0.02, 0.4, h));
	float sd = max(dot(d, uSun), 0.0);
	return c + uSunCol * (pow(sd, 12.0) * (0.25 - uNight * 0.2) + pow(sd, 400.0 + uNight * 1200.0) * (3.0 + uNight * 6.0));
}
// bruit lisse pour le fond marin, fixé au monde : uEyeW = position de la caméra modulo 4096, donc le motif doit se répéter
// tous les 4096 kubes (cellules de 16 kubes, 256 cellules) pour ne pas sauter quand la caméra passe ce multiple
float hash2(vec2 i) { i = mod(i, 256.0); return fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// faux fond marin sous l'océan de base (rien n'existe sous la couche 0) : le regard traverse la surface, plié par les vagues
// (réfraction), jusqu'à un fond de sable (texture du kube Désert). Sa profondeur suit la distance à la côte, mais de façon
// irrégulière comme un vrai fond : bancs de sable qui avancent au large, creux qui plongent près du bord, taches d'herbiers.
// vis : part de la lumière du fond qui remonte jusqu'à l'œil (1 = fond bien visible, 0 = perdu dans le bleu)
vec3 seabed(vec3 wn, float deep, float sh, out float vis) {
	vec3 dir = normalize(vPos);
	vec3 rd = refract(dir, wn, 0.75);
	if (rd.z > -0.01) rd = dir;
	vec2 w = (vPos.xy + uEyeW.xy) / 16.0;   // en cellules de 16 kubes
	float big = vnoise(w) * 0.65 + vnoise(w * 4.0) * 0.35;          // bancs et fosses (dizaines de kubes)
	float small = vnoise(w * 16.0 + 3.7);                           // bosses de quelques kubes
	float d = 0.3 + 6.0 * pow(deep, 1.6) * mix(0.25, 2.0, big) + 1.2 * smoothstep(0.55, 0.95, small) * (0.3 + deep);
	float t = d / max(-rd.z, 0.08);
	vec2 hp = vPos.xy + uEyeW.xy + rd.xy * t;
	vec2 g = hp * 16.0;   // niveau de détail, comme pour les kubes
	float rho = max(length(dFdx(g)), length(dFdy(g)));
	int lod = clamp(int(floor(log2(max(rho, 1.0)))), 0, uMaxLod);
	int ts = 16 >> lod;
	ivec2 tl = ivec2(uSandTile % 16 * ts, uSandTile / 16 * ts);
	vec3 sand = pow(texelFetch(uTex, tl + clamp(ivec2(fract(hp) * float(ts)), ivec2(0), ivec2(ts - 1)), lod).rgb, vec3(2.2));
	// herbiers : taches sombres et verdâtres ; le sable n'a pas partout la même teinte
	vec2 hw = hp / 16.0;
	float grass = smoothstep(0.58, 0.78, vnoise(hw * 3.0 + 11.3) * 0.7 + vnoise(hw * 12.0 + 5.1) * 0.3);
	sand *= mix(0.8, 1.05, vnoise(hw * 6.0 + 2.9)) * vec3(0.85, 0.93, 1.0);
	sand = mix(sand, vec3(0.05, 0.09, 0.04), grass * 0.8);
	vec3 lit = sand * (uAmb * 0.9 + uSunCol * max(uSun.z, 0.0) * sh * 0.7) * (1.0 - 0.7 * uNight);
	vec3 T = exp(-t * vec3(0.3, 0.12, 0.08));   // trajet dans l'eau : le rouge s'éteint d'abord
	vis = dot(T, vec3(0.3, 0.4, 0.3));
	return lit * T;
}
vec3 lux(vec4 tex) {
	vec3 N = NORMALS[min(vMat & 7u, 5u)];
	vec3 V = normalize(-vPos);
	vec3 alb = pow(tex.rgb, vec3(2.2));
	bool leaf = (vMat & 16u) != 0u, water = (vMat & 8u) != 0u, lava = (vMat & 32u) != 0u;
	// lave : les couleurs exactes de sa texture d'origine, qui brille d'elle-même (ni ombre, ni soleil, ni réglage de l'exposition :
	// passée par l'éclairage, elle tournait au rouge vif de jour) ; la nuit, à peine plus claire. Halo : FX_FS ; lumière autour : vGlow
	if (lava) return min(tex.rgb * (1.0 + uNight * 0.12), vec3(1.0));
	float ndl = dot(N, uSun);
	float sh = (ndl > 0.0 || leaf) ? sunShadow(vPos + N * 0.04 + uSun * 0.02) : 0.0;
	// ombrage d'origine (faces et dessous des surplombs) gardé comme occlusion de la lumière du ciel
	float ao = smoothstep(0.0, 1.0, vAO);
	float occ = clamp(vShade * 1.15, 0.25, 1.0) * mix(0.3, 1.0, ao);
	vec3 light = uAmb * (0.55 + 0.45 * N.z) * occ + uSunCol * max(ndl, 0.0) * sh * mix(0.65, 1.0, ao);
	if (leaf) light += uSunCol * 0.18 * sh * (0.4 + 0.6 * max(dot(-V, uSun), 0.0));   // lumière à travers les feuilles
	// lumière des kubes : la lave (orange) et les kubes Lumière (blanc chaud) éclairent ce qui les entoure, plus fort près d'eux
	vec2 gl2 = vGlow * vGlow;
	// de jour, sur une face en plein soleil, le soleil l'emporte : la lumière des kubes y est bien plus faible ; à l'ombre
	// (et la nuit) elle reste entière, sinon les creux à côté de la lave restent noirs en pleine journée
	float sunlit = clamp(max(ndl, 0.0) * sh * 2.5, 0.0, 1.0) * (1.0 - uNight);
	light += (vec3(1.0, 0.55, 0.2) * gl2.x * 2.4 + vec3(1.0, 0.86, 0.62) * gl2.y * 2.0) * mix(0.6, 1.0, ao) * (1.0 - 0.75 * sunlit);
	vec3 col = alb * light;
	if ((vMat & 64u) != 0u) col = mix(col, alb * 1.6, uNight);   // Lumière : brille la nuit (l'or ne brille plus, choix du 2026-12-05)
	if (water && N.z > 0.5) {
		// petites vagues, reflet du ciel selon l'angle (Fresnel) et reflet du soleil
		vec2 q = (vPos.xy + uEyeW.xy) * 1.4;
		float t = uTime;
		// somme de vagues dans des directions différentes (pas de motif régulier)
		vec2 g = vec2(0.0);
		const vec3 WV[5] = vec3[5](vec3(0.83, 0.55, 1.1), vec3(-0.6, 0.8, 1.7), vec3(0.2, -0.98, 2.6), vec3(-0.95, -0.3, 3.9), vec3(0.7, -0.71, 5.3));
		for (int i = 0; i < 5; i++) {
			float k = WV[i].z, ph = dot(WV[i].xy, q) * k + t * sqrt(k) * 1.6 + float(i) * 1.7;
			g += WV[i].xy * cos(ph) * (0.11 / k);
		}
		g *= 1.0 / (1.0 + vDist * 0.09);   // au loin les vagues sont plus fines qu'un pixel : sans ça, bandes claires
		// ronds dans l'eau autour des nageurs et là où quelqu'un tombe : anneaux qui s'élargissent (1,7 kube/s) et s'effacent ;
		// ils penchent la surface comme les vagues, et chaque vague a un côté éclairé et un côté dans l'ombre (vue d'en haut, l'eau
		// reflète trop peu pour que la pente seule se voie)
		vec2 gr = vec2(0.0);
		for (int i = 0; i < 8; i++) {
			vec4 rp = uRip[i];
			if (rp.w < 0.0 || abs(vPos.z - rp.z) > 1.2) continue;
			vec2 dv = vPos.xy - rp.xy;
			float r = length(dv), front = rp.w * 1.7, a = uRipA[i] * exp(-rp.w * 0.7);
			float ring = exp(-(r - front) * (r - front) * 2.5) * a / (1.0 + r * 0.25);
			gr += dv / max(r, 0.001) * sin((r - front) * 8.0) * ring * 0.45;
		}
		g += gr;
		vec3 wn = normalize(vec3(g, 1.0));
		vec3 R = reflect(-V, wn);
		R.z = abs(R.z);
		float fr = 0.02 + 0.98 * pow(1.0 - max(dot(wn, V), 0.0), 5.0);
		vec3 refl = skyDir(normalize(R));
		// la texture d'origine de l'eau reste la surface : éclairée comme le reste, le ciel et le soleil s'y reflètent
		// PAR-DESSUS (ajoutés, plus forts en angle rasant) au lieu de la recouvrir (sinon on croit voir un fond sous une vitre)
		col = alb * (uAmb * 1.1 + uSunCol * max(ndl, 0.0) * sh * 0.55) * (1.0 - 0.8 * uNight);   // la nuit, l'eau devient sombre
		// océan de base : vAO = distance à la côte (0 sur la côte, 1 à 8 kubes et plus). En pleine mer l'eau paraît profonde :
		// plus sombre et plus bleue, la texture d'origine gardée ; près des côtes, elle reste comme avant
		if ((vMat & 128u) != 0u) {
			col *= mix(vec3(1.0), vec3(0.5, 0.66, 0.92), smoothstep(0.15, 1.0, vAO));
			// fond de sable vu à travers l'eau ; la texture de l'eau reste par-dessus (de moins en moins transparente vers le large)
			float vis;
			vec3 bed = seabed(wn, vAO, sh, vis);
			// de jour, plus discret au bord des îles (le fond y est presque à la surface) ; la nuit, bien visible partout
			col = mix(col, bed, vis * mix(0.3 + 0.4 * smoothstep(0.1, 0.8, vAO), 0.7, uNight));
		}
		vec2 ld = length(uSun.xy) > 0.05 ? normalize(uSun.xy) : vec2(0.6, 0.8);
		col *= 1.0 + clamp(dot(gr, ld) * 2.0, -0.5, 0.5);
		col += refl * clamp(fr * 0.45, 0.0, 0.3);
		// reflet du soleil. Soleil bas (crépuscule) : bande étroite, de la couleur du soleil, faite de petites étincelles (vaguelettes
		// fines ajoutées pour ce reflet seulement) au lieu d'une large tache blanche en barres ; soleil haut (jour) et lune : comme avant
		float low = 1.0 - smoothstep(0.1, 0.45, uSun.z);
		vec2 qs = (vPos.xy + uEyeW.xy) * 3.0;
		vec2 ns = vec2(vnoise(qs + t * 0.9), vnoise(qs.yx * 1.3 - t * 0.8 + 7.1)) + vec2(vnoise(qs * 2.7 - t * 1.4 + 3.3), vnoise(qs.yx * 3.1 + t * 1.2)) * 0.6;
		vec2 gs = g + (ns - 0.8) * 0.16 * low / (1.0 + vDist * 0.04);
		vec3 Rs = reflect(-V, normalize(vec3(gs, 1.0)));
		col += uSunCol * mix(vec3(1.0), vec3(1.0, 0.8, 0.6), low) * pow(max(dot(Rs, uSun), 0.0), mix(300.0, 900.0, low)) * mix(6.0, 1.3, low) * sh;
	}
	col = aces(col * uExp);
	return pow(col, vec3(1.0 / 2.2));
}
void main() {
	float fog = clamp(1.0 - (vDist * vDist) / uFogD2, 0.0, 1.0);
	if (uMode == 1) {
		// kube spécial : verre teinté
		vec4 c = uSpecial[vTile];
		float m = uSpecialMult[vTile];
		outColor = vec4(c.rgb * c.a * (vShade + uBright) * m * fog, c.a * fog);
		return;
	}
	if (uMode == 2) {
		// kube Mirage vu à travers un kube spécial (« jumelles », voir render) : un ciel voilé, ombré selon la face
		if ((vFlags & 16u) == 0u) discard;
		vec3 sc = uLux != 0 ? pow(aces(skyDir(normalize(vPos)) * uExp), vec3(1.0 / 2.2)) : sky();
		outColor = vec4(mix(sc, vec3(0.55), 0.4) * (0.55 + 0.45 * vShade), 1.0);
		return;
	}
	if ((vFlags & 16u) != 0u) {
		// kube Mirage : la couleur du ciel. Avec la Montre Kwatch, le ciel est repeint par la passe finale (FX_FS) :
		// alpha 0 = « c'est du ciel », elle y mettra le même ciel, les nuages et les étoiles. Dessous, la couleur reste celle
		// du vrai ciel à cet endroit (sky()) : le halo de FX_FS lit cette image, et avec une autre couleur l'île mirage s'y
		// voyait (rectangle voilé)
		outColor = vec4(sky(), uLux != 0 ? 0.0 : 1.0);
		return;
	}
	vec2 uv = vUV;
	uint anim = (vFlags >> 2) & 3u;
	if (anim != 0u) {
		float speed = anim == 1u ? 48.0 : 28.0;
		// défilement par pas d'un pixel, comme Level.hx : int(vitesse * t / 16) lignes (eau 3 px/s, lave 1,75 px/s).
		// Le jeu d'origine tournait ses textures de 180° : le décalage se soustrait ici, et le flot descend le long des faces.
		uv.y = fract(uv.y - floor(uTime * speed / 16.0) / 16.0);
	}
	// niveau de détail : une version réduite de la texture quand un kube lointain ne couvre que quelques pixels
	// (sans cela, les textures scintillent au loin et en mouvement)
	vec2 g = vUV * 16.0;
	float rho = max(length(dFdx(g)), length(dFdy(g)));
	int lod = clamp(int(floor(log2(max(rho, 1.0)))), 0, uMaxLod);
	int ts = 16 >> lod;
	ivec2 t = ivec2(int(vTile % 16u) * ts, int(vTile / 16u) * ts);
	ivec2 px = t + clamp(ivec2(uv * float(ts)), ivec2(0), ivec2(ts - 1));
	vec4 tex = texelFetch(uTex, px, lod);
	if (tex.a < 0.5) discard;
	vec3 col = uLux != 0 ? lux(tex) + uBright * 0.3 : tex.rgb * (vShade + uBright);   // uBright : kube sélectionné, plus clair
	// brouillard : vers la couleur du ciel. Avec la Montre Kwatch, celle de son ciel sans nuages ; la passe finale (FX_FS)
	// y ajoute les nuages, dans la même proportion, sur ce qui est presque effacé (une île au-delà de la vue ne doit pas
	// rester une tache sans nuages dans le ciel)
	vec3 fogc = uLux != 0 ? pow(aces(skyDir(normalize(vPos)) * uExp), vec3(1.0 / 2.2)) : sky();
	outColor = vec4(mix(fogc, col, fog), uAlpha);
}`;

const SHADOW_VS = `#version 300 es
layout(location=0) in uvec4 aPos;
layout(location=1) in uvec4 aInfo;
uniform mat4 uLPV; uniform vec3 uOrigin; uniform float uTime; uniform vec3 uEyeW;
out vec2 vUV; flat out uint vTile; flat out uint vFl;
${WAVE_GLSL}
void main() {
	vec3 p = vec3(aPos.xyz) + uOrigin;
	if ((aInfo.z & 16u) != 0u && (aInfo.x & 32u) == 0u) p += wave(p + uEyeW, uTime);
	gl_Position = uLPV * vec4(p, 1.0);
	vUV = vec2(float(aInfo.x & 1u), float((aInfo.x >> 1) & 1u)); vTile = aPos.w; vFl = aInfo.x;
}`;
const SHADOW_FS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uTex; uniform int uAlphaTest;
in vec2 vUV; flat in uint vTile; flat in uint vFl;
out vec4 outColor;
void main() {
	if ((vFl & 16u) != 0u) discard;   // kube Mirage : invisible, pas d'ombre
	if (uAlphaTest != 0) {
		ivec2 t = ivec2(int(vTile % 16u) * 16, int(vTile / 16u) * 16);
		if (texelFetch(uTex, t + clamp(ivec2(vUV * 16.0), ivec2(0), ivec2(15)), 0).a < 0.5) discard;
	}
	outColor = vec4(1.0);
}`;
const QUAD_VS = `#version 300 es
layout(location=0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
// un niveau réduit de l'atlas (_atlasMips) : moyenne de 4 pixels, en nombres entiers
const MIP_FS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uTex;
out vec4 outColor;
void main() {
	ivec2 p = ivec2(gl_FragCoord.xy) * 2;
	ivec3 c = ivec3(0); int a = 0;
	for (int k = 0; k < 4; k++) {
		ivec4 s = ivec4(texelFetch(uTex, p + ivec2(k & 1, k >> 1), 0) * 255.0 + 0.5);
		c += s.rgb * s.a; a += s.a;
	}
	outColor = vec4(vec3(a > 0 ? c / a : ivec3(0)), float(a / 4)) / 255.0;
}`;
const SKY_FS = `#version 300 es
precision highp float;
${SKY_GLSL}
out vec4 outColor;
void main() { outColor = vec4(sky(), 1.0); }`;
// recopie du tampon basse résolution avec le flou de Kube.hx (BlurFilter)
const BLIT_FS = `#version 300 es
precision highp float;
// Kube.hx : l'image (400x300, ou 200x150 en mouvement) est agrandie SANS lissage,
// puis floutée par un BlurFilter dont la force est exprimée en pixels d'écran d'origine
uniform sampler2D uSrc; uniform vec2 uCanvas; uniform vec2 uSize; uniform vec2 uSigma; uniform float uPix;
out vec4 outColor;
vec3 tap(vec2 frag) {
	vec2 uv = clamp(frag / uCanvas, 0.0, 0.9999);
	return texelFetch(uSrc, ivec2(uv * uSize), 0).rgb;
}
void main() {
	if (uSigma.x <= 0.0 && uSigma.y <= 0.0) { outColor = vec4(tap(gl_FragCoord.xy), 1.0); return; }
	vec3 c = vec3(0.0); float tw = 0.0;
	for (int i = -3; i <= 3; i++)
		for (int j = -2; j <= 2; j++) {
			float wx = uSigma.x > 0.0 ? exp(-float(i * i) / (2.0 * uSigma.x * uSigma.x)) : (i == 0 ? 1.0 : 0.0);
			float wy = uSigma.y > 0.0 ? exp(-float(j * j) / (2.0 * uSigma.y * uSigma.y)) : (j == 0 ? 1.0 : 0.0);
			float w = wx * wy;
			if (w < 0.001) continue;
			c += tap(gl_FragCoord.xy + vec2(float(i), float(j)) * uPix) * w;
			tw += w;
		}
	outColor = vec4(c / tw, 1.0);
}`;
// Lunettes (objets de la boutique) : finition des lunettes « shaders » entre l'image du monde et la recopie à l'écran
// (ciel, nuages, rayons, halo). Entrées : couleur et profondeur du tampon (le ciel est à la profondeur 1). uFx : 1 Jour, 2 Crépuscule.
const FX_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uSrc; uniform highp sampler2D uDepth; uniform vec2 uSize; uniform float uNear; uniform float uFar;
uniform float uFocal; uniform int uFx; uniform int uXray; uniform float uTime;
uniform mat4 uInvPV; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uSunScreen;
uniform float uExp; uniform float uNight; uniform float uFogD2; uniform float uSat;
uniform vec3 uSkyCol; uniform vec3 uSkyCol2; uniform float uSkyDy; uniform vec2 uView;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float hashI(vec3 c) {   // hachage sur entiers (sin() est imprécis sur de grandes valeurs selon les cartes graphiques)
	uvec3 q = uvec3(ivec3(c) + 100000);
	uint h = q.x * 1597334677u ^ q.y * 3812015801u ^ q.z * 2798796415u;
	h = (h ^ (h >> 16)) * 2246822519u; h ^= h >> 13;
	return float(h) / 4294967295.0;
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 skyDir(vec3 d) {
	float h = clamp(d.z, -0.2, 1.0);
	vec3 c = mix(uSkyHor, uSkyTop, smoothstep(-0.02, 0.4, h));
	float sd = max(dot(d, uSun), 0.0);
	return c + uSunCol * (pow(sd, 12.0) * (0.25 - uNight * 0.2) + pow(sd, 400.0 + uNight * 1200.0) * (3.0 + uNight * 6.0));
}
float S;   // échelle : 1 pour une image de 300 lignes
vec3 C(vec2 p) { return texelFetch(uSrc, ivec2(clamp(p, vec2(0.0), uSize - 1.0)), 0).rgb; }
bool SKY(vec2 p) { ivec2 q = ivec2(clamp(p, vec2(0.0), uSize - 1.0)); return texelFetch(uDepth, q, 0).r >= 1.0 || texelFetch(uSrc, q, 0).a < 0.5; }
float RAW(vec2 p) { return texelFetch(uDepth, ivec2(clamp(p, vec2(0.0), uSize - 1.0)), 0).r; }
float D(vec2 p) { float z = RAW(p) * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
// part de brouillard d'un pixel (0 tout près, 1 perdu dans le ciel) : même calcul que le monde (vDist, uFogD2), d'après la profondeur
float HAZE(vec2 p) {
	ivec2 q = ivec2(clamp(p, vec2(0.0), uSize - 1.0));
	if (texelFetch(uDepth, q, 0).r >= 1.0 || texelFetch(uSrc, q, 0).a < 0.5) return 1.0;
	vec4 w = uInvPV * vec4((vec2(q) + 0.5) / uSize * 2.0 - 1.0, texelFetch(uDepth, q, 0).r * 2.0 - 1.0, 1.0);
	vec3 r = w.xyz / w.w;
	return 1.0 - clamp(1.0 - dot(r, r) / uFogD2, 0.0, 1.0);
}
// kube « perdu » dans le brouillard : vu comme le ciel (nuages par-dessus, rayons qui passent). Seulement sur les tout derniers
// pourcents : avant, l'île reste pleine et se fond dans le ciel sans nuages, comme le jeu d'origine (dès 80 %, on voyait les
// nuages à travers les îles du fond)
float DEEP(float h) { float t = smoothstep(0.95, 1.0, h); return t * t; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 sat(vec3 c, float s) { return mix(vec3(luma(c)), c, s); }
float vignette(vec2 uv, float k) { vec2 d = uv - 0.5; return 1.0 - k * dot(d, d) * 2.2; }
// ciel d'origine au pixel p (sky() de SKY_GLSL) : ce que le vrai ciel a dans l'image
vec3 SKYO(vec2 p) {
	float h = clamp(1.0 - (p.y / uView.y) * 0.5 - uSkyDy, 0.0, 1.0);
	return h < 0.4 ? uSkyCol2 * (1.0 - h * 2.5) + uSkyCol * h * 2.5 : uSkyCol * (1.0 - (h - 0.4) * 1.667) + vec3(1.0) * ((h - 0.4) * 1.667);
}
// ciel des lunettes au pixel p (sans les nuages), tel qu'il s'affiche : c'est lui qui est à l'écran, pas le ciel d'origine
vec3 SKYN(vec2 p) {
	vec4 w = uInvPV * vec4(p / uSize * 2.0 - 1.0, 1.0, 1.0);
	return pow(aces(skyDir(normalize(w.xyz / w.w)) * uExp), vec3(1.0 / 2.2));
}
vec3 bloom(vec2 p, float r, float th) {
	vec3 b = vec3(0.0);
	for (int i = 0; i < 24; i++) {
		float a = float(i) * 2.39996, t = sqrt((float(i) + 0.5) / 24.0);
		vec2 q = p + vec2(cos(a), sin(a)) * r * t;
		// le ciel : celui des lunettes, pas celui de l'image (ciel d'origine, une teinte pastel qui change selon l'endroit et
		// blanchit vers le haut de l'écran : la nuit, son halo teintait le ciel, violet ou rose selon où l'on regardait,
		// 2026-12-12). Un kube presque effacé par le brouillard compte comme le ciel (sinon son halo différait de celui du
		// ciel : une île au bout de la vue se voyait) ; partout ailleurs, l'image telle quelle
		vec3 c = SKY(q) ? SKYN(q) : C(q);
		if (!SKY(q)) c = mix(c, SKYN(q), DEEP(HAZE(q)));
		b += max(c - th, 0.0);
	}
	return b / 24.0;
}
void main() {
	S = uSize.y / 300.0;
	vec2 p = gl_FragCoord.xy, uv = p / uSize;
	vec3 c = C(p);
	float d = D(p);
	bool isSky = SKY(p);   // ciel, ou kube Mirage (même rendu que le ciel)
	if (uFx >= 1) {
		// lunettes « shaders » : ciel qui suit le soleil, rayons à travers les trous du feuillage, halo, vignette
		vec4 w = uInvPV * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
		vec3 dir = normalize(w.xyz / w.w);
		float haze = isSky ? 1.0 : HAZE(p);
		// nuages, étoiles : seulement sur le ciel, et sur un kube déjà presque effacé par le brouillard (sinon ils passaient à
		// travers les îles du fond) ; avant, sur le kube, le ciel sans nuages
		float deep = DEEP(haze);
		if (haze > 0.0) {
			vec3 sc = skyDir(dir), sb = sc;
			// nuages : bruit fractal projeté sur un plafond, qui défile ; éclairés par le soleil, plus sombres dessous
			if (dir.z > 0.01) {
				vec2 cp = dir.xy / (dir.z + 0.08) * 0.55 + uTime * vec2(0.006, 0.003);
				float n = fbm(cp * 2.2);
				float cov = smoothstep(0.43, 0.72, n) * smoothstep(0.01, 0.18, dir.z);
				float lit = 0.55 + 0.45 * max(dot(dir, uSun), 0.0);
				vec3 cc = mix(uSkyHor * 0.9 + vec3(0.25 * (1.0 - uNight)), uSunCol * 0.5, 0.45) * lit * (0.7 + 0.45 * smoothstep(0.55, 0.9, n));
				sc = mix(sc, cc, cov * 0.9);
			}
			// étoiles (la nuit) : une sur 400 cases d'une grille sur la sphère, scintillement léger, cachées par les nuages
			if (uNight > 0.0 && dir.z > 0.0) {
				vec3 g = dir * 260.0, cell = floor(g);
				float h = hashI(cell);
				float star = step(0.9975, h) * (1.0 - smoothstep(0.08, 0.42, length(fract(g) - 0.5)));
				star *= 0.6 + 0.4 * sin(uTime * 3.0 + h * 80.0);
				sc += vec3(0.8, 0.85, 1.0) * star * 1.6 * uNight * smoothstep(0.0, 0.25, dir.z) * (1.0 - smoothstep(0.45, 0.7, fbm(dir.xy / (dir.z + 0.08) * 0.55 * 2.2 + uTime * vec2(0.0132, 0.0066))));
			}
			// ciel : remplacé ; kube dans le brouillard (déjà fondu dans le ciel sans nuages, voir FS) : les nuages s'y ajoutent
			// quand il est presque effacé
			// rayons X : le terrain en transparence devant le ciel s'est mélangé au ciel d'origine (SKYO) ; on garde cet écart
			// par-dessus le nouveau ciel, sinon il disparaissait (en regardant en l'air, on ne voyait plus les arbres)
			if (isSky) c = pow(aces(sc * uExp), vec3(1.0 / 2.2)) + (uXray == 1 ? c - SKYO(p) : vec3(0.0));
			else c += (pow(aces(mix(sb, sc, deep) * uExp), vec3(1.0 / 2.2)) - pow(aces(sb * uExp), vec3(1.0 / 2.2))) * deep;
		}
		if (uSunScreen.z > 0.0) {
			vec2 sp = uSunScreen.xy, dv = (sp - p) / 48.0;
			float acc = 0.0, wgt = 1.0;
			for (int i = 0; i < 48; i++) { acc += wgt * DEEP(HAZE(p + dv * float(i))); wgt *= 0.965; }   // un kube presque effacé laisse passer les rayons
			acc /= 26.0;
			float fall = exp(-length((p - sp) / uSize.y) * 1.6);
			// teinte du soleil ; soleil réglé à 0 (panneau Lumière) : pas de rayons (normalize d'un vecteur nul donnait NaN, écran noir)
			c += uSunCol / max(length(uSunCol), 1e-4) * 0.22 * acc * fall * uSunScreen.z * (1.0 - uNight * 0.7);
		}
		c += bloom(p, 7.0 * S, 0.8) * 0.55;
		c += bloom(p, 22.0 * S, 0.72) * vec3(0.9, 0.7, 0.45) * 0.45 * mix(0.3, 1.0, uNight);   // halo large autour de la lave et des lumières
		c = sat(c, 1.06 * uSat);   // uSat : réglage « Couleurs »
		c *= vignette(uv, 0.32);
	}
	outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
export const GLASSES = [null, 'Jour', 'Crépuscule', 'Nuit'];
// réglages de la lumière (panneau sous le jeu) : multiplicateurs, 1 = rendu prévu. exp : luminosité, sun : soleil, amb : ombres,
// sat : couleurs (pas de réglage du brouillard : il cache le monde au loin, le réduire serait de la triche)
export const TUNE0 = Object.freeze({ exp: 1, sun: 1, amb: 1, sat: 1 });   // Montre Kwatch : heure du monde (0 = rendu d'origine)
// lumière de base de chaque mode, revue le 2026-12-11 : ce qui s'affichait avant à ces pourcentages s'affiche maintenant à 100 %
// (Jour : luminosité 80 %, soleil 80 % ; Crépuscule : luminosité 80 %, soleil 50 % ; Nuit, le 2026-12-12 : soleil 50 %). Sert
// aussi à convertir les réglages déjà enregistrés par les joueurs (pages/jouer.js, TUNE_BASE_V), pour qu'ils gardent la même image.
export const TUNE_BASE = Object.freeze({ 1: { exp: 0.8, sun: 0.8 }, 2: { exp: 0.8, sun: 0.5 }, 3: { exp: 1, sun: 0.5 } });
// version de chaque base (pages/jouer.js : un navigateur converti à une version ne l'est plus pour elle)
export const TUNE_BASE_V = Object.freeze({ 1: 2, 2: 2, 3: 3 });

// personnages des autres joueurs (monde partagé) : 6 morceaux articulés, texturés en pixel-art comme les kubes
// (8 x 8 pixels par face, grain léger par pixel), tournés dans le sens du regard
const AV_VS = `#version 300 es
layout(location=0) in vec3 aPos;    // coin du cube unité (0..1)
layout(location=1) in vec4 aInfo;   // ombrage, u, v, numéro de face (0 devant, 1 dos, 2 et 3 côtés, 4 dessus, 5 dessous)
uniform mat4 uProj; uniform vec3 uOrigin; uniform vec3 uSize; uniform vec3 uOff; uniform vec2 uRot;
// articulations : uRotA (membre : balancement, frappe ; tête : regard), puis uRotB (buste penché) : pivot xyz, angle
uniform vec4 uRotA; uniform vec4 uRotB; uniform float uSpread;
uniform vec4 uRoll;                 // rotation latérale autour de l'axe avant (bras qui rentre vers le corps) : pivot xyz, angle
uniform vec4 uRotK;                 // genou / coude (appliqué en premier, avant la hanche / l'épaule) : pivot xyz, angle
out float vShade; out vec2 vUV; flat out int vFace; out float vDist;
vec3 bend(vec3 l, vec4 r) {
	vec3 d = l - r.xyz; float c = cos(r.w), s = sin(r.w);
	return r.xyz + vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);   // rotation dans le plan avant / haut
}
vec3 roll(vec3 l, vec4 r) {
	vec3 d = l - r.xyz; float c = cos(r.w), s = sin(r.w);
	return r.xyz + vec3(d.x, d.y * c - d.z * s, d.y * s + d.z * c);
}
void main() {
	vec3 l = (aPos - vec3(0.5, 0.5, 0.0)) * uSize + uOff;
	l.y += uSpread * (uOff.z + uSize.z - l.z);   // bras légèrement écartés vers le bas (ne traversent pas le corps)
	l = bend(bend(roll(bend(l, uRotK), uRoll), uRotA), uRotB);
	vec3 p = vec3(l.x * uRot.x - l.y * uRot.y, l.x * uRot.y + l.y * uRot.x, l.z) + uOrigin;
	gl_Position = uProj * vec4(p, 1.0);
	vShade = aInfo.x; vUV = aInfo.yz; vFace = int(aInfo.w + 0.5); vDist = length(p);
}`;
const AV_FS = `#version 300 es
precision highp float;
uniform int uPart;                  // 0 mollet (chaussure), 1 corps, 2 avant-bras (main), 3 tête, 4 cuisse, 5 haut du bras, 6 kube en main, 7 goutte de sueur
uniform highp sampler2D uTex; uniform ivec3 uTiles;   // kube en main : atlas, tuiles côté / dessus / dessous
uniform vec4 uFlat;                 // kube en main « spécial » (verre teinté) : couleur déjà multipliée, opacité (a > 0)
uniform int uMirage;                // kube en main « mirage » : la couleur du ciel, comme dans le monde
uniform int uLux;                   // Montre Kwatch : alpha 0 = « ciel », la passe finale (FX_FS) y repeint le ciel, les nuages et les étoiles
${SKY_GLSL}
uniform vec3 uShirt; uniform vec3 uPants; uniform vec3 uHair; uniform vec3 uSkin; uniform float uFogD2;
uniform int uHat; uniform int uPat; uniform ivec4 uEq; uniform int uFins; uniform int uSide;   // Garde-robe, équipements (js/look.js)
const uint STAR[13] = uint[13](0x0180u, 0x03C0u, 0x03C0u, 0x07E0u, 0xFFFFu, 0x7FFEu, 0x3FFCu, 0x1FF8u, 0x0FF0u, 0x0FF0u, 0x1FF8u, 0x1E78u, 0x381Cu);   // étoile Motion Twin, 16 x 13 demi-pixels
const uint KLOGO[12] = uint[12](0x000u, 0x000u, 0x30Cu, 0x318u, 0x330u, 0x3E0u, 0x3E0u, 0x330u, 0x318u, 0x30Cu, 0x000u, 0x000u);   // le K du logo de Kube, 12 x 12 demi-pixels
uniform vec4 uTint;                 // teinte (brûlure dans la lave, noyade) : couleur, intensité
in float vShade; in vec2 vUV; flat in int vFace; in float vDist;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
	float fog = clamp(1.0 - (vDist * vDist) / uFogD2, 0.0, 1.0);
	if (fog <= 0.0) discard;
	if (uPart == 7) { outColor = vec4(mix(sky(), vec3(0.62, 0.84, 1.0) * (0.75 + 0.35 * vShade), fog), 1.0); return; }   // goutte de sueur
	if (uPart == 6) {
		vec3 kc;
		if (uMirage == 1) { outColor = vec4(sky(), uLux != 0 ? 0.0 : 1.0); return; }
		if (uFlat.a > 0.0) { outColor = vec4(uFlat.rgb * uFlat.a * (vShade + 0.15) * fog, uFlat.a * fog); return; }   // comme les kubes spéciaux posés
		else {
			int tile = vFace == 4 ? uTiles.y : vFace == 5 ? uTiles.z : uTiles.x;
			ivec2 px = ivec2(tile % 16, tile / 16) * 16 + clamp(ivec2(vec2(vUV.x, 1.0 - vUV.y) * 16.0), ivec2(0), ivec2(15));
			vec4 tx = texelFetch(uTex, px, 0);
			if (tx.a < 0.5) discard;
			kc = tx.rgb;
		}
		outColor = vec4(mix(sky(), kc * vShade, fog), 1.0);
		return;
	}
	ivec2 t = ivec2(clamp(floor(vUV * 8.0), 0.0, 7.0));   // pixel de la face (x de gauche à droite, y de bas en haut)
	// même dessin que colorAt (js/look.js), qui sert à l'aperçu de la Garde-robe
	int x = t.x, y = t.y, f = vFace;
	vec3 sk = uSkin, c = uSkin;
	int sx2 = 0, sy2 = 0;   // t-shirt Kube : case de la tuile du K
	float grain = 0.08;
	if (uPart == 3) {                                       // tête
		if (f == 4) c = uHair;
		else if (f == 1) c = y >= 2 ? uHair : sk;
		else if (f == 2 || f == 3) c = (y >= 6 || (y >= 3 && x <= 2)) ? uHair : sk;
		else if (f == 0) {
			if (y == 7 || (y == 6 && (x == 0 || x == 7 || x == 3))) c = uHair;          // frange
			else if (y == 4 && (x == 1 || x == 5)) c = vec3(0.96);                       // blanc des yeux
			else if (y == 4 && (x == 2 || x == 6)) c = vec3(0.16, 0.22, 0.45);           // pupilles
			else if (y == 2 && x >= 3 && x <= 4) c = sk * 0.72;                         // bouche
			else if (y == 3 && (x == 0 || x == 7)) c = sk * 0.92;
		}
		if (f == 5) c = sk * 0.85;
	} else if (uPart == 1) {                                // corps : t-shirt (motif), col, ceinture, bretelles, bandoulière
		if (y == 0) c = uPants * 0.7;
		else if ((uEq.w & 2) != 0 && ((f == 0 && x == y) || (f == 1 && x == 7 - y))) c = vec3(0.15, 0.12, 0.1);
		else if (uPat == 4) {
			if (f == 0 && y == 6 && x >= 2 && x <= 5) c = vec3(0.7, 0.1, 0.12);
			else if (f == 0 && x >= 3 && x <= 4 && y >= 2) c = vec3(0.95);
			else c = vec3(0.08, 0.08, 0.1);
		}
		else if (f == 0 && y == 7 && x >= 3 && x <= 4) c = sk;
		else if (uPat == 1) c = y % 2 == 0 ? vec3(0.93) : uShirt;
		else if (uPat == 2) {
			// t-shirt Motion Twin : blanc, une grosse étoile rouge sur la poitrine
			// étoile Motion Twin dessinée pixel par pixel, en demi-pixels du torse (16 x 24), sous le col
			int sx = clamp(int(vUV.x * 16.0), 0, 15), sy = 19 - clamp(int(vUV.y * 24.0), 0, 23);
			bool star = f == 0 && sy >= 0 && sy <= 12 && ((STAR[sy] >> uint(15 - sx)) & 1u) != 0u;
			c = star ? vec3(0.86, 0.1, 0.1) : vec3(0.94, 0.93, 0.9) * (y == 1 ? 0.9 : 1.0);
		}
		else if (uPat == 3) c = uShirt * ((((x >> 1) + (y >> 1)) & 1) != 0 ? 0.65 : 1.0);
		else if (uPat == 5 && f == 0 && (sx2 = int(vUV.x * 16.0) - 2) >= 0 && sx2 < 12 && (sy2 = 19 - int(vUV.y * 24.0)) >= 0 && sy2 < 12) {
			// t-shirt Kube : la tuile du K (bord doré, fond rouge, lettre crème), comme sur le logo
			if (sx2 == 0 || sx2 == 11 || sy2 == 0 || sy2 == 11) c = vec3(0.98, 0.78, 0.4);
			else c = ((KLOGO[sy2] >> uint(sx2)) & 1u) != 0u ? vec3(0.95, 0.82, 0.55) : vec3(0.93, 0.24, 0.12);
		}
		else c = y == 1 ? uShirt * 0.88 : uShirt;
	} else if (uPart == 4) {                                // cuisse : pantalon (ou maillot)
		c = uPants * (y == 7 ? 0.9 : 1.0);
	} else if (uPart == 5) {                                // haut du bras : manche
		if (uPat == 4) c = vec3(0.08, 0.08, 0.1);
		else if (uPat == 1) c = y % 2 == 0 ? vec3(0.93) : uShirt;
		else if (uPat == 2) c = vec3(0.94, 0.93, 0.9) * (y <= 1 ? 0.9 : 1.0);
		else if (uPat == 3) c = uShirt * ((((x >> 1) + (y >> 1)) & 1) != 0 ? 0.65 : 1.0);
		else c = uShirt * (y <= 1 ? 0.88 : 1.0);
	} else if (uPart == 2) {                                // avant-bras : peau, la main en bas (gants, montre)
		vec3 g = uEq.z >= 3 ? vec3(0.78, 0.6, 0.33) : uEq.z == 2 ? vec3(0.66, 0.49, 0.27) : vec3(0.72, 0.55, 0.3);
		if (y <= 1 || f == 5) c = uEq.z > 0 ? g : sk * 0.94;
		else if (uEq.z > 0 && y == 2) c = g * 0.8;
		else if ((uEq.w & 1) != 0 && uSide == 0 && y == 3) c = f == 0 && x >= 3 && x <= 4 ? vec3(0.93, 0.9, 0.78) : vec3(0.45, 0.28, 0.15);
		else c = sk;
	} else if (uPart == 0) {                                // jambe : pantalon, chaussure (baskets, semelles Kraft)
		if (y <= 1 || f == 5) {
			int b = uEq.y;
			vec3 sole = (uEq.w & 8) != 0 ? vec3(0.78, 0.6, 0.3) : b > 0 ? vec3(0.93) : vec3(0.22, 0.17, 0.14);
			if (y == 0 || f == 5) c = sole;
			else if (b > 0 && f == 0 && x >= 3 && x <= 4) c = b == 3 ? vec3(0.9, 0.72, 0.2) : vec3(0.95);   // lacets
			else c = b == 1 ? vec3(0.78, 0.18, 0.16) : b == 2 ? vec3(0.36, 0.45, 0.58) : b == 3 ? vec3(0.1) : vec3(0.22, 0.17, 0.14);
		} else {
			c = uPants;
			if (y == 2) c *= 0.82;
		}
	} else if (uPart == 8) {                                // sac à dos (couleur selon le niveau)
		int l = clamp(uEq.x, 1, 6);
		vec3 b = vec3(0.45, 0.53, 0.24) * (1.05 - 0.05 * float(l));
		if (f == 1 && x >= 2 && x <= 5 && y >= 1 && y <= 3) c = b * 0.78;   // poche
		else if (f == 1 && y == 5 && (x == 2 || x == 5)) c = l == 6 ? vec3(0.95, 0.78, 0.25) : vec3(0.3, 0.25, 0.15);   // boucles
		else c = y == 6 ? b * 0.85 : b;
	} else if (uPart == 10) {                               // appareil photo
		c = f == 0 && x >= 3 && x <= 4 && y >= 3 && y <= 4 ? vec3(0.3, 0.45, 0.6) : f == 0 && x >= 2 && x <= 5 && y >= 2 && y <= 5 ? vec3(0.08) : vec3(0.82, 0.72, 0.55);
	} else if (uPart == 11) {                               // palmes
		c = y >= 6 ? vec3(0.1) : uFins == 2 ? vec3(0.8, 0.15, 0.15) : uFins >= 3 ? vec3(0.86, 0.68, 0.15) : vec3(0.15, 0.42, 0.78);
	} else {                                                // chapeaux : 9 calotte, 12 bord, 13 pompon
		bool side = f < 4;
		if (uHat == 1) c = uPart == 12 ? vec3(0.6, 0.12, 0.12) : (f == 0 && y >= 3 && y <= 5 && x >= 3 && x <= 4 ? vec3(0.95) : vec3(0.78, 0.16, 0.16));
		else if (uHat == 2) c = uPart == 12 ? vec3(0.83, 0.72, 0.38) : (y <= 2 && side ? vec3(0.55, 0.2, 0.15) : vec3(0.9, 0.78, 0.42));
		else if (uHat == 3) c = uPart == 13 ? vec3(0.94) : (y <= 1 && side ? vec3(0.9) : vec3(0.2, 0.55, 0.4));
		else if (uHat == 4) c = uPart == 12 ? vec3(0.88, 0.7, 0.08) : uPart == 13 ? vec3(0.98, 0.84, 0.2) : vec3(0.96, 0.78, 0.1);   // casque de chantier
		else if (uHat == 6) {                               // casquette à hélice : quartiers de couleur, hélice rouge
			if (uPart == 13) c = vec3(0.85, 0.15, 0.15);
			else if (y == 0 && side) c = vec3(0.95);
			else if (f == 4) c = (x < 4) != (y < 4) ? vec3(0.85, 0.2, 0.2) : vec3(0.2, 0.4, 0.8);
			else c = f == 0 ? vec3(0.85, 0.2, 0.2) : f == 1 ? vec3(0.2, 0.4, 0.8) : f == 2 ? vec3(0.95, 0.8, 0.2) : vec3(0.25, 0.65, 0.3);
		}
		else if (uHat == 7) {                               // casque viking : fer, bandeau de cuir, cornes
			if (uPart == 13) c = vec3(0.92, 0.87, 0.72) * (y >= 6 ? 0.85 : 1.0);
			else if (side && y <= 1) c = vec3(0.45, 0.3, 0.15);
			else if (f == 0 && x >= 3 && x <= 4) c = vec3(0.45, 0.47, 0.5);
			else c = vec3(0.62, 0.64, 0.68);
		}
		else if (uHat == 8) c = uPart == 9 && side && y <= 1 ? vec3(0.65, 0.08, 0.1) : vec3(0.1, 0.1, 0.12);   // haut-de-forme
		else if (uHat == 9)                                 // chapeau de sorcier : violet semé d'étoiles
			c = uPart == 9 && side && (x * 3 + y * 5 + f * 7) % 11 == 0 ? vec3(0.98, 0.85, 0.3) : uPart == 12 ? vec3(0.24, 0.15, 0.42) : vec3(0.32, 0.2, 0.56);
		else {
			if (!side || (y >= 4 && (x & 1) == 1)) discard;   // couronne : pointes, ouverte en haut
			c = f == 0 && y >= 1 && y <= 2 && x >= 3 && x <= 4 ? vec3(0.8, 0.1, 0.15) : vec3(0.95, 0.75, 0.2);
		}
	}
	c *= 1.0 - grain + 2.0 * grain * hash(vec2(t) + float(vFace) * 13.0 + float(uPart) * 71.0);
	c = mix(c, uTint.rgb, uTint.a);
	outColor = vec4(mix(sky(), c * vShade, fog), 1.0);   // même brouillard que le monde
}`;

const FADE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

// ------------------------------------------------------------------ personnage (aussi pour l'aperçu 3D de la Garde-robe, js/avatar3d.js)
// personnage en 10 morceaux (en kubes ; x = devant, z = haut) : cuisses + mollets (genoux), bras + avant-bras (coudes),
// corps, tête. Angles fournis par game.animOther : legL/legR (hanches), kneeL/kneeR, armL/armR (épaules),
// elbowL/elbowR, rollR (bras qui rentre), lean (buste), twist (épaules), bob (rebond), pitch, headYaw
// proportions de Minecraft (1 pixel = 1,8 / 32 kube) : tête 8x8x8, corps 8x12x4, bras et jambes 4x12x4 collés au corps.
// Bras et jambes en deux morceaux (genou / coude) seulement pour la nage et les chutes ; tendus sinon, comme Minecraft.
const PX = 1.8 / 32, HIP = 12 * PX, KNEE = 6 * PX, NECK = 24 * PX, ARMTOP = 24 * PX, SHOULDER = 22 * PX, ELBOW = 18 * PX;
const W4 = 4 * PX, LY = 2 * PX, AY = 6 * PX;
const AVATAR_PARTS = [
	{ part: 4, size: [W4, W4, HIP - KNEE], off: [0, LY, KNEE], pivot: [0, LY, HIP], ang: 'legL' },
	{ part: 0, size: [W4, W4, KNEE + 0.005], off: [0, LY, 0], pivot: [0, LY, HIP], ang: 'legL', joint: [0, LY, KNEE], jang: 'kneeL' },
	{ part: 4, size: [W4, W4, HIP - KNEE], off: [0, -LY, KNEE], pivot: [0, -LY, HIP], ang: 'legR' },
	{ part: 0, size: [W4, W4, KNEE + 0.005], off: [0, -LY, 0], pivot: [0, -LY, HIP], ang: 'legR', joint: [0, -LY, KNEE], jang: 'kneeR' },
	{ part: 1, size: [W4, 8 * PX, NECK - HIP], off: [0, 0, HIP], lean: 1 },
	{ part: 5, size: [W4, W4, ARMTOP - ELBOW], off: [0, AY, ELBOW], pivot: [0, AY, SHOULDER], ang: 'armL', lean: 1, roll: 'rollL' },
	{ part: 2, size: [W4, W4, ELBOW - HIP + 0.005], off: [0, AY, HIP], pivot: [0, AY, SHOULDER], ang: 'armL', joint: [0, AY, ELBOW], jang: 'elbowL', lean: 1, roll: 'rollL' },
	{ part: 5, size: [W4, W4, ARMTOP - ELBOW], off: [0, -AY, ELBOW], pivot: [0, -AY, SHOULDER], ang: 'armR', lean: 1, roll: 'rollR' },
	{ part: 2, size: [W4, W4, ELBOW - HIP + 0.005], off: [0, -AY, HIP], pivot: [0, -AY, SHOULDER], ang: 'armR', joint: [0, -AY, ELBOW], jang: 'elbowR', lean: 1, roll: 'rollR' },
	{ part: 3, size: [8 * PX, 8 * PX, 8 * PX], off: [0, 0, NECK], pivot: [0, 0, NECK], ang: 'pitch', lean: 1, head: 1 },
	{ part: 6, size: [0.22, 0.22, 0.22], off: [0.12, -AY, HIP - 0.17], pivot: [0, -AY, SHOULDER], ang: 'armR', joint: [0, -AY, ELBOW], jang: 'elbowR', lean: 1, roll: 'rollR', held: 1 },
];
// cube unité, 6 sommets par face : position, puis ombrage, u, v, face avant (+x = devant)
export function avatarCube(gl) {
	const faces = [
		{ n: [1, 0, 0], sh: 0.85, front: 1 }, { n: [-1, 0, 0], sh: 0.7 }, { n: [0, 1, 0], sh: 0.78 },
		{ n: [0, -1, 0], sh: 0.78 }, { n: [0, 0, 1], sh: 1 }, { n: [0, 0, -1], sh: 0.5 },
	];
	const v = [];
	for (const [fi, f] of faces.entries()) {
		const ax = f.n.findIndex(x => x !== 0), side = f.n[ax] > 0 ? 1 : 0;
		const [ua, va] = [0, 1, 2].filter(i => i !== ax);
		for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
			const p = [0, 0, 0];
			p[ax] = side; p[ua] = a; p[va] = b;
			// sur la face avant, u suit la largeur (y inversé : la gauche du personnage) et v la hauteur
			v.push(...p, f.sh, f.front ? 1 - p[1] : a, f.front ? p[2] : b, fi);
		}
	}
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	const buf = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buf);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
	gl.enableVertexAttribArray(1);
	gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
	gl.bindVertexArray(null);
	return vao;
}
export function compileAvatar(gl) { return compile(gl, AV_VS, AV_FS); }
// un personnage (champs de game.animOther et de look.avatarLook) ; origin : position de ses pieds par rapport à l'œil.
// held : kube en main (uniformes déjà réglés) ; glass : ce kube est en verre teinté
export function drawAvatar(gl, u, p, origin, held = false, glass = false) {
	const crouch = p.sneak || 0;
	gl.uniform4fv(u.uTint, p.tint || [0, 0, 0, 0]);
	gl.uniform3fv(u.uShirt, p.shirt); gl.uniform3fv(u.uPants, p.pants); gl.uniform3fv(u.uHair, p.hair); gl.uniform3fv(u.uSkin, p.skin);
	// Garde-robe et équipements visibles (js/look.js) : chapeau, motif, sac, baskets, gants, drapeaux, palmes
	const eq = p.eq || [0, 0, 0, 0];
	gl.uniform1i(u.uHat, p.hat || 0); gl.uniform1i(u.uPat, p.pat || 0); gl.uniform4i(u.uEq, eq[0], eq[1], eq[2], eq[3]);
	gl.uniform1i(u.uFins, p.fins || 0);
	// sneak : posture de discrétion, corps droit à peine voûté (pivot au cou, les jambes restent dessous),
	// genoux à peine fléchis (game.animOther) ; aucun mouvement du bassin
	const body = p.bodyA ?? p.a, twist = p.twist || 0, sneakA = 0;
	const lean = (p.lean || 0) - sneakA, leanZ = crouch > 0.01 ? NECK : HIP;
	const legBack = -Math.sin(sneakA) * (NECK - HIP), mcRaise = (1 - Math.cos(sneakA)) * (NECK - HIP);
	// nage : le personnage s'enfonce, la surface de l'eau cache le bas du corps ; noyade / lave : il coule
	gl.uniform3f(u.uOrigin, origin[0], origin[1], origin[2]);
	const extra = lookParts(p);
	for (const pt of extra.length ? AVATAR_PARTS.concat(extra) : AVATAR_PARTS) {
		if (pt.held && !held) continue;
		// verre teinté : dessiné transparent (couleur prémultipliée, sans écrire la profondeur)
		const gl2 = pt.held && glass;
		if (gl2) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
		const legs = pt.part === 0 || pt.part === 4 || pt.part === 11;
		const yaw = body + (legs ? 0 : twist) + (pt.head ? (p.headYaw || 0) - twist : 0);
		gl.uniform2f(u.uRot, Math.cos(yaw), Math.sin(yaw));
		gl.uniform3fv(u.uSize, pt.size);
		const back = legs ? legBack : 0, up = legs ? mcRaise : 0;   // jambes reculées sous le buste (pieds au sol)
		gl.uniform3f(u.uOff, pt.off[0] + back, pt.off[1], pt.off[2] + up);
		let a = pt.ang ? (p[pt.ang] || 0) : 0;
		if (pt.head) a -= lean;                   // la tête compense l'inclinaison du buste
		const pv = pt.pivot || [0, 0, 0], jt = pt.joint || [0, 0, 0];
		gl.uniform4f(u.uRotK, jt[0] + back, jt[1], jt[2] + up, pt.jang ? (p[pt.jang] || 0) : 0);
		gl.uniform4f(u.uRoll, pv[0], pv[1], pv[2], pt.roll ? (p[pt.roll] || 0) : 0);
		gl.uniform4f(u.uRotA, pv[0] + back, pv[1], pv[2] + up, a);
		gl.uniform4f(u.uRotB, 0, 0, leanZ, pt.lean ? lean : 0);
		gl.uniform1i(u.uPart, pt.part);
		gl.uniform1i(u.uSide, pt.ang === 'armL' ? 0 : 1);   // montre au poignet gauche
		gl.drawArrays(gl.TRIANGLES, 0, 36);
		if (gl2) { gl.disable(gl.BLEND); gl.depthMask(true); }
	}
}

// contexte WebGL perdu (iPhone / iPad : trop d'onglets ou de mémoire utilisée) : le navigateur ne crée plus rien, createShader
// rend null. Erreur marquée glLost : la page de jeu se recharge une fois (js/pages/jouer.js).
export const glLost = () => Object.assign(new Error("le navigateur a coupé la 3D (contexte WebGL perdu)"), { glLost: true });

function compile(gl, vs, fs) {
	if (gl.isContextLost()) throw glLost();
	const p = gl.createProgram();
	for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
		const s = gl.createShader(type);
		if (!s || !p) throw glLost();
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
		gl.attachShader(p, s);
	}
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
	const u = {};
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const info = gl.getActiveUniform(p, i);
		const name = info.name.replace(/\[0\]$/, '');
		u[name] = gl.getUniformLocation(p, info.name);
	}
	return { p, u };
}

// ------------------------------------------------------------------ Renderer
export class Renderer {
	constructor(canvas, atlasImage, blocks) {
		this.canvas = canvas;
		const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, alpha: false });
		if (!gl) throw new Error('WebGL2 indisponible');
		if (gl.isContextLost()) throw glLost();
		this.gl = gl;
		this.blocks = blocks;
		this.fov = 60 * Math.PI / 180;   // champ horizontal de Render.hx
		this.vfov = 0;                    // option du portage : champ vertical fixe en degrés (0 = rendu d'origine)
		this.anyShape = false;            // téléphone, tablette : la vue prend la forme de l'écran, même très allongé
		this.viewDist = 96;               // le brouillard est opaque à 90 kubes (8160 = 90,3²)
		this.fogD2 = 8160;
		this.maxLod = 4;
		// plus grande image possible : 2048 pixels seulement dans un Firefox protégé contre le pistage (au-delà, la vue restait noire)
		this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS)) || 2048;
		this.bufW = 400; this.bufH = 300; // taille de la vue du jeu d'origine (420x320 moins le cadre)
		this.chunks = new Map();
		this.triCount = 0;

		// tables par id de bloc
		const n = blocks.length;
		this.kind = new Uint8Array(n).fill(255);
		this.waterId = NAMES.indexOf('BWater'); this.lavaId = NAMES.indexOf('BLava'); this.lightId = NAMES.indexOf('BLight'); this.chestId = NAMES.indexOf('BChest');
		this.sandTile = (blocks[NAMES.indexOf('BDesert')] || {}).up || 0;   // fond marin des lunettes « shaders »
		// feuillages qui ondulent (Montre Kwatch) : 1 = tout le kube (feuilles, lianes : en l'air), 2 = seulement le haut
		// (herbes : le pied reste planté). Fleurs et arbuste sec : kubes de sol pleins, ils ne bougent pas (sinon fentes)
		this.leafy = new Uint8Array(n);
		this.glowy = new Uint8Array(n);   // kubes qui brillent dans le noir
		for (const nm of ['BLight']) { const i = NAMES.indexOf(nm); if (i > 0) this.glowy[i] = 1; }
		for (let id = 1; id < n; id++) {
			const l = (blocks[id] && blocks[id].label) || '';
			if (/^(Feuilles|Lianes)/.test(l)) this.leafy[id] = 1;
			else if (/^Herbes/.test(l)) this.leafy[id] = 2;
		}
		this.specialIndex = new Int8Array(n).fill(-1);
		const specials = [];
		for (let id = 1; id < n; id++) {
			const b = blocks[id];
			this.kind[id] = b.kind;
			if (b.kind === K_SPECIAL) {
				this.specialIndex[id] = specials.length;
				specials.push(b);
			}
		}
		this.specialColors = new Float32Array(32);
		this.specialMult = new Float32Array(8);
		specials.forEach((b, i) => {
			const [a, r, g, bl] = b.special.argb;
			this.specialColors.set([r / 255, g / 255, bl / 255, a / 255], i * 4);
			this.specialMult[i] = b.special.mult;
		});

		this.prog = compile(gl, VS, FS);
		this.skyProg = compile(gl, QUAD_VS, SKY_FS);
		this.fadeProg = compile(gl, QUAD_VS, FADE_FS);
		this.blitProg = compile(gl, QUAD_VS, BLIT_FS);
		this.fxProg = compile(gl, QUAD_VS, FX_FS);
		this.shadowProg = compile(gl, SHADOW_VS, SHADOW_FS);
		gl.useProgram(this.prog.p); gl.uniform1i(this.prog.u.uShadow, 2);   // sampler2DShadow : jamais sur l'unité de l'atlas
		this.shadowFb = null;
		this._fx = 0;   // lunettes portées (GLASSES), 0 = aucune (voir fx)
		this._initAvatars();

		// tampon de rendu (400 x 300 comme l'original, ou taille de l'écran en mode HD)
		this.hd = false;
		this.fb = null;
		this._allocFB(this.bufW, this.bufH);

		// texture atlas
		this.tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		// place de tous les niveaux réservée d'avance : ajoutés un par un, les niveaux 2 à 4 sortaient faux sous Windows (Direct3D)
		gl.texStorage2D(gl.TEXTURE_2D, this.maxLod + 1, gl.RGBA8, atlasImage.width, atlasImage.height);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlasImage);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		this.atlasW = atlasImage.width; this.atlasH = atlasImage.height;
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

		// quad plein écran
		this.quadVao = gl.createVertexArray();
		gl.bindVertexArray(this.quadVao);
		const qb = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, qb);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		gl.bindVertexArray(null);
		this._atlasMips();

		this.indexBuf = gl.createBuffer();
		this.indexQuads = 0;
		this._ensureIndices(65536);

		// cube de sélection (créé à la volée)
		this.selVao = gl.createVertexArray();
		this.selBuf = gl.createBuffer();
	}

	// niveaux réduits de l'atlas (8, 4, 2, 1 pixels par kube), chacun tiré du précédent par groupes de 2 x 2 pixels : les textures
	// voisines ne se mélangent jamais ; la couleur est moyennée sur les pixels opaques (pas de bords sombres aux feuilles).
	// Faits par la carte graphique, sans relire d'image (getImageData) : un Firefox protégé contre le pistage
	// (privacy.resistFingerprinting, LibreWolf, Tor) y répond par des couleurs au hasard, et tout était rayé de blanc et de rose au loin
	_atlasMips() {
		const gl = this.gl, M = compile(gl, QUAD_VS, MIP_FS), fb = gl.createFramebuffer();
		gl.useProgram(M.p);
		gl.uniform1i(M.u.uTex, 0);
		gl.activeTexture(gl.TEXTURE0);
		gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
		gl.bindVertexArray(this.quadVao);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		let prev = this.tex;   // niveau précédent : l'atlas, puis une texture à part pour chaque niveau (on ne relit jamais celle qu'on remplit)
		for (let lv = 1; lv <= this.maxLod; lv++) {
			const w = this.atlasW >> lv, h = this.atlasH >> lv, tmp = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, tmp);
			gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tmp, 0);
			gl.bindTexture(gl.TEXTURE_2D, prev);
			gl.viewport(0, 0, w, h);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.bindTexture(gl.TEXTURE_2D, this.tex);
			gl.copyTexSubImage2D(gl.TEXTURE_2D, lv, 0, 0, 0, 0, w, h);
			if (prev !== this.tex) gl.deleteTexture(prev);
			prev = tmp;
		}
		gl.deleteTexture(prev);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.deleteFramebuffer(fb); gl.deleteProgram(M.p);
		gl.bindVertexArray(null);
	}

	// Montre Kwatch (1 Jour, 2 Crépuscule, 3 Nuit) : astre (soleil ou lune), couleurs de sa lumière, du ciel et de l'ambiance
	_luxParams() {
		const P = [null,
			{ az: 2.25, el: 0.72, sunCol: [2.3, 2.05, 1.75], amb: [0.28, 0.38, 0.62], top: [0.08, 0.24, 0.72], hor: [0.32, 0.5, 0.86], exp: 0.75 },
			// crépuscule adouci (il fatiguait les yeux) : soleil moins orange et moins fort, horizon moins éblouissant, ombres plus bleues
			{ az: 2.6, el: 0.2, sunCol: [1.75, 1.15, 0.72], amb: [0.3, 0.3, 0.48], top: [0.12, 0.12, 0.32], hor: [0.68, 0.46, 0.4], exp: 0.85 },
			// nuit : la lune éclaire (ombres comprises), ciel bleu nuit étoilé ; exposition relevée pour que l'on y voie encore
			{ az: 0.9, el: 0.62, sunCol: [0.42, 0.55, 0.95], amb: [0.07, 0.1, 0.22], top: [0.004, 0.007, 0.03], hor: [0.03, 0.05, 0.13], exp: 1.9, night: 1 },
		][this.fx] || null;
		if (!P) return null;
		const sun = [Math.cos(P.az) * Math.cos(P.el), Math.sin(P.az) * Math.cos(P.el), Math.sin(P.el)];
		const t = this.tune();   // réglages du joueur (panneau « Lumière ») : luminosité, soleil, ombres
		const b = TUNE_BASE[this.fx] || TUNE0;
		return { ...P, exp: P.exp * b.exp * t.exp, sunCol: P.sunCol.map(v => v * b.sun * t.sun), amb: P.amb.map(v => v * t.amb), sun, night: P.night || 0 };
	}
	// réglages de la lumière du mode en cours (Montre Kwatch), choisis par le joueur sous le jeu ; 1 partout = rendu prévu
	tune() { return (this.fx && this.tunes && this.tunes[this.fx]) || TUNE0; }
	// carte d'ombre vue du soleil (orthographique, 2 x SHR kubes de côté autour de la caméra, alignée sur ses texels pour
	// que les ombres ne scintillent pas quand on bouge), dans le repère centré sur la caméra comme le reste du rendu
	_shadowPass(eye, time, L) {
		const gl = this.gl, SIZE = 2048, SHR = 72, ZR = 96;
		if (!this.shadowFb) {
			this.shadowTex = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SIZE, SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
			this.shadowFb = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
		}
		const f = [-L[0], -L[1], -L[2]];
		let r = [f[1], -f[0], 0];   // cross(f, haut)
		const rl = Math.hypot(r[0], r[1]) || 1; r = [r[0] / rl, r[1] / rl, 0];
		const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
		const texel = 2 * SHR / SIZE;
		const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
		const ex = dot(r, eye), ey = dot(u, eye);
		const sx = ex - texel * Math.floor(ex / texel), sy = ey - texel * Math.floor(ey / texel);
		const rows = [[r[0] / SHR, r[1] / SHR, r[2] / SHR, sx / SHR], [u[0] / SHR, u[1] / SHR, u[2] / SHR, sy / SHR], [f[0] / ZR, f[1] / ZR, f[2] / ZR, 0], [0, 0, 0, 1]];
		const m = new Float32Array(16);
		for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) m[c * 4 + rr] = rows[rr][c];
		this.lpv = m; this.shadowTexel = 1 / SIZE;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
		gl.viewport(0, 0, SIZE, SIZE);
		gl.clear(gl.DEPTH_BUFFER_BIT);
		gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
		gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
		gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3.0);
		const P = this.shadowProg, U = P.u;
		gl.useProgram(P.p);
		gl.uniformMatrix4fv(U.uLPV, false, m);
		gl.uniform1f(U.uTime, time);
		gl.uniform3f(U.uEyeW, eye[0] % 4096, eye[1] % 4096, eye[2]);
		gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(U.uTex, 0);
		const lim = SHR * 1.5 + CH;
		for (const pass of ['opaque', 'alpha']) {
			gl.uniform1i(U.uAlphaTest, pass === 'alpha' ? 1 : 0);
			for (const c of this.chunks.values()) {
				const b = c[pass];
				if (!b) continue;
				if (Math.abs(c.cx * CH + CH / 2 - eye[0]) > lim || Math.abs(c.cy * CH + CH / 2 - eye[1]) > lim) continue;
				gl.uniform3f(U.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
				gl.bindVertexArray(b.vao);
				gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0);
			}
		}
		gl.disable(gl.POLYGON_OFFSET_FILL);
		gl.bindVertexArray(null);
	}

	_allocFB(w, h) {
		const gl = this.gl;
		if (this.fb && this.fbW === w && this.fbH === h) return;
		if (this.fb) { gl.deleteFramebuffer(this.fb); gl.deleteTexture(this.fbTex); gl.deleteTexture(this.fbDepth); gl.deleteFramebuffer(this.fxFb); gl.deleteTexture(this.fxTex); }
		this.fbW = w; this.fbH = h;
		this.fbTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.fbTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		// profondeur en texture : lue par la passe des lunettes (FX_FS)
		this.fbDepth = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.fbDepth);
		// (avec un stencil : îles mirages vues à travers les kubes spéciaux, voir render)
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH24_STENCIL8, w, h, 0, gl.DEPTH_STENCIL, gl.UNSIGNED_INT_24_8, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		this.fb = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fbTex, 0);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, this.fbDepth, 0);
		// image après les lunettes
		this.fxTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.fxTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		this.fxFb = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fxFb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fxTex, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	_ensureIndices(quads) {
		if (quads <= this.indexQuads) return;
		let n = Math.max(quads, this.indexQuads * 2);
		const idx = new Uint32Array(n * 6);
		for (let i = 0, v = 0; i < n * 6; i += 6, v += 4) {
			idx[i] = v; idx[i + 1] = v + 1; idx[i + 2] = v + 2; idx[i + 3] = v; idx[i + 4] = v + 2; idx[i + 5] = v + 3;
		}
		const gl = this.gl;
		gl.bindVertexArray(null);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
		this.indexQuads = n;
		// rattache l'index aux VAO existants
		for (const c of this.chunks.values())
			for (const part of [c.opaque, c.special]) {
				if (!part || part.ibuf) continue;
				gl.bindVertexArray(part.vao);
				gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
			}
		gl.bindVertexArray(null);
	}

	setWorld(store) {
		this.store = store;
		this.clear();
	}

	clear() {
		for (const c of this.chunks.values()) this._freeChunk(c);
		this.chunks.clear();
	}

	_freeChunk(c) {
		const gl = this.gl;
		for (const part of [c.opaque, c.alpha, c.special, c.ghost]) {
			if (!part) continue;
			gl.deleteVertexArray(part.vao);
			gl.deleteBuffer(part.buf);
			if (part.ibuf) gl.deleteBuffer(part.ibuf);
		}
		c.opaque = c.alpha = c.special = c.ghost = null;
	}

	// signale qu'un kube a changé : reconstruit le(s) tronçon(s) concerné(s)
	markDirty(x, y, z = 2) {
		const cx = x >> CHBITS, cy = y >> CHBITS;
		const mark = (a, b) => { const c = this.chunks.get(a + ',' + b); if (c) c.dirty = true; };
		// au ras de l'eau, le kube change la distance à la côte (fond marin) jusqu'à 8 kubes autour : tronçons voisins compris
		if (z <= 1) for (let b = (y - 8) >> CHBITS; b <= (y + 8) >> CHBITS; b++) for (let a = (x - 8) >> CHBITS; a <= (x + 8) >> CHBITS; a++) mark(a, b);
		// un kube posé ou retiré change la lumière de la lave et des kubes Lumière jusqu'à GLOW_R kubes autour
		for (let b = (y - GLOW_R) >> CHBITS; b <= (y + GLOW_R) >> CHBITS; b++) for (let a = (x - GLOW_R) >> CHBITS; a <= (x + GLOW_R) >> CHBITS; a++) mark(a, b);
	}

	markZoneDirty(zx, zy) {
		// une zone voisine vient d'arriver : les tronçons du bord doivent être refaits
		for (const c of this.chunks.values()) {
			const x0 = c.cx * CH, y0 = c.cy * CH;
			if (x0 + CH + 1 >= zx * 256 && x0 - 1 < zx * 256 + 256 && y0 + CH + 1 >= zy * 256 && y0 - 1 < zy * 256 + 256) c.dirty = true;
		}
	}

	// une partie du monde vient d'arriver ou d'être oubliée (tuiles, voir zones.js) : tronçons de x0..x1, y0..y1 à refaire
	markArea(x0, y0, x1, y1) {
		for (let b = y0 >> CHBITS; b <= y1 >> CHBITS; b++)
			for (let a = x0 >> CHBITS; a <= x1 >> CHBITS; a++) { const c = this.chunks.get(a + ',' + b); if (c) c.dirty = true; }
	}

	_chunkReady(cx, cy) { return this.store.chunkReady(cx * CH, cy * CH); }

	// rayons X (admin, page de jeu) : seuls les kubes utiles restent dessinés (XRAY_KEEP : filons, Or, Sombre, Dolmen, Coffres, kubes
	// spéciaux et kubes de joueurs) ; le terrain (sol, eau, feuillages, herbes, buissons, bois, nuages...) n'est plus dessiné, sauf la
	// mer (eau à la hauteur 0). Tout ce qui est caché, sauf l'eau, reste en transparence (passe « fantôme ») : on voit les îles et
	// les arbres, dans lesquels on se cogne toujours.
	// Le jeu ne montre que ce qu'il a reçu : en test anti-triche, les filons enfermés restent du sol (serveur), donc invisibles.
	// lunettes portées. La lumière de la lave et des kubes Lumière n'est calculée qu'avec elles (construction des tronçons
	// plus rapide sans) : les mettre ou les enlever refait les tronçons
	get fx() { return this._fx; }
	set fx(v) {
		v = +v || 0;
		if (!v !== !this._fx && this.chunks) for (const c of this.chunks.values()) c.dirty = true;
		this._fx = v;
	}

	setXray(on) {
		this.xray = !!on;
		if (!this.xrayHide) {
			this.xrayHide = new Uint8Array(256); this.xrayGhost = new Uint8Array(256);
			for (let id = 1; id < 256; id++) if (!XRAY_KEEP.has(id)) this.xrayHide[id] = 1;
			for (let id = 1; id < 256; id++) if (this.xrayHide[id] && id !== B.BWater && id !== B.BInvisible) this.xrayGhost[id] = 1;
		}
		for (const c of this.chunks.values()) c.dirty = true;
	}

	// construit/détruit les tronçons autour du joueur, dans une limite de temps
	update(px, py, budgetMs = 6) {
		const R = this.viewDist + GLASS_BONUS + CH;   // au-delà du brouillard : vus seulement à travers le verre (render)
		const c0x = Math.floor((px - R) / CH), c1x = Math.floor((px + R) / CH);
		const c0y = Math.floor((py - R) / CH), c1y = Math.floor((py + R) / CH);
		const todo = [];
		const keep = new Set();
		for (let cx = c0x; cx <= c1x; cx++)
			for (let cy = c0y; cy <= c1y; cy++) {
				const d = Math.hypot(cx * CH + CH / 2 - px, cy * CH + CH / 2 - py);
				if (d > R) continue;
				const k = cx + ',' + cy;
				keep.add(k);
				let c = this.chunks.get(k);
				if (!c) { c = { cx, cy, dirty: true, built: false }; this.chunks.set(k, c); }
				if (c.dirty && this._chunkReady(cx, cy)) todo.push({ c, d });
			}
		for (const [k, c] of this.chunks)
			if (!keep.has(k)) { this._freeChunk(c); this.chunks.delete(k); }
		todo.sort((a, b) => a.d - b.d);
		const t0 = performance.now();
		let built = 0;
		for (const { c } of todo) {
			this._build(c);
			built++;
			if (performance.now() - t0 > budgetMs) break;
		}
		return todo.length - built;
	}

	_build(c) {
		const s = this.store;
		const zone = s.getZone(c.cx >> 3, c.cy >> 3);
		if (!zone) return;
		const data = zone.blocks;
		const x0 = c.cx * CH, y0 = c.cy * CH;
		const lx0 = x0 & 255, ly0 = y0 & 255;
		const kind = this.kind, blocks = this.blocks, specialIndex = this.specialIndex;
		const opaque = new Buf(1 << 16), alpha = new Buf(4096), special = new Buf(1024);
		let mirage = false;   // le tronçon a des kubes mirages (voir « jumelles » dans render)
		// rayons X : les kubes inutiles comptent pour du vide (sauf la mer, l'eau à la hauteur 0)
		const hide = this.xray ? this.xrayHide : null, ghostOf = this.xray ? this.xrayGhost : null;
		const hid = (v, z) => hide[v] && (z > 0 || v !== B.BWater);
		const rd = hide ? i => { const v = data[i]; return hid(v, i >> 16) ? 0 : v; } : i => data[i];
		const getN = (x, y, z) => {
			// voisin en coordonnées locales au tronçon
			if (z < 0 || z >= ZSIZE) return 0;
			if (x >= 0 && x < CH && y >= 0 && y < CH) return rd((lx0 + x) | ((ly0 + y) << 8) | (z << 16));
			const v = s.get(x0 + x, y0 + y, z);
			return v < 0 || (hide && hid(v, z)) ? 0 : v;
		};
		const solid = (x, y, z) => { const v = getN(x, y, z); return v !== 0 && kind[v] === K_SOLID ? 1 : 0; };
		// coin (cx, cy, cz) tenu : un des 8 kubes qui le touchent est là et n'ondule pas (tronc, sol...) ; le feuillage y reste fixe
		const held = (cx, cy, cz) => {
			for (let i = 0; i < 8; i++) { const v = getN(cx - (i & 1), cy - ((i >> 1) & 1), cz - (i >> 2)); if (v !== 0 && !this.leafy[v]) return true; }
			return false;
		};
		// lumière des kubes : seulement avec les lunettes (le rendu d'origine ne s'en sert pas), voir fx
		const glowAt = this._fx ? this._glowField(x0, y0, kind) : null;
		// océan de base (eau de la couche 0, qui ne se prend pas) : distance à la côte de chaque colonne, de 0 à COAST kubes,
		// calculée seulement si le tronçon en a. Les lunettes « shaders » s'en servent pour que la pleine mer paraisse profonde ;
		// elle passe à la place de l'occlusion des coins, que l'eau n'utilise pas
		const waterId = this.waterId, chestId = this.chestId, COAST = 8, CW = CH + 2 * COAST;
		let coast = null;
		const coastMap = () => {
			// côte = terre au ras de l'eau (couches 0 et 1) qui vient du monde généré : les kubes posés par les joueurs (ponts,
			// chemins dans la mer) ne comptent pas, ni les îles mirages (coque de kubes invisibles, Coffres au cœur sur les couches
			// 1 et 2 : les Coffres du monde généré sont posés sur le sol des îles, plus haut) : seules les vraies îles ont un fond
			// qui remonte autour d'elles
			const placed = s.edited ? (x, y, z) => s.edited(x0 + x, y0 + y, z) : () => false;
			const land = (x, y, z) => { const v = getN(x, y, z); return v !== 0 && v !== waterId && v !== chestId && kind[v] !== K_INVISIBLE && !placed(x, y, z); };
			const m = new Float32Array(CW * CW);
			// musée : l'archive mêle le terrain d'origine et les constructions des joueurs, sans rien pour les distinguer (tout est sur
			// la couche 1, l'eau dessous). La largeur les sépare : n'est côte que la terre qui tient dans un carré plein de 5 x 5 kubes
			// (ouverture : érosion puis dilatation). Les ponts et chemins dans la mer, larges d'un ou deux kubes, n'en ont plus.
			const R = s.archive ? 2 : 0, M = 2 * R, LW = CW + 2 * M;   // marge M : l'ouverture regarde jusqu'à 2R cases autour
			const L = new Uint8Array(LW * LW);
			for (let j = 0; j < LW; j++)
				for (let i = 0; i < LW; i++) {
					const x = i - COAST - M, y = j - COAST - M;
					L[i + j * LW] = land(x, y, 0) || land(x, y, 1) ? 1 : 0;
				}
			if (R) {
				// filtre carré séparable : min (érosion) ou max (dilatation) sur 2R + 1 cases, en lignes puis en colonnes
				const pass = (src, take) => {
					const t = new Uint8Array(LW * LW), o = new Uint8Array(LW * LW);
					for (let j = 0; j < LW; j++)
						for (let i = 0; i < LW; i++) {
							let v = take ? 0 : 1;
							for (let d = -R; d <= R; d++) { const q = i + d < 0 || i + d >= LW ? 0 : src[i + d + j * LW]; v = take ? v | q : v & q; }
							t[i + j * LW] = v;
						}
					for (let j = 0; j < LW; j++)
						for (let i = 0; i < LW; i++) {
							let v = take ? 0 : 1;
							for (let d = -R; d <= R; d++) { const q = j + d < 0 || j + d >= LW ? 0 : t[i + (j + d) * LW]; v = take ? v | q : v & q; }
							o[i + j * LW] = v;
						}
					return o;
				};
				const open = pass(pass(L, false), true);
				for (let k = 0; k < L.length; k++) L[k] &= open[k];
			}
			for (let j = 0; j < CW; j++)
				for (let i = 0; i < CW; i++) m[i + j * CW] = L[i + M + (j + M) * LW] ? 0 : COAST;
			// distance de chanfrein en deux passes (1 de côté, 1,41 en diagonale)
			const D = Math.SQRT2;
			for (let j = 0; j < CW; j++)
				for (let i = 0; i < CW; i++) {
					const k = i + j * CW;
					let v = m[k];
					if (i > 0) v = Math.min(v, m[k - 1] + 1);
					if (j > 0) {
						v = Math.min(v, m[k - CW] + 1);
						if (i > 0) v = Math.min(v, m[k - CW - 1] + D);
						if (i < CW - 1) v = Math.min(v, m[k - CW + 1] + D);
					}
					m[k] = v;
				}
			for (let j = CW - 1; j >= 0; j--)
				for (let i = CW - 1; i >= 0; i--) {
					const k = i + j * CW;
					let v = m[k];
					if (i < CW - 1) v = Math.min(v, m[k + 1] + 1);
					if (j < CW - 1) {
						v = Math.min(v, m[k + CW] + 1);
						if (i < CW - 1) v = Math.min(v, m[k + CW + 1] + D);
						if (i > 0) v = Math.min(v, m[k + CW - 1] + D);
					}
					m[k] = v;
				}
			return m;
		};
		// profondeur d'un coin (moyenne des 4 colonnes qui le touchent : elle varie en douceur), 0 sur la côte, 255 au large
		const coastAt = (cx, cy) => {
			coast ||= coastMap();
			const k = cx + COAST + (cy + COAST) * CW;
			return Math.round(Math.min(1, (coast[k] + coast[k - 1] + coast[k - CW] + coast[k - CW - 1]) / (4 * COAST)) * 255);
		};
		for (let y = 0; y < CH; y++)
			for (let x = 0; x < CH; x++) {
				const base = (lx0 + x) | ((ly0 + y) << 8);
				// ombre portée : tout ce qui est sous le premier "trou" est à l'ombre
				let z = ZSIZE - 1;
				while (z >= 0 && rd(base | (z << 16)) === 0) z--;
				if (z < 0) continue;
				let zb = z;
				while (zb > 0 && rd(base | ((zb - 1) << 16)) !== 0) zb--;
				for (; z >= 0; z--) {
					const id = rd(base | (z << 16));
					if (id === 0) continue;
					const b = blocks[id];
					if (!b) continue;
					const k = kind[id];
					const sh = z < zb ? b.shadeS : b.shade;
					for (let f = 0; f < 6; f++) {
						const F = FACES[f];
						const nid = getN(x + F.n[0], y + F.n[1], z + F.n[2]);
						if (nid !== 0) {
							const nk = kind[nid];
							if (nk === K_SOLID) continue;
							if (k === K_ALPHA) {
								// Render3D.hx (isTransparent2) : un kube à trous (herbes, feuillages) garde ses faces contre
								// un autre kube à trous, même identique ; sinon un champ d'herbes se vide selon l'angle de vue
								if (nk === K_SPECIAL) continue;
							} else if (nid === id) continue;
						}
						if (f === 5 && z === 0) continue;
						const shade = Math.min(255, Math.round(sh[F.s] * 200));
						if (k === K_SPECIAL) {
							const si = specialIndex[id];
							for (const cr of F.c) special.push(x + cr[0], y + cr[1], z + cr[2], si, cr[3] | (cr[4] << 1), shade);
							continue;
						}
						const tile = f === 4 ? b.up : f === 5 ? b.down : b.side;
						let flags = 0;
						if (b.anim) flags |= (b.anim === 48 ? 1 : 2) << 2;
						if (k === K_INVISIBLE) { flags |= 16; mirage = true; }
						const out = k === K_ALPHA ? alpha : opaque;
						// matériau (lunettes « shaders ») : face, eau, feuillage / herbe, lave
						const leaf = this.leafy[id];
						const ocean = f === 4 && z === 0 && id === waterId;   // surface de l'océan de base
						const mat = f | (id === waterId ? 8 : 0) | (leaf ? 16 : 0) | (id === this.lavaId ? 32 : 0) | (this.glowy[id] ? 64 : 0) | (ocean ? 128 : 0);
						// occlusion par sommet (« smooth lighting ») : les 3 kubes voisins du coin, dans la couche devant la face
						const ox = x + F.n[0], oy = y + F.n[1], oz = z + F.n[2], ta = F.t[0], tb = F.t[1];
						for (const cr of F.c) {
							const da = cr[ta] ? 1 : -1, db = cr[tb] ? 1 : -1;
							const ea = [0, 0, 0], eb = [0, 0, 0]; ea[ta] = da; eb[tb] = db;
							const s1 = solid(ox + ea[0], oy + ea[1], oz + ea[2]), s2 = solid(ox + eb[0], oy + eb[1], oz + eb[2]);
							const ao = s1 && s2 ? 0 : 3 - s1 - s2 - solid(ox + ea[0] + eb[0], oy + ea[1] + eb[1], oz + ea[2] + eb[2]);
							// herbes : seuls les sommets du haut ondulent ; océan : profondeur au lieu de l'occlusion
							out.push(x + cr[0], y + cr[1], z + cr[2], tile, flags | cr[3] | (cr[4] << 1) | (leaf && held(x + cr[0], y + cr[1], z + cr[2]) ? 32 : 0), shade, leaf === 2 && !cr[2] ? mat & ~16 : mat,
								ocean ? coastAt(x + cr[0], y + cr[1]) : ao * 85, glowAt ? glowAt(ox, oy, oz, ea, eb, 0) : 0, glowAt ? glowAt(ox, oy, oz, ea, eb, 1) : 0);
						}
					}
				}
			}
		// rayons X : le terrain caché se devine quand même, en transparence (passe « fantôme » de render) : seulement ses surfaces, là
		// où il touche le vide, une grotte ou l'eau (pas entre deux kubes cachés, ni contre une tuile pas chargée)
		let ghost = null;
		if (hide) {
			ghost = new Buf(1 << 14);
			const raw = (x, y, z) => {
				if (z < 0 || z >= ZSIZE) return 0;
				if (x >= 0 && x < CH && y >= 0 && y < CH) return data[(lx0 + x) | ((ly0 + y) << 8) | (z << 16)];
				const v = s.get(x0 + x, y0 + y, z);
				return v < 0 ? -1 : v;
			};
			for (let y = 0; y < CH; y++)
				for (let x = 0; x < CH; x++) {
					const base = (lx0 + x) | ((ly0 + y) << 8);
					for (let z = 0; z < ZSIZE; z++) {
						const id = data[base | (z << 16)];
						if (!ghostOf[id]) continue;
						const b = blocks[id];
						if (!b) continue;
						for (let f = 0; f < 6; f++) {
							const F = FACES[f];
							const n = raw(x + F.n[0], y + F.n[1], z + F.n[2]);
							if (n < 0 || ghostOf[n] || (n !== 0 && !hid(n, z + F.n[2]) && kind[n] === K_SOLID)) continue;
							if (f === 5 && z === 0) continue;
							const shade = Math.min(255, Math.round(b.shade[F.s] * 200));
							const tile = f === 4 ? b.up : f === 5 ? b.down : b.side;
							const flags = b.anim ? (b.anim === 48 ? 1 : 2) << 2 : 0;
							for (const cr of F.c) ghost.push(x + cr[0], y + cr[1], z + cr[2], tile, flags | cr[3] | (cr[4] << 1), shade, f, 255, 0, 0);
						}
					}
				}
		}
		this._freeChunk(c);
		c.opaque = this._upload(opaque);
		c.alpha = this._upload(alpha);
		c.special = this._upload(special);
		if (c.special) this._specialSetup(c.special, special);
		c.ghost = ghost ? this._upload(ghost) : null;
		c.mirage = mirage;
		c.dirty = false;
		c.built = true;
	}

	// lumière des kubes (Montre Kwatch) : la lave et les kubes Lumière éclairent autour d'eux, comme les torches d'un jeu de
	// kubes : la lumière part de chaque source et perd un niveau par kube traversé (contournant les murs, pas à travers).
	// Calculé autour du tronçon (marge GLOW_R) seulement s'il y a une source ; renvoie la lumière d'un sommet (0..255),
	// moyenne des 4 cases devant la face qui touchent le coin (comme l'occlusion), ou null s'il n'y a aucune source
	_glowField(x0, y0, kind) {
		const R = GLOW_R, W = CH + 2 * R, A = W * W, lavaId = this.lavaId, lightId = this.lightId, s = this.store;
		const vox = new Uint8Array(A * ZSIZE);
		let any = false;
		for (let j = 0; j < W; j++)
			for (let i = 0; i < W; i++) {
				const wx = x0 + i - R, wy = y0 + j - R;
				const zone = s.getZone(wx >> 8, wy >> 8);
				if (!zone) continue;
				const d = zone.blocks, base = (wx & 255) | ((wy & 255) << 8);
				for (let z = 0; z < ZSIZE; z++) {
					const v = d[base | (z << 16)];
					if (v === 0) continue;
					vox[i + j * W + z * A] = v;
					if (v === lavaId || v === lightId) any = true;
				}
			}
		if (!any) return null;
		const lv = [new Uint8Array(A * ZSIZE), new Uint8Array(A * ZSIZE)];
		const op = new Uint8Array(256);
		for (let v = 1; v < 256; v++) op[v] = kind[v] === K_SOLID ? 1 : 0;
		const src = [[lavaId, LAVA_LEVEL], [lightId, LIGHT_LEVEL]];
		for (let ch = 0; ch < 2; ch++) {
			const [sid, E] = src[ch], L = lv[ch];
			if (sid <= 0) continue;
			let q = [];
			for (let k = 0; k < vox.length; k++) if (vox[k] === sid) { L[k] = E; q.push(k); }
			// propagation en largeur, niveau par niveau
			while (q.length) {
				const nq = [];
				for (const k of q) {
					const l = L[k] - 1;
					if (l <= 0) continue;
					const i = k % W, j = ((k / W) | 0) % W, z = (k / A) | 0;
					const go = (n) => { if (!op[vox[n]] && L[n] < l) { L[n] = l; nq.push(n); } };
					if (i > 0) go(k - 1); if (i < W - 1) go(k + 1);
					if (j > 0) go(k - W); if (j < W - 1) go(k + W);
					if (z > 0) go(k - A); if (z < ZSIZE - 1) go(k + A);
				}
				q = nq;
			}
		}
		const MAXL = [LAVA_LEVEL, LIGHT_LEVEL];
		return (ox, oy, oz, ea, eb, ch) => {
			const L = lv[ch];
			let sum = 0, cnt = 0;
			const cell = (x, y, z) => {
				x += R; y += R;
				if (z < 0 || z >= ZSIZE || x < 0 || y < 0 || x >= W || y >= W) return;
				const k = x + y * W + z * A;
				if (op[vox[k]] && !L[k]) return;   // mur : n'entre pas dans la moyenne
				sum += L[k]; cnt++;
			};
			cell(ox, oy, oz);
			cell(ox + ea[0], oy + ea[1], oz + ea[2]);
			cell(ox + eb[0], oy + eb[1], oz + eb[2]);
			cell(ox + ea[0] + eb[0], oy + ea[1] + eb[1], oz + ea[2] + eb[2]);
			return cnt ? Math.min(255, Math.round(sum / cnt / MAXL[ch] * 255)) : 0;
		};
	}

	_upload(buf) {
		if (buf.n === 0) return null;
		const gl = this.gl;
		const quads = buf.n / 48;
		this._ensureIndices(quads);
		const vao = gl.createVertexArray();
		gl.bindVertexArray(vao);
		const vb = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, vb);
		gl.bufferData(gl.ARRAY_BUFFER, buf.a.subarray(0, buf.n), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_BYTE, 12, 0);
		gl.enableVertexAttribArray(1);
		gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, 12, 4);
		gl.enableVertexAttribArray(2);
		gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_BYTE, 12, 8);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
		gl.bindVertexArray(null);
		return { vao, buf: vb, count: quads * 6 };
	}

	// kubes spéciaux (verre teinté) : comme Flash, toutes leurs faces sont dessinées en transparence, les unes à travers les
	// autres (on voit l'intérieur d'un tunnel de verre, le fond derrière la façade). Il faut les peindre du plus loin au plus
	// proche : chaque tronçon garde le centre de ses faces et son propre tampon d'indices, retrié quand la caméra bouge
	_specialSetup(part, buf) {
		const gl = this.gl, n = buf.n / 48, A = buf.a;
		const ctr = new Float32Array(n * 3);
		for (let q = 0; q < n; q++)
			for (let k = 0; k < 3; k++) {
				let v = 0;
				for (let j = 0; j < 4; j++) v += A[q * 48 + j * 12 + k];
				ctr[q * 3 + k] = v / 4;
			}
		part.ctr = ctr;
		part.order = new Uint32Array(n);
		part.idx = new Uint32Array(n * 6);
		part.key = new Float32Array(n);
		part.sortedAt = null;
		part.ibuf = gl.createBuffer();
		gl.bindVertexArray(part.vao);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibuf);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.idx.byteLength, gl.DYNAMIC_DRAW);
		gl.bindVertexArray(null);
	}

	// trie les faces d'un tronçon du plus loin au plus proche (lx, ly, lz : la caméra dans le repère du tronçon)
	_specialSort(part, lx, ly, lz) {
		const p = part.sortedAt;
		if (p && Math.abs(p[0] - lx) + Math.abs(p[1] - ly) + Math.abs(p[2] - lz) < 0.05) return;
		part.sortedAt = [lx, ly, lz];
		const { ctr, order, idx, key } = part, n = order.length;
		for (let q = 0; q < n; q++) {
			const dx = ctr[q * 3] - lx, dy = ctr[q * 3 + 1] - ly, dz = ctr[q * 3 + 2] - lz;
			key[q] = dx * dx + dy * dy + dz * dz;
			order[q] = q;
		}
		order.sort((a, b) => key[b] - key[a]);
		for (let i = 0; i < n; i++) {
			const v = order[i] * 4, o = i * 6;
			idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v; idx[o + 4] = v + 2; idx[o + 5] = v + 3;
		}
		const gl = this.gl;
		gl.bindVertexArray(part.vao);
		gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, idx);
	}

	// distance de vue (option admin) : le brouillard recule avec elle ; 96 = rendu d'origine
	setViewDist(d) {
		this.viewDist = d;
		this.fogD2 = d === 96 ? 8160 : (d - 6) * (d - 6);
	}

	// taille affichée relue au plus toutes les 30 images, ou tout de suite après un changement de fenêtre / plein écran / zoom
	// (invalidateSize) : getBoundingClientRect à chaque image forçait une mise en page complète de la page à chaque image
	invalidateSize() { this._rect = null; }
	resize() {
		const c = this.canvas;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		if (!this._sizeWatch) {
			this._sizeWatch = true;
			const inv = () => this.invalidateSize();
			window.addEventListener('resize', inv);
			document.addEventListener('fullscreenchange', inv);
		}
		// taille réellement affichée (le zoom du jeu agrandit le canvas par une transformation CSS)
		if (!this._rect || ++this._rectAge > 30) { this._rect = c.getBoundingClientRect(); this._rectAge = 0; }
		const r = this._rect;
		const cw = r.width || c.clientWidth, chh = r.height || c.clientHeight;
		const k = Math.min(dpr, this.maxSize / Math.max(cw, chh, 1));
		let w = Math.max(1, Math.round(cw * k)), h = Math.max(1, Math.round(chh * k));
		if (this.forceSize) { w = this.forceSize.w; h = this.forceSize.h; }   // photo HD
		if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
	}

	// rel : matrice centrée sur la caméra (pour la carte graphique). Loin du centre du monde (36 000 kubes),
	// les nombres 32 bits du GPU ne sont précis qu'à 0,004 près : avec des coordonnées absolues, les sommets
	// tremblent et des triangles parasites apparaissent. On soustrait donc la position de la caméra ici, en 64 bits.
	camera(cam, rel = false) {
		const a = cam.angle, half = this.fov / 2;
		const fx = Math.cos(a), fy = Math.sin(a);   // devant
		const rx = -fy, ry = fx;                     // droite (angle croissant = tourner à droite)
		const e = rel ? [0, 0, 0] : [cam.x, cam.y, cam.z];
		let sx, sy;
		if (this.vfov) {
			// vue large : champ vertical fixe, l'horizontal s'élargit avec la forme de l'écran (comme les jeux actuels)
			sy = 1 / Math.tan(this.vfov * Math.PI / 360);
			sx = sy * this.bufH / this.bufW;
		} else if (this.anyShape && this.bufW * 3 > this.bufH * 4) {
			// téléphone couché : la hauteur de vue du jeu d'origine (400 x 300), l'horizontale s'élargit (sinon, 60° de large sur un
			// écran très allongé ne montre qu'une bande du décor)
			sy = Math.cos(half) / Math.sin(0.75 * half);
			sx = sy * this.bufH / this.bufW;
		} else {
			sx = 1 / Math.tan(half);
			sy = Math.cos(half) / Math.sin((this.bufH / this.bufW) * half);
		}
		// regard haut/bas : vraie rotation de la caméra, comme Render3D.hx (cible = position + (cos a, sin a, angleZ)).
		// Le moteur logiciel de 2010 décalait l'image (Render.hx), ce qui déforme beaucoup aux extrêmes.
		const p = Math.atan(cam.angleZ), cp = Math.cos(p), sp = Math.sin(p);
		const F = [cp * fx, cp * fy, sp];             // regard
		const U = [-sp * fx, -sp * fy, cp];           // haut de l'écran
		const dot = (v, w) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
		const near = 0.05, far = Math.max(256, this.viewDist + 64);
		this.camNear = near; this.camFar = far; this.camSy = sy;   // pour la passe des lunettes
		const A = (far + near) / (near - far), Bc = 2 * far * near / (near - far);
		const xv = [rx, ry, 0, -(rx * e[0] + ry * e[1])];
		const yv = [U[0], U[1], U[2], -dot(U, e)];
		const zv = [-F[0], -F[1], -F[2], dot(F, e)];
		const rows = [
			xv.map(v => v * sx),
			yv.map(v => v * sy),
			zv.map((v, i) => A * v + (i === 3 ? Bc : 0)),
			zv.map(v => -v),
		];
		const pv = rel ? new Float32Array(16) : new Float64Array(16);
		for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) pv[c * 4 + r] = rows[r][c];
		return { eye: [cam.x, cam.y, cam.z], pv };
	}

	// rayon depuis la souris (coordonnées CSS relatives au canvas) — comme Render3D.pick
	pick(cam, mx, my, empty, maxDist = 7) {
		const c = this.canvas;
		const { eye, pv } = this.camera(cam);
		const inv = invert(pv);
		const nx = (mx / c.clientWidth) * 2 - 1, ny = 1 - (my / c.clientHeight) * 2;
		const tr = (x, y, z) => {
			const w = inv[3] * x + inv[7] * y + inv[11] * z + inv[15];
			return [(inv[0] * x + inv[4] * y + inv[8] * z + inv[12]) / w, (inv[1] * x + inv[5] * y + inv[9] * z + inv[13]) / w, (inv[2] * x + inv[6] * y + inv[10] * z + inv[14]) / w];
		};
		const p0 = tr(nx, ny, -1), p1 = tr(nx, ny, 1);
		let dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
		const l = Math.hypot(dx, dy, dz);
		dx /= l; dy /= l; dz /= l;
		// parcours voxel par voxel (DDA)
		let x = Math.floor(eye[0]), y = Math.floor(eye[1]), z = Math.floor(eye[2]);
		const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
		const tdx = Math.abs(1 / dx), tdy = Math.abs(1 / dy), tdz = Math.abs(1 / dz);
		let tmx = sx > 0 ? (x + 1 - eye[0]) * tdx : (eye[0] - x) * tdx;
		let tmy = sy > 0 ? (y + 1 - eye[1]) * tdy : (eye[1] - y) * tdy;
		let tmz = sz > 0 ? (z + 1 - eye[2]) * tdz : (eye[2] - z) * tdz;
		if (!isFinite(tmx)) tmx = Infinity;
		if (!isFinite(tmy)) tmy = Infinity;
		if (!isFinite(tmz)) tmz = Infinity;
		let ox = null, oy = null, oz = null, t = 0;
		while (t < maxDist) {
			const id = this.store.get(x, y, z);
			if (id < 0) return null;
			if (id > 0) {
				if (empty) return ox === null ? null : { x: ox, y: oy, z: oz, id: 0, hit: { x, y, z } };
				return { x, y, z, id };
			}
			ox = x; oy = y; oz = z;
			if (tmx < tmy && tmx < tmz) { x += sx; t = tmx; tmx += tdx; }
			else if (tmy < tmz) { y += sy; t = tmy; tmy += tdy; }
			else { z += sz; t = tmz; tmz += tdz; }
		}
		return null;
	}

	render(cam, opts) {
		const gl = this.gl;
		this.resize();
		// taille du rendu : 300 lignes comme l'original (largeur selon la forme de l'écran), ou pleine résolution en HD
		const cw = this.canvas.width, ch = this.canvas.height;
		if (this.hd) { this.bufW = cw; this.bufH = ch; }
		else if (this.anyShape && ch > cw) { this.bufW = 300; this.bufH = Math.round(300 * ch / cw); }   // téléphone debout : 300 colonnes
		else { this.bufH = 300; this.bufW = Math.max(1, Math.round(300 * cw / ch)); }
		this._allocFB(this.bufW, this.bufH);
		const lux = this.fx && !opts.skyOnly ? this._luxParams() : null;
		if (lux) {
			this.gl.activeTexture(this.gl.TEXTURE2); this.gl.bindTexture(this.gl.TEXTURE_2D, null); this.gl.activeTexture(this.gl.TEXTURE0);
			this._shadowPass([cam.x, cam.y, cam.z], opts.time || 0, lux.sun);
		}
		const low = opts.low && !this.hd;
		const vw = low ? this.bufW >> 1 : this.bufW, vh = low ? this.bufH >> 1 : this.bufH;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
		gl.viewport(0, 0, vw, vh);
		const { eye, pv } = this.camera(cam, true);
		this.eye = eye;
		this.lastPV = pv;
		const sky = opts.sky;
		const setSky = u => {
			gl.uniform3fv(u.uSkyCol, sky.col);
			gl.uniform3fv(u.uSkyCol2, sky.col2);
			gl.uniform1f(u.uSkyDy, cam.angleZ / (Math.PI / 2));
			gl.uniform2f(u.uView, vw, vh);
		};

		// ciel
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);
		gl.useProgram(this.skyProg.p);
		setSky(this.skyProg.u);
		gl.bindVertexArray(this.quadVao);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

		// tronçons visibles (du plus proche au plus loin)
		const list = [];
		const fx = Math.cos(cam.angle), fy = Math.sin(cam.angle);
		// skyOnly : écran de mort (noyade, lave) — seulement le ciel, comme l'original, tant que le message est affiché
		for (const c of opts.skyOnly ? [] : this.chunks.values()) {
			if (!c.opaque && !c.alpha && !c.special && !c.ghost) continue;
			const cx = c.cx * CH + CH / 2 - eye[0], cy = c.cy * CH + CH / 2 - eye[1];
			const d = Math.hypot(cx, cy);
			// élimination grossière derrière la caméra
			if (d > CH && (cx * fx + cy * fy) / d < (this.vfov ? (this.vfov > 100 ? -0.97 : -0.85) : -0.55)) continue;
			// far : tout entier au-delà du brouillard (GLASS_BONUS), seulement vu à travers le verre teinté
			list.push({ c, d, far: d - CH * 0.71 > Math.sqrt(this.fogD2) });
		}
		list.sort((a, b) => a.d - b.d);

		const P = this.prog, u = P.u;
		gl.useProgram(P.p);
		gl.uniformMatrix4fv(u.uProj, false, pv);
		gl.uniform3f(u.uEye, 0, 0, 0);   // tout est exprimé par rapport à la caméra
		gl.uniform1f(u.uTime, opts.time);
		gl.uniform1f(u.uFogD2, this.fogD2);
		gl.uniform1i(u.uMaxLod, this.maxLod);
		gl.uniform1f(u.uBright, 0);
		gl.uniform1f(u.uAlpha, 1);
		gl.uniform1i(u.uMode, 0);
		gl.uniform1i(u.uLux, lux ? 1 : 0);
		if (u.uSandTile) gl.uniform1i(u.uSandTile, this.sandTile);   // fond marin (lunettes « shaders »)
		if (lux) {
			gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.uniform1i(u.uShadow, 2);
			gl.uniformMatrix4fv(u.uLPV, false, this.lpv);
			gl.uniform1f(u.uShadowTexel, this.shadowTexel);
			gl.uniform3fv(u.uSun, lux.sun); gl.uniform3fv(u.uSunCol, lux.sunCol); gl.uniform3fv(u.uAmb, lux.amb);
			gl.uniform3fv(u.uSkyTop, lux.top); gl.uniform3fv(u.uSkyHor, lux.hor);
			gl.uniform1f(u.uExp, lux.exp); gl.uniform1f(u.uNight, lux.night);
			gl.uniform3f(u.uEyeW, cam.x % 4096, cam.y % 4096, cam.z);
			// ronds dans l'eau (js/game.js stepRipples) : 8 au plus, par rapport à la caméra
			if (u.uRip) {
				const R = this._rip || (this._rip = new Float32Array(32)), A = this._ripA || (this._ripA = new Float32Array(8));
				const list = opts.ripples || [];
				for (let i = 0; i < 8; i++) {
					const q = list[i];
					if (q) { R[i * 4] = q.x - cam.x; R[i * 4 + 1] = q.y - cam.y; R[i * 4 + 2] = q.z - cam.z; R[i * 4 + 3] = opts.time - q.t; A[i] = q.a; }
					else { R[i * 4 + 3] = -1; A[i] = 0; }
				}
				gl.uniform4fv(u.uRip, R); gl.uniform1fv(u.uRipA, A);
			}
			gl.activeTexture(gl.TEXTURE0);
		}
		gl.uniform4fv(u.uSpecial, this.specialColors);
		gl.uniform1fv(u.uSpecialMult, this.specialMult);
		setSky(u);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.uniform1i(u.uTex, 0);
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.depthMask(true);
		gl.enable(gl.CULL_FACE);
		gl.cullFace(gl.FRONT);   // repère miroir : les faces visibles sont dans l'autre sens
		let tris = 0;
		for (const { c, far } of list) {
			if (!c.opaque || far) continue;
			gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
			gl.bindVertexArray(c.opaque.vao);
			gl.drawElements(gl.TRIANGLES, c.opaque.count, gl.UNSIGNED_INT, 0);
			tris += c.opaque.count / 3;
		}
		// kubes à trous (feuillages, herbes) : comme Render3D.hx, chaque kube garde ses faces contre ses voisins à trous,
		// chacune avec son propre ombrage ; l'élimination des faces arrière n'en montre qu'une à la fois (pas de rayures)
		for (const { c, far } of list) {
			if (!c.alpha || far) continue;
			gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
			gl.bindVertexArray(c.alpha.vao);
			gl.drawElements(gl.TRIANGLES, c.alpha.count, gl.UNSIGNED_INT, 0);
			tris += c.alpha.count / 3;
		}

		// les autres joueurs (avant les kubes spéciaux, pour être vus à travers le verre teinté)
		if (!opts.skyOnly && ((opts.avatars && opts.avatars.length) || (opts.particles && opts.particles.length))) {
			this._drawAvatars(opts.avatars || [], pv, setSky, opts.particles, !!lux);
			gl.useProgram(P.p);
			gl.enable(gl.CULL_FACE);
		}

		// à travers le verre teinté (« bug » du jeu Flash, gardé) : le brouillard va jusqu'au bout du monde envoyé (une demi-zone de plus). Les kubes
		// spéciaux marquent le stencil là où ils sont devant, puis le monde y est redessiné avec un brouillard plus loin (les tronçons
		// « far », au-delà du brouillard, seulement là). Même rendu avec ou sans les lunettes « shaders ».
		// « jumelles » : un kube mirage a la couleur du ciel, mais vu à travers un kube spécial (Ombre, Lumière...) il se montre, même
		// devant le ciel : les kubes mirages des tronçons qui en ont y sont redessinés (uMode 2), à leur place exacte (même profondeur)
		if (list.some(e => e.c.special && !e.far)) {
			gl.enable(gl.STENCIL_TEST);
			gl.stencilFunc(gl.ALWAYS, 1, 0xff);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
			gl.colorMask(false, false, false, false);
			gl.depthMask(false);
			gl.uniform1i(u.uMode, 1);
			for (const { c, far } of list) {
				if (!c.special || far) continue;   // un verre perdu dans le brouillard ne montre rien derrière lui
				gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
				gl.bindVertexArray(c.special.vao);
				gl.drawElements(gl.TRIANGLES, c.special.count, gl.UNSIGNED_INT, 0);
			}
			gl.colorMask(true, true, true, true);
			gl.stencilFunc(gl.EQUAL, 1, 0xff);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
			gl.depthMask(true);
			gl.uniform1i(u.uMode, 0);
			// brouillard opaque au bout du monde envoyé par le serveur (vision.js : distance de vue + VIS_PAD + GLASS_BONUS) : ce qui
			// est au-delà de la vue normale se devine et s'efface en douceur, sans être coupé net (avant : × 2, beaucoup trop visible)
			const fogFar = this.viewDist + VIS_PAD + GLASS_BONUS;
			gl.uniform1f(u.uFogD2, fogFar * fogFar);
			for (const part of ['opaque', 'alpha'])
				for (const { c } of list) {
					if (!c[part]) continue;
					gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
					gl.bindVertexArray(c[part].vao);
					gl.drawElements(gl.TRIANGLES, c[part].count, gl.UNSIGNED_INT, 0);
					tris += c[part].count / 3;
				}
			if (list.some(e => e.c.mirage && e.c.opaque)) {
				gl.depthMask(false);
				gl.uniform1i(u.uMode, 2);
				for (const { c } of list) {
					if (!c.mirage || !c.opaque) continue;
					gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
					gl.bindVertexArray(c.opaque.vao);
					gl.drawElements(gl.TRIANGLES, c.opaque.count, gl.UNSIGNED_INT, 0);
				}
			}
			gl.uniform1f(u.uFogD2, this.fogD2);
			gl.disable(gl.STENCIL_TEST);
			gl.depthMask(true);
		}

		// kubes spéciaux (verre teinté) : comme Flash, toutes les faces se voient les unes à travers les autres (l'intérieur d'un
		// tunnel de verre, le fond derrière la façade), peintes du plus loin au plus proche (tronçons, puis faces de chaque tronçon)
		gl.uniform1i(u.uMode, 1);
		gl.depthMask(false);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		for (let i = list.length - 1; i >= 0; i--) {
			const { c } = list[i];
			if (!c.special) continue;
			const ox = c.cx * CH - eye[0], oy = c.cy * CH - eye[1], oz = -eye[2];
			gl.uniform3f(u.uOrigin, ox, oy, oz);
			this._specialSort(c.special, -ox, -oy, -oz);
			gl.bindVertexArray(c.special.vao);
			gl.drawElements(gl.TRIANGLES, c.special.count, gl.UNSIGNED_INT, 0);
			tris += c.special.count / 3;
		}
		gl.depthMask(true);
		gl.uniform1i(u.uMode, 0);

		// rayons X : le sol caché, en transparence (du plus loin au plus proche), derrière ce qui est vraiment là ; l'alpha de
		// l'image n'est pas touché (la passe finale des lunettes y lit « ciel » ou non)
		if (this.xray) {
			gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
			gl.depthMask(false);
			gl.uniform1f(u.uAlpha, XRAY_ALPHA);
			for (let i = list.length - 1; i >= 0; i--) {
				const c = list[i].c;
				if (!c.ghost) continue;
				gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
				gl.bindVertexArray(c.ghost.vao);
				gl.drawElements(gl.TRIANGLES, c.ghost.count, gl.UNSIGNED_INT, 0);
				tris += c.ghost.count / 3;
			}
			gl.uniform1f(u.uAlpha, 1);
			gl.depthMask(true);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		}

		// sélection
		if (opts.select) this._drawSelect(opts.select, u);

		gl.disable(gl.BLEND);
		gl.bindVertexArray(null);

		// fondu (noyade, lave, téléportation) : ColorTransform(1 + 2t, ..., +50t) de Kube.hx
		if (opts.fade) {
			const { col, t } = opts.fade;
			gl.disable(gl.DEPTH_TEST);
			gl.disable(gl.CULL_FACE);
			gl.enable(gl.BLEND);
			gl.useProgram(this.fadeProg.p);
			gl.bindVertexArray(this.quadVao);
			gl.blendFunc(gl.DST_COLOR, gl.ONE);
			gl.uniform4f(this.fadeProg.u.uColor, col[0] * 2 * t, col[1] * 2 * t, col[2] * 2 * t, 1);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.blendFunc(gl.ONE, gl.ONE);
			gl.uniform4f(this.fadeProg.u.uColor, col[0] * 50 * t / 255, col[1] * 50 * t / 255, col[2] * 50 * t / 255, 1);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.disable(gl.BLEND);
		}
		this.triCount = tris;

		// lunettes : effet sur l'image du monde (couleur + profondeur) avant la recopie
		let src = this.fbTex;
		if (this.fx && !opts.skyOnly) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.fxFb);
			gl.viewport(0, 0, vw, vh);
			gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
			const X = this.fxProg;
			gl.useProgram(X.p);
			gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fbDepth); gl.uniform1i(X.u.uDepth, 1);
			gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.fbTex); gl.uniform1i(X.u.uSrc, 0);
			gl.uniform2f(X.u.uSize, vw, vh);
			gl.uniform1f(X.u.uNear, this.camNear); gl.uniform1f(X.u.uFar, this.camFar);
			gl.uniform1f(X.u.uFocal, this.camSy * vh / 2);
			gl.uniform1f(X.u.uFogD2, this.fogD2); gl.uniform1f(X.u.uSat, this.tune().sat);
			setSky(X.u);   // ciel d'origine (SKYO) : le halo d'un kube presque effacé le lit comme celui du ciel
			gl.uniform1i(X.u.uFx, this.fx);
			gl.uniform1i(X.u.uXray, this.xray ? 1 : 0);
			if (lux) {
				gl.uniformMatrix4fv(X.u.uInvPV, false, new Float32Array(invert(pv)));
				gl.uniform3fv(X.u.uSun, lux.sun); gl.uniform3fv(X.u.uSunCol, lux.sunCol);
				gl.uniform3fv(X.u.uSkyTop, lux.top); gl.uniform3fv(X.u.uSkyHor, lux.hor);
				gl.uniform1f(X.u.uExp, lux.exp); gl.uniform1f(X.u.uNight, lux.night);
				// soleil à l'écran (pour les rayons)
				const L = lux.sun.map(v => v * 1000), cl = [0, 1, 2, 3].map(r => pv[r] * L[0] + pv[4 + r] * L[1] + pv[8 + r] * L[2] + pv[12 + r]);
				if (cl[3] > 0) {
					const sx = (cl[0] / cl[3] * 0.5 + 0.5) * vw, sy = (cl[1] / cl[3] * 0.5 + 0.5) * vh;
					const out = Math.max(0, Math.max(-sx, sx - vw) / vw, Math.max(-sy, sy - vh) / vh);
					gl.uniform3f(X.u.uSunScreen, sx, sy, Math.max(0, 1 - out * 2));
				} else gl.uniform3f(X.u.uSunScreen, 0, 0, 0);
			}
			gl.uniform1f(X.u.uTime, opts.time || 0);
			gl.bindVertexArray(this.quadVao);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);   // pas de boucle au prochain rendu
			src = this.fxTex;
		}

		// recopie à l'écran avec le flou d'origine (plus fort en mouvement)
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.CULL_FACE);
		gl.disable(gl.BLEND);
		const B = this.blitProg;
		gl.useProgram(B.p);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, src);
		gl.uniform1i(B.u.uSrc, 0);
		gl.uniform2f(B.u.uCanvas, this.canvas.width, this.canvas.height);
		gl.uniform2f(B.u.uSize, vw, vh);
		// un « pixel d'origine » = 1/300 de la hauteur de l'image
		gl.uniform1f(B.u.uPix, this.canvas.height / (this.hd ? 300 : this.bufH));
		// BlurFilter(2.5, 1.5, 2) en mouvement, BlurFilter(1.5, 0.5, 3) à l'arrêt -> écart-type équivalent
		if (this.hd) gl.uniform2f(B.u.uSigma, 0, 0);
		else if (low) gl.uniform2f(B.u.uSigma, 1.15, 0.65);
		else gl.uniform2f(B.u.uSigma, 0.6, 0.0);
		gl.bindVertexArray(this.quadVao);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		gl.bindVertexArray(null);
	}

	_initAvatars() {
		const gl = this.gl;
		this.avatarProg = compileAvatar(gl);
		this.avatarVao = avatarCube(gl);
		gl.bindVertexArray(null);
	}

	// avatars : [{ x, y, z (pieds), a (angle du regard), color: [r, g, b] }]
	_drawAvatars(list, pv, setSky, particles, lux) {
		const gl = this.gl, A = this.avatarProg, u = A.u, eye = this.eye;
		gl.useProgram(A.p);
		gl.uniform1i(u.uLux, lux ? 1 : 0);
		gl.uniformMatrix4fv(u.uProj, false, pv);
		gl.uniform1f(u.uFogD2, this.fogD2);
		gl.bindVertexArray(this.avatarVao);
		gl.disable(gl.CULL_FACE);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.uniform1i(u.uTex, 0);
		if (setSky) setSky(u);
		gl.uniform1f(u.uSpread, 0);
		for (const p of list) {
			const crouch = p.sneak || 0, sneakA = 0, mcRaise = (1 - Math.cos(sneakA)) * (NECK - HIP);
			// nage : le personnage s'enfonce, la surface de l'eau cache le bas du corps ; noyade / lave : il coule
			const origin = [p.x - eye[0], p.y - eye[1], p.z - eye[2] - mcRaise - 0.07 * crouch + (p.bob || 0) - (p.sink || 0)];
			// kube tenu en main (en petit) : sa texture, ou sa couleur s'il est en verre teinté ; rien pour la main vide
			const hb = p.held ? this.blocks[p.held] : null;
			const sp = hb && hb.kind === K_SPECIAL ? this.specialIndex[p.held] : -1;
			if (hb) {
				gl.uniform3i(u.uTiles, hb.side, hb.up, hb.down);
				const C = this.specialColors, m = sp >= 0 ? this.specialMult[sp] : 0;
				gl.uniform4f(u.uFlat, ...(sp >= 0 ? [C[sp * 4] * m, C[sp * 4 + 1] * m, C[sp * 4 + 2] * m, C[sp * 4 + 3]] : [0, 0, 0, 0]));
				gl.uniform1i(u.uMirage, hb.kind === K_INVISIBLE ? 1 : 0);
			}
			drawAvatar(gl, u, p, origin, !!hb, sp >= 0);
		}
		// gouttes de sueur (joueurs épuisés) : petits cubes bleu clair
		if (particles && particles.length) {
			gl.uniform1i(u.uPart, 7);
			gl.uniform2f(u.uRot, 1, 0);
			gl.uniform3f(u.uOff, 0, 0, 0);
			gl.uniform4f(u.uRotK, 0, 0, 0, 0); gl.uniform4f(u.uRoll, 0, 0, 0, 0); gl.uniform4f(u.uRotA, 0, 0, 0, 0); gl.uniform4f(u.uRotB, 0, 0, 0, 0);
			gl.uniform4f(u.uTint, 0, 0, 0, 0);
			for (const d of particles) {
				if (d.s <= 0) continue;
				gl.uniform3f(u.uOrigin, d.x - eye[0], d.y - eye[1], d.z - eye[2]);
				gl.uniform3f(u.uSize, d.s, d.s, d.s * 1.4);
				gl.drawArrays(gl.TRIANGLES, 0, 36);
			}
		}
		gl.bindVertexArray(null);
	}

	// position à l'écran (0..1) d'un point du monde, ou null s'il est derrière la caméra
	project(x, y, z) {
		const m = this.lastPV, e = this.eye;
		if (!m || !e) return null;
		const rx = x - e[0], ry = y - e[1], rz = z - e[2];
		const cx = m[0] * rx + m[4] * ry + m[8] * rz + m[12];
		const cy = m[1] * rx + m[5] * ry + m[9] * rz + m[13];
		const cw = m[3] * rx + m[7] * ry + m[11] * rz + m[15];
		if (cw <= 0.05) return null;
		return { x: (cx / cw + 1) / 2, y: (1 - cy / cw) / 2, d: cw };
	}

	_drawSelect(sel, u) {
		const gl = this.gl;
		const b = this.blocks[sel.id];
		if (!b) return;
		// kube invisible (îles mirages) survolé : rien, il doit rester invisible ; dans la main, il prend la couleur du ciel
		if (b.kind === K_INVISIBLE && !sel.ghost) return;
		// kube spécial (améthyste, rubis, ombre...) : verre teinté, même dans la main avant d'être posé
		const special = b.kind === K_SPECIAL;
		const buf = new Buf(256);
		for (let f = 0; f < 6; f++) {
			const F = FACES[f];
			const tile = special ? this.specialIndex[sel.id] : f === 4 ? b.up : f === 5 ? b.down : b.side;
			const shade = Math.round(b.shade[F.s] * 200);
			let flags = b.anim ? (b.anim === 48 ? 1 : 2) << 2 : 0;
			if (b.kind === K_INVISIBLE) flags |= 16;   // kube mirage : la couleur du ciel, même dans la main
			for (const cr of F.c) buf.push(cr[0], cr[1], cr[2], tile, flags | cr[3] | (cr[4] << 1), shade);
		}
		gl.bindVertexArray(this.selVao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.selBuf);
		gl.bufferData(gl.ARRAY_BUFFER, buf.a.subarray(0, buf.n), gl.DYNAMIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_BYTE, 12, 0);
		gl.enableVertexAttribArray(1);
		gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, 12, 4);
		gl.enableVertexAttribArray(2);
		gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_BYTE, 12, 8);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
		gl.uniform3f(u.uOrigin, sel.x - this.eye[0], sel.y - this.eye[1], sel.z - this.eye[2]);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		gl.enable(gl.POLYGON_OFFSET_FILL);
		gl.polygonOffset(-1, -4);
		// comme Kube.hx : le kube sélectionné (ou à poser) est dessiné plus clair (ombrage + 128/256)
		gl.uniform1f(u.uBright, 0.5);
		gl.uniform1f(u.uAlpha, 1);
		if (special) {
			gl.uniform1i(u.uMode, 1);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);   // couleur prémultipliée, comme les kubes spéciaux posés
			gl.depthMask(false);
		}
		gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_INT, 0);
		if (special) { gl.uniform1i(u.uMode, 0); gl.depthMask(true); }
		gl.disable(gl.POLYGON_OFFSET_FILL);
		gl.uniform1f(u.uBright, 0);
		gl.uniform1f(u.uAlpha, 1);
	}
}

export { CH };
