/**
 * Grass around the camera (2026-11-06; the grass kit since 2026-12-06), so close up the ground is a
 * sward rather than a texture with tufts dotted on it. Drawn entirely on the GPU: each clump's place
 * comes from its instance number on a grid that follows the camera (snapped to the grid, so clumps
 * stay put as it moves); maps of the tile say which grass grows there, how thick, tall, dry and in
 * flower, and in what colour.
 *
 * The clumps are the grass kit's (public/assets/hex/grass.glb, made in obsidian-katana flora/grass;
 * its integration note is flora/grass/MUNDI.md): textured strips of bundled blades plus a crown card
 * for cameras above, in seven types (meadow, flowers, prairie, prairie seed heads, tussock, reeds, reed
 * leaves). Each type is one draw per ring: LOD0 near the camera, LOD1 in a wider ring beyond, both
 * ending on ragged edges. A type whose kind isn't on the tile isn't drawn. The wind is hexwind.ts's
 * gusts, which the trees share. Crops in fields keep the old procedural blades, in rows.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LAYERS, L_DEPTH, L_FIELD, L_FIELDKIND, L_PATH, L_LUSH, L_HEDGE, L_ALPINE, type LocalMap } from './hexlocal.ts';
import { SWAY_GLSL, GUST_GLSL, gustUniforms, wind } from './hexwind.ts';
import { BIOME_GRASS, KIT_MEAN, type GrassKind } from './grasskit.ts';
import { ROCK } from './flora.ts';

/** Per tile: where grass grows and how, as textures over the map square. */
export interface GrassField {
  /** rgb the ground's colour (sqrt of linear), a how thick the grass is (bare ground and shade thin it). */
  col: THREE.DataTexture;
  /** Float: r the ground's height, g how tall, b a field, a which crop. */
  hgt: THREE.DataTexture;
  /** The kit's kinds: meadow, prairie, tussock, reeds (grasskit.ts). */
  kind: THREE.DataTexture;
  /** r density with its drifts, g tall (0..1), b dry, a flowering. */
  macro: THREE.DataTexture;
  /** rgb the biome's grass colour (sqrt of linear), a its height factor / 2. */
  tint: THREE.DataTexture;
  /** Which kinds grow anywhere on the tile, and the most of each (kind x density), and whether it has fields. */
  has: boolean[];
  wMax: number[];
  /** The land's lowest and highest ground on the tile (m). */
  hRange: [number, number];
  /** The most of each kind (x density) per COARSE-metre square of the map, 4 bytes a square, rows north. */
  coarse: Uint8Array; coarseN: number;
  /** The ground's lowest and highest per coarse square (m), 2 floats a square. */
  coarseH: Float32Array;
  fields: boolean;
}

const srgbLin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const hexLin = (hex: number): [number, number, number] => [srgbLin((hex >> 16) & 255), srgbLin((hex >> 8) & 255), srgbLin(hex & 255)];

/**
 * Build the grass maps from the ground: paint (linear RGB per sample, as the terrain is drawn),
 * grain (soil, stone, snow per sample: hexstyle.ts groundGrain), shade (0..1 crowns overhead, at
 * CANOPY resolution), and the water. The kinds, dryness, flowering and biome per sample come from
 * the generator (LocalMap.grass, hexlocal.ts).
 */
export function grassField(m: LocalMap, paint: Float32Array, grain: Float32Array, shade: Uint8Array, shadeRes: number,
  inFrame: (x: number, y: number) => boolean, cover?: Float32Array): GrassField {
  const R = m.res, N = R * R;
  const col = new Uint8Array(N * 4), hgt = new Float32Array(N * 4);
  const kind = new Uint8Array(N * 4), macro = new Uint8Array(N * 4), tint = new Uint8Array(N * 4);
  const has = [false, false, false, false], wMax = [0, 0, 0, 0];
  const CN = Math.ceil(m.size / COARSE), coarse = new Uint8Array(CN * CN * 4), cstep = m.size / (R - 1);
  const coarseH = new Float32Array(CN * CN * 2);
  for (let q = 0; q < CN * CN; q++) { coarseH[q * 2] = Infinity; coarseH[q * 2 + 1] = -Infinity; }
  let hLo = Infinity, hHi = -Infinity;
  let fields = false;
  // Per biome: its colour, height and floor, looked up once.
  const biomeOf: (readonly [number, number, number, number, number, number])[] = [];
  for (let b = 0; b < 64; b++) {
    const g = BIOME_GRASS[b];
    const [r, gg, bb] = hexLin(g?.colour ?? 0x56703a);
    biomeOf.push([Math.sqrt(r), Math.sqrt(gg), Math.sqrt(bb), g?.height ?? 1, g?.floor ?? 0.7, g?.dry ?? 1]);
  }
  const G = m.grass;
  // Rocks (hexrocks.ts): no grass under them, as a share of each sample the footprints cover (0.7 of a rock's radius).
  const rockCov = new Float32Array(N), cs = m.size / (R - 1);
  for (let t = 0; t < m.trees.length; t += 6) {
    if (m.trees[t + 4] !== ROCK) continue;
    const i = Math.round((m.trees[t] + m.size / 2) / cs), j = Math.round((m.trees[t + 1] + m.size / 2) / cs);
    if (i < 0 || j < 0 || i >= R || j >= R) continue;
    rockCov[j * R + i] += Math.PI * (0.35 * m.trees[t + 3]) ** 2 / (cs * cs);
  }
  for (let v = 0; v < N; v++) {
    const L = v * LAYERS, ly = (k: number) => m.layers[L + k];
    const i = v % R, j = (v / R) | 0;
    const sh = shade[Math.min(shadeRes - 1, Math.floor((j + 0.5) / R * shadeRes)) * shadeRes + Math.min(shadeRes - 1, Math.floor((i + 0.5) / R * shadeRes))] / 255;
    const h = m.heights[v];
    const wet = ly(L_DEPTH) > 0 || (m.sea && h < 0.3) || (!Number.isNaN(m.lakeLevel) && m.lakeMask[v] > 0.5 && h < m.lakeLevel + 0.2);
    const bare = Math.max(grain[v * 3], grain[v * 3 + 1], grain[v * 3 + 2] * 1.4, ly(L_PATH));
    const field = ly(L_FIELD);
    // (Only on the tile: outside it is the blurred backdrop of the neighbours.)
    const on = inFrame(-m.size / 2 + i * m.size / (R - 1), -m.size / 2 + j * m.size / (R - 1));
    let dens = wet || !on ? 0 : Math.max(0, 1 - bare * 1.35) * (1 - 0.75 * sh) * (1 - Math.min(0.9, rockCov[v]));
    // Sparse and short where it is cold up high; tall and lush in wet meadows; crops tall and even.
    let tall = 0.32 + 0.4 * ly(L_LUSH) - 0.15 * ly(L_ALPINE) + 0.25 * ly(L_HEDGE);
    const inField = field > 0.5 && on;
    if (inField) { dens = Math.max(dens, 0.95); tall = 0.85; fields = true; }
    // The ground's colour: what the clumps' roots and far ends blend into, and the crops' colour.
    col[v * 4] = Math.round(255 * Math.sqrt(Math.min(1, paint[v * 3])));
    col[v * 4 + 1] = Math.round(255 * Math.sqrt(Math.min(1, paint[v * 3 + 1])));
    col[v * 4 + 2] = Math.round(255 * Math.sqrt(Math.min(1, paint[v * 3 + 2])));
    col[v * 4 + 3] = Math.round(255 * Math.min(1, dens));
    // (r: ground, g: blade height, b: a field, a: which crop, which also turns its rows.)
    hgt[v * 4] = h;
    hgt[v * 4 + 1] = Math.max(0.12, tall);
    hgt[v * 4 + 2] = inField && ly(L_HEDGE) < 0.5 ? 1 : 0;
    hgt[v * 4 + 3] = ly(L_FIELDKIND);
    // The kit's grass: none in fields (crops), on paths or water, or off the tile.
    {
      const ci = Math.min(CN - 1, Math.floor(i * cstep / COARSE)), cj = Math.min(CN - 1, Math.floor(j * cstep / COARSE)), q = (cj * CN + ci) * 2;
      coarseH[q] = Math.min(coarseH[q], h); coarseH[q + 1] = Math.max(coarseH[q + 1], h);
    }
    const grassy = on && !wet && !inField && dens > 0.01 && G;
    const bo = biomeOf[G ? G[v * 8 + 6] : 0];
    if (grassy) {
      for (let c = 0; c < 4; c++) { kind[v * 4 + c] = G[v * 8 + c]; if (G[v * 8 + c] > 8) has[c] = true; }
      // Density drifts over tens of metres, never below the biome's floor (a meadow stays a sward).
      const drift = G[v * 8 + 7] / 255, t = Math.max(0, Math.min(1, (drift - 0.25) / 0.35));
      // (Thinner under shrubs: hexbrush.ts's crown cover, as a share of the ground.)
      macro[v * 4] = Math.round(255 * Math.min(1, dens) * (bo[4] + (1 - bo[4]) * t * t * (3 - 2 * t)) * (1 - (cover?.[v] ?? 0)));
      macro[v * 4 + 1] = Math.round(255 * Math.max(0, Math.min(1, (tall - 0.17) / 0.8)));
      macro[v * 4 + 2] = Math.round(G[v * 8 + 4] * bo[5]);
      macro[v * 4 + 3] = G[v * 8 + 5];
      const ci = Math.min(CN - 1, Math.floor(i * cstep / COARSE)), cj = Math.min(CN - 1, Math.floor(j * cstep / COARSE));
      for (let c = 0; c < 4; c++) {
        const wv = kind[v * 4 + c] * macro[v * 4] / 65025;
        wMax[c] = Math.max(wMax[c], wv);
        const q = (cj * CN + ci) * 4 + c;
        coarse[q] = Math.max(coarse[q], Math.ceil(255 * wv));
      }
      hLo = Math.min(hLo, h); hHi = Math.max(hHi, h);
    }
    tint[v * 4] = Math.round(255 * bo[0]); tint[v * 4 + 1] = Math.round(255 * bo[1]); tint[v * 4 + 2] = Math.round(255 * bo[2]);
    tint[v * 4 + 3] = Math.round(255 * Math.min(1, bo[3] / 2));
  }
  const tex = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, R, R, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  };
  const ht = new THREE.DataTexture(hgt, R, R, THREE.RGBAFormat, THREE.FloatType);
  // (Float textures aren't filterable everywhere; the shader filters heights itself.)
  ht.magFilter = ht.minFilter = THREE.NearestFilter;
  ht.needsUpdate = true;
  return { col: tex(col), hgt: ht, kind: tex(kind), macro: tex(macro), tint: tex(tint), has, wMax, hRange: hLo <= hHi ? [hLo, hHi] : [0, 0], coarse, coarseN: CN, coarseH, fields };
}

/** The coarse kind map's square, metres (a block is skipped where its kind grows nowhere under it). */
const COARSE = 8;

/** The kit: one geometry per clump type and LOD, and the atlas they share. */
export interface GrassKit { geo: Map<string, THREE.BufferGeometry>; atlas: THREE.Texture; atlasPx: number }
let kitP: Promise<GrassKit> | null = null;
/** Load the kit once (public/assets/hex/grass.glb: 425 KB, the atlas inside as WebP). */
export function loadGrassKit(): Promise<GrassKit> {
  return kitP ??= new GLTFLoader().loadAsync('/assets/hex/grass.glb').then((gltf) => {
    const geo = new Map<string, THREE.BufferGeometry>();
    let atlas: THREE.Texture | null = null;
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      geo.set(mesh.name, mesh.geometry);
      atlas ??= (mesh.material as THREE.MeshStandardMaterial).map;
    });
    if (!atlas) throw new Error('grass.glb has no atlas');
    const a = atlas as THREE.Texture;
    a.anisotropy = 8; a.generateMipmaps = true; a.minFilter = THREE.LinearMipmapLinearFilter; a.needsUpdate = true;
    return { geo, atlas: a, atlasPx: (a.image as { width?: number })?.width ?? 2048 };
  });
}

/**
 * The clump types (the kit's field page `TYPES`, MUNDI.md "Density and LOD rules"): which kind map
 * channel, grid spacing near / far (m), ring radii (where the near ring hands over, where the far one
 * ends), height range at scale 1, stiffness in the wind, and a gate (flowers only in flowering drifts,
 * seed heads more where the grass is tall). The near rings are 0.7 of the kit's (18-22 m, not 26-32): from
 * the hex camera almost all the ground in view is past 17 m, and LOD0 there cost ~1 ms for little. The far
 * rings are 0.7-0.8 of the kit's (prairie's on a 0.9 m grid, not 0.75): since the ground under grass is
 * painted the sward's colour (grassGround), the far ring's outer part added cost and little else.
 */
const TYPES: { name: string; ch: number; kit: GrassKind; sp: [number, number]; rings: [number, number]; hs: [number, number]; stiff: number; gate?: 1 | 2; dry?: [number, number, number] }[] = [
  { name: 'meadow', ch: 0, kit: 'meadow', sp: [0.22, 0.55], rings: [18, 48], hs: [0.55, 1.05], stiff: 0.9 },
  { name: 'flowers', ch: 0, kit: 'meadow', sp: [0.55, 1.4], rings: [18, 42], hs: [0.75, 1.1], stiff: 1.0, gate: 1 },
  { name: 'prairie', ch: 1, kit: 'prairie', sp: [0.33, 0.9], rings: [22, 64], hs: [0.75, 1.25], stiff: 0.75, dry: [1.3, 0.88, 0.6] },
  { name: 'prairiehead', ch: 1, kit: 'prairie', sp: [0.85, 1.9], rings: [22, 64], hs: [0.8, 1.15], stiff: 0.8, gate: 2, dry: [1.3, 0.88, 0.6] },
  { name: 'tussock', ch: 2, kit: 'tussock', sp: [0.5, 1.1], rings: [21, 60], hs: [0.7, 1.3], stiff: 1.4 },
  { name: 'reeds', ch: 3, kit: 'reeds', sp: [0.36, 1.0], rings: [22, 80], hs: [0.8, 1.15], stiff: 1.6 },
  { name: 'reedleaf', ch: 3, kit: 'reeds', sp: [0.6, 1.3], rings: [21, 50], hs: [0.7, 1.1], stiff: 1.2 },
];
/** Straw: where a drift is dry, the grass goes toward this (copper on the prairie). */
const STRAW: [number, number, number] = [1.35, 1.05, 0.55];

export const grassUniforms = {
  tGrassCol: { value: null as THREE.DataTexture | null },
  tGrassHgt: { value: null as THREE.DataTexture | null },
  tGrassKind: { value: null as THREE.DataTexture | null },
  tGrassMacro: { value: null as THREE.DataTexture | null },
  tGrassTint: { value: null as THREE.DataTexture | null },
  tGrassAtlas: { value: null as THREE.Texture | null },
  /** Map half-size and full size, metres; samples per side. */
  uGMap: { value: new THREE.Vector3(1, 2, 2) },
  /** Camera on the map (x, height, -y): three.js axes, map metres. */
  uGCam: { value: new THREE.Vector3() },
  /** 0..1: fades the carpet out as the camera climbs. */
  uGShow: { value: 1 },
  /** The atlas's size in texels, and how much alpha grows per mip level (the kit's atlas.json
   * mip_alpha_k, 0.06, x 2: far blades thicken into a carpet rather than vanish). */
  uAtlasPx: { value: new THREE.Vector2(2048, 2048) },
  uMipK: { value: 0.12 },
  /** How much of the painted ground's own hue the grass takes (swardColour), and how much lighter
   * than the ground it is (the sward's shading darkens it again). */
  uGroundK: { value: 0.35 },
  uGroundLift: { value: 1.0 },
  /** How far the ground under grass goes toward the sward's colour (grassGround), so the gaps
   * between clumps don't show as bare ground. */
  uSwardK: { value: 0.85 },
  /** The tile's land from its lowest to its highest ground plus the tallest clump (m), for the frustum test. */
  uGHRange: { value: new THREE.Vector2() },
  /** Per axis, 1 where a block's cells are walked from its far side (the camera looks that way). */
  uGFlip: { value: new THREE.Vector2() },
};

/** GLSL for both stages: hashes and value noise (the kit's), and where a point falls on the maps. */
export const GRASS_COMMON = /* glsl */`
  float gH1(vec2 p) { return fract(sin(dot(p, vec2(41.31, 289.17))) * 43758.5453); }
  float gVn(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(gH1(i), gH1(i + vec2(1, 0)), f.x), mix(gH1(i + vec2(0, 1)), gH1(i + vec2(1, 1)), f.x), f.y);
  }`;

/**
 * GLSL: the grass's colour (linear) from its biome's (sqrt of linear, the tint map) and the ground as
 * the style paints it (linear): the biome's hue at the ground's brightness, a share of the ground's own
 * hue on top. (Taking the ground's hue outright made every dry hex straw-yellow.)
 */
const SWARD_GLSL = /* glsl */`
  uniform float uGroundK, uGroundLift;
  vec3 swardColour(vec3 biomeSqrt, vec3 ground) {
    vec3 b = biomeSqrt * biomeSqrt, g = ground * uGroundLift;
    const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
    // (Capped: pale stone or sand would otherwise bleach it.)
    vec3 bl = b * clamp(dot(g, LUM) / max(dot(b, LUM), 1e-3), 0.6, 1.35);
    return mix(bl, g, uGroundK);
  }`;

/** Fragment GLSL: the flowering drifts' palette and the flower speckle (the kit's GRASS_FLOWER). */
export const FLOWER_GLSL = /* glsl */`
  // A drift's palette: weights of white (daisy), yellow (buttercup), violet (knapweed), by a slow noise.
  vec3 driftPalette(vec2 p) {
    float n = gVn(p * 0.02 + 11.0);
    vec3 w = vec3(0.35, 0.35, 0.3) + vec3(1.0 - smoothstep(0.3, 0.55, n), smoothstep(0.25, 0.45, n) * (1.0 - smoothstep(0.55, 0.75, n)), smoothstep(0.55, 0.8, n)) * 1.6;
    return w / (w.x + w.y + w.z);
  }
  const vec3 FL_WHITE = vec3(0.80, 0.80, 0.74), FL_YELLOW = vec3(0.82, 0.58, 0.04), FL_VIOLET = vec3(0.36, 0.14, 0.56);
  // One possible flower per 0.33 m cell; the dot never shrinks under ~1.5 px, so its colour survives as
  // pointillism, and past ~25 cm a pixel it becomes a thin tint of the drift's dominant colour.
  vec4 flowerSpeck(vec2 wp, float dens) {
    if (dens < 0.01) return vec4(0.0);
    const float CELL = 0.33;
    vec2 c = floor(wp / CELL), f = wp / CELL - c;
    vec3 pal = driftPalette(wp);
    float fp = length(fwidth(wp));
    float rad = clamp(max(0.045, fp * 0.75), 0.045, 0.14);
    float on = step(gH1(c + 0.7), dens * 0.6);
    vec2 ctr = 0.25 + 0.5 * vec2(gH1(c + 1.3), gH1(c + 2.9));
    float dist = length(f - ctr) * CELL;
    float cov = on * (1.0 - smoothstep(rad - fp * 0.5, rad + fp * 0.5, dist));
    float pick = gH1(c + 5.1);
    vec3 col = pick < pal.x ? FL_WHITE : pick < pal.x + pal.y ? FL_YELLOW : FL_VIOLET;
    vec3 domCol = pal.y >= pal.x && pal.y >= pal.z ? FL_YELLOW : pal.z >= pal.x ? FL_VIOLET : FL_WHITE * 0.8;
    float avgCov = min(dens * 0.6 * 3.1416 * rad * rad / (CELL * CELL), 0.14) * max(pal.x, max(pal.y, pal.z));
    float far = smoothstep(0.22, 0.34, fp);
    return vec4(mix(col, domCol, far), mix(cov, avgCov, far));
  }`;

/**
 * The ground under the grass (the kit's groundPatch), for the terrain's MeshStandardMaterial, which has
 * `vLPos` (its map position) as a varying: where grass grows, a sward's mottle and streaks along the
 * lay of the land, the gusts' brightness rolling over it, and the flowering drifts as specks. So the
 * hex still reads as grassland, wind and flowers out past the last clump and from high up. Needs
 * grassUniforms and gustUniforms.
 */
export function grassGround(sh: { uniforms: Record<string, THREE.IUniform>; fragmentShader: string }) {
  const U = grassUniforms;
  Object.assign(sh.uniforms, { tGrassKind: U.tGrassKind, tGrassMacro: U.tGrassMacro, tGrassTint: U.tGrassTint, tGrassCol: U.tGrassCol, uGMap: U.uGMap,
    uGroundK: U.uGroundK, uGroundLift: U.uGroundLift, uSwardK: U.uSwardK }, gustUniforms);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
      ${GUST_GLSL}
      ${GRASS_COMMON}
      ${FLOWER_GLSL}
      ${SWARD_GLSL}
      uniform sampler2D tGrassKind, tGrassMacro, tGrassTint, tGrassCol; uniform vec3 uGMap; uniform float uSwardK;`)
    .replace('#include <emissivemap_fragment>', `{
      vec2 gp = vLPos.xz;
      vec2 guv = (vec2(gp.x + uGMap.x, -gp.y + uGMap.x) / uGMap.y * (uGMap.z - 1.0) + 0.5) / uGMap.z;
      vec4 gk = texture2D(tGrassKind, guv), gm = texture2D(tGrassMacro, guv);
      float grass = clamp(gk.r + gk.g + gk.b + gk.a, 0.0, 1.0) * gm.r;
      if (grass > 0.01) {
        // The ground under the sward takes its colour (shaded, as the sward's lower half is), so the
        // gaps between clumps read as more grass rather than as bare ground: no leopard spots.
        vec3 gc = texture2D(tGrassCol, guv).rgb;
        vec3 sward = swardColour(texture2D(tGrassTint, guv).rgb, gc * gc) * mix(vec3(1.0), vec3(1.35, 1.05, 0.55), gm.b * 0.45) * 1.15;
        diffuseColor.rgb = mix(diffuseColor.rgb, sward, uSwardK * sqrt(min(1.0, grass * 1.5)));
        // Mottle (light and dark at 0.5-5 m) and streaks along the comb; the fine part fades out
        // where a pixel spans it, so from high up it doesn't fizz.
        float fp = length(fwidth(gp));
        float fine = 1.0 - smoothstep(0.15, 0.6, fp);
        float mot = 0.5 * gVn(gp * 0.45) + fine * (0.3 * gVn(gp * 1.9 + 4.0) + 0.2 * gVn(gp * 6.0 + 9.0)) + (1.0 - fine) * 0.25;
        float ang = gustComb(gp); vec2 cd = vec2(cos(ang), sin(ang));
        float streak = mix(0.5, gVn(vec2(dot(gp, cd) * 0.7, dot(gp, vec2(-cd.y, cd.x)) * 5.0)), fine);
        diffuseColor.rgb *= mix(1.0, (0.8 + 0.4 * mot) * (0.9 + 0.2 * streak), grass);
        // The gusts show past the last clump too.
        diffuseColor.rgb *= mix(1.0, 0.9 + 0.3 * gustAt(gp), grass);
        vec4 fl = flowerSpeck(gp, gm.a * gk.r);
        diffuseColor.rgb = mix(diffuseColor.rgb, fl.rgb, fl.a * grass);
      }
    }
    #include <emissivemap_fragment>`);
}

/** The kit's clump shaders, as hooks into a MeshLambertMaterial (so three's lights, the shadow
 * cascades, cloud shade and the atmosphere all apply, as on everything else in the hex). */
const KIT_VERT_COMMON = /* glsl */`
  ${GUST_GLSL}
  ${GRASS_COMMON}
  ${SWARD_GLSL}
  uniform sampler2D tGrassCol, tGrassHgt, tGrassKind, tGrassMacro, tGrassTint;
  uniform vec3 uGMap, uGCam; uniform float uGShow, uWMax; uniform vec2 uGHRange;
  uniform vec2 uBlock, uGFlip; uniform float uBN;
  uniform float uSpacing, uN, uInner, uOuter, uSalt, uFarRing, uStiff, uCh, uGate, uWidthK;
  uniform vec2 uHS; uniform vec3 uKitInv, uDry;
  attribute vec2 gUv; attribute float gH; attribute float gStrip; attribute vec3 gFam; attribute vec3 gNrm;
  varying vec2 vGUv; varying vec3 vGTint, vGGround, vGWP, vGSward; varying float vGH, vGGust, vGTop, vGD, vGFlower;
  float gChan(vec4 v, float c) { return c < 0.5 ? v.r : c < 1.5 ? v.g : c < 2.5 ? v.b : v.a; }
  // A ring's edge at radius R, ragged with noise, so the grass ends in drifts, never a circle.
  float gEdge(vec2 p, float d, float R) {
    float n = 0.6 * gVn(p * 0.09 + 5.0) + 0.4 * gVn(p * 0.4 + 1.0);
    return smoothstep(R * 0.72, R, d + (n - 0.5) * R * 0.45);
  }
  float gGround(vec2 uv) {
    // Bilinear by hand (float textures may not filter).
    vec2 t = uv * uGMap.z - 0.5, f = fract(t), b = (floor(t) + 0.5) / uGMap.z, e = vec2(1.0 / uGMap.z, 0.0);
    return mix(mix(texture2D(tGrassHgt, b).r, texture2D(tGrassHgt, b + e.xy).r, f.x),
               mix(texture2D(tGrassHgt, b + e.yx).r, texture2D(tGrassHgt, b + e.xx).r, f.x), f.y);
  }
  // (A clump not drawn: every vertex to one point outside the clip box, and skip the rest.)
  #define G_DROP { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }`;

const KIT_VERT_MAIN = /* glsl */`
  vec3 gPos, objectNormal;
  {
    float id = float(gl_InstanceID);
    // (A block of the ring's cells: the ring is drawn in blocks, so the view can skip those off screen.)
    // (Walked from the camera's side outward, so nearer clumps are drawn first and hide the rest early.)
    vec2 ij = vec2(mod(id, uBN), floor(id / uBN));
    ij = mix(ij, uBN - 1.0 - ij, uGFlip);
    vec2 cell = ij + uBlock - uN * 0.5;
    vec2 wc = floor(uGCam.xz / uSpacing) + cell;                 // the cell in map-wide terms: stable
    vec2 jit = vec2(gH1(wc + uSalt), gH1(wc + uSalt + 17.3));
    vec2 p = (wc + 0.15 + 0.7 * jit) * uSpacing;                  // a jittered grid: never rows
    vec2 uv0 = vec2(p.x + uGMap.x, -p.y + uGMap.x) / uGMap.y;
    float d = length(p - uGCam.xz);
    if (uv0.x <= 0.0 || uv0.y <= 0.0 || uv0.x >= 1.0 || uv0.y >= 1.0 || d > uOuter * 1.25 || d < uInner * 0.5 * uFarRing) G_DROP
    // Most cells are dropped here, before any texture is read: by the most of this kind anywhere on
    // the tile, then by a frustum test on the column the clump could stand in (the tile's height range).
    float r = gH1(wc + uSalt + 3.1);
    r *= max(uWMax, 0.15);                                         // (useKit: a coarser grid keeps more)
    if (r >= uWMax) G_DROP
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(p.x, uGHRange.x, p.y, 1.0);
    vec4 c1 = projectionMatrix * modelViewMatrix * vec4(p.x, uGHRange.y, p.y, 1.0);
    if (d > 4.0 && ((c0.w <= 0.0 && c1.w <= 0.0) || (c0.x > c0.w * 1.2 && c1.x > c1.w * 1.2) || (c0.x < -c0.w * 1.2 && c1.x < -c1.w * 1.2) ||
        (c0.y > c0.w * 1.2 && c1.y > c1.w * 1.2) || (c0.y < -c0.w * 1.2 && c1.y < -c1.w * 1.2))) G_DROP
    vec2 uv = (uv0 * (uGMap.z - 1.0) + 0.5) / uGMap.z;
    float gh0 = texture2D(tGrassHgt, uv).r;
    vec4 mac = texture2D(tGrassMacro, uv);
    float kw = gChan(texture2D(tGrassKind, uv), uCh);
    float w = kw * mac.r;
    if (uGate > 0.5 && uGate < 1.5) w *= mac.a;                        // flowers: in flowering drifts only
    if (uGate > 1.5) w *= 0.25 + smoothstep(0.35, 0.7, mac.g);         // seed heads: more where it is tall
    // The rings: the near one gives way to the far one, and the far one to bare ground, on ragged edges.
    float fade = (d > uOuter * 0.6 ? 1.0 - gEdge(p, d, uOuter) : 1.0) * (uFarRing > 0.5 && d < uInner * 1.25 ? gEdge(p, d, uInner) : 1.0) * uGShow;
    if (r >= w * fade) G_DROP
    if (gH1(wc * 1.3 + gStrip * 91.7 + uSalt) < gFam.z) G_DROP          // a strip missing from this clump
    float gh = gGround(uv);
    vec4 tn = texture2D(tGrassTint, uv);
    bool crown = gFam.z < 0.0;
    float hs = mix(uHS.x, uHS.y, gH1(wc + uSalt + 7.7)) * (0.72 + 0.56 * mac.g) * tn.a * 2.0;
    float ws = (0.8 + 0.45 * gH1(wc + uSalt + 8.8)) * uWidthK;
    // Turned at random; the crown (a combed streak) lies with the lay of the land.
    float a = crown ? gustComb(p) + (gH1(wc + 9.9) - 0.5) * 0.6 : gH1(wc + uSalt + 9.2) * 6.2832;
    float ca = cos(a), sa = sin(a);
    vec3 q = vec3(position.x * ws, position.y * hs, position.z * ws);
    q = vec3(q.x * ca - q.z * sa, q.y, q.x * sa + q.z * ca);
    vec3 n = normalize(vec3(gNrm.x * ca - gNrm.z * sa, gNrm.y, gNrm.x * sa + gNrm.z * ca));
    vec2 lean = (vec2(gH1(wc + 4.4), gH1(wc + 5.5)) - 0.5) * 0.5;
    q.xz += lean * q.y * q.y / max(hs, 0.2);
    // The wind: the root fixed, the bend growing toward the tip; gusts roll across as waves.
    vec2 wd = gustDir();
    float g = gustAt(p);
    float ph = gH1(wc + 2.2) * 6.2832;
    float y01 = clamp(q.y / max(hs, 0.1), 0.0, 1.2);
    float bend = (uGWK * (0.22 + 1.05 * g) + uGWK * 0.12 * sin(uGWT * 1.7 + ph + dot(p, wd) * 0.2)) / uStiff;
    vec2 off = wd * bend * y01 * y01 * q.y * 0.55;
    float near = 1.0 - smoothstep(3.0, 14.0, d);                       // close to the camera, blades flutter
    off += vec2(sin(uGWT * 8.3 + ph + gStrip * 20.0), cos(uGWT * 7.1 + ph * 1.3 + gStrip * 13.0)) * near * 0.035 * y01 * y01 * q.y * uGWK;
    q.xz += off;
    q.y -= dot(off, off) / max(2.0 * q.y + 0.05, 0.05) * step(0.001, q.y);   // the tip drops as it bends
    gPos = vec3(p.x, gh - 0.03, p.y) + q;
    // Lit mostly as the ground under it is (its slope), with the clump's own roundness on top.
    float st = uGMap.y / (uGMap.z - 1.0), e = 1.0 / uGMap.z;
    float hx = texture2D(tGrassHgt, uv + vec2(e, 0.0)).r - gh0, hz = texture2D(tGrassHgt, uv + vec2(0.0, e)).r - gh0;
    // (uv's v runs north, three.js z south.)
    vec3 gn = normalize(vec3(-hx / st, 1.0, hz / st));
    // (The far ring is lit as the ground alone: at its distance a clump's roundness only speckles.)
    objectNormal = normalize(gn + 0.5 * (1.0 - uFarRing) * normalize(n + vec3(off.x, 0.0, off.y) * 0.8));
    // A sibling cell of the strip's family, per clump and strip; flowers follow their drift's palette.
    float sib = floor(gH1(wc * 0.7 + gStrip * 37.0 + uSalt) * gFam.y);
    if (uGate > 0.5 && uGate < 1.5 && gH1(wc + 12.1) < 0.75) {
      float pn = gVn(p * 0.02 + 11.0);
      vec3 pal = vec3(0.35, 0.35, 0.3) + vec3(1.0 - smoothstep(0.3, 0.55, pn), smoothstep(0.25, 0.45, pn) * (1.0 - smoothstep(0.55, 0.75, pn)), smoothstep(0.55, 0.8, pn)) * 1.6;
      pal /= pal.x + pal.y + pal.z;
      float pk = gH1(wc + 13.3);
      sib = pk < pal.x ? 0.0 : pk < pal.x + pal.y ? 1.0 : 2.0;      // cells: daisy, buttercup, violet
    }
    vec3 gc = texture2D(tGrassCol, uv).rgb; vGGround = gc * gc;
    vGUv = gUv + vec2(sib * gFam.x, 0.0);
    vGH = gH; vGTop = crown ? 1.0 : 0.0; vGGust = g; vGWP = gPos; vGD = d;
    vGFlower = uCh < 0.5 ? mac.a * kw : 0.0;
    // The colour (swardColour) as a tint on the kit's own; jittered per clump; dry drifts go to straw
    // (less than the kit's, as the paint is already dry where the land is; per biome, in mac.b).
    vec3 sw = swardColour(tn.rgb, vGGround);
    float cj = gH1(wc + 6.6);
    sw *= (0.82 + 0.36 * cj) * vec3(1.0 + 0.10 * (cj - 0.5), 1.0, 1.0 - 0.12 * (cj - 0.5));
    sw = mix(sw, sw * uDry, mac.b * 0.45);
    vGSward = sw;
    vGTint = clamp(sw * uKitInv, 0.3, 2.0);
  }`;

const KIT_FRAG_COMMON = /* glsl */`
  ${GRASS_COMMON}
  ${FLOWER_GLSL}
  uniform sampler2D tGrassAtlas; uniform vec2 uAtlasPx; uniform float uMipK, uOuter, uFarRing, uKitLum; uniform vec3 uGCam;
  varying vec2 vGUv; varying vec3 vGTint, vGGround, vGWP, vGSward; varying float vGH, vGGust, vGTop, vGD, vGFlower;`;

const KIT_FRAG_COLOR = /* glsl */`
  {
    vec4 tx = texture2D(tGrassAtlas, vGUv);
    // Coverage held at distance: alpha grows with the mip level.
    vec2 dx = dFdx(vGUv * uAtlasPx), dy = dFdy(vGUv * uAtlasPx);
    float mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
    float a = tx.a * (1.0 + uMipK * mip);
    vec3 V = normalize(uGCam - vGWP);
    if (vGTop > 0.5) a *= smoothstep(0.30, 0.62, abs(V.y));               // the crown is for cameras above
    if (a < 0.5) discard;
    // Up close the kit's own hues (straw tips, green bodies) tinted per channel; past a few metres the
    // atlas's light and dark only, in the sward's colour, so a strong tint can't bleach the pale tips.
    // (At half the atlas's contrast, centred on the sward: a light crown cell is still the sward's colour.)
    float lk = clamp(mix(1.0, dot(tx.rgb, vec3(0.2126, 0.7152, 0.0722)) / uKitLum, 0.5), 0.55, 1.05);
    vec3 alb = mix(tx.rgb * vGTint, vGSward * lk, smoothstep(5.0, 18.0, vGD));
    alb = mix(vGGround * mix(0.7, 0.95, uFarRing), alb, smoothstep(0.0, 0.32, vGH));   // earthy at the root
    // From the hex camera the crowns (streaks of bundled blades) are what shows: their light and dark
    // toned down toward the sward's mean past ~12 m, so the cover reads as one sward, not as spots.
    alb = mix(alb, vGSward * 0.7, vGTop * 0.6 * smoothstep(8.0, 25.0, vGD));
    vec4 fl = flowerSpeck(vGWP.xz, vGFlower);                              // flowers on the crowns
    alb = mix(alb, fl.rgb, fl.a * vGTop);
    // Far off: a mottled fade into the ground's colour, so the ring ends in drifts.
    float m = 0.6 * gVn(vGWP.xz * 0.21) + 0.4 * gVn(vGWP.xz * 0.9 + 3.0);
    alb = mix(alb, vGGround, uFarRing * (0.3 + 0.7 * smoothstep(0.0, 1.0, (vGD / uOuter - 0.3) / 0.45 + (m - 0.5) * 0.8)));
    // The gust: a travelling band of brighter, paler grass, darker in the lulls.
    float up = mix(0.55, 1.0, smoothstep(0.2, 1.0, vGH));
    alb *= 0.84 + 0.7 * vGGust * up;
    // The sward shades its own lower half.
    alb *= mix(mix(0.42, 0.75, uFarRing), 1.0, smoothstep(0.0, 0.75, vGH));
    diffuseColor = vec4(alb, 1.0);
  }`;

/** Translucency and the gust's sheen, per light: grass glows when the sun is behind it. */
const KIT_TRANSLUCENT = /* glsl */`
  {
    // (Not on the crowns: seen from above, a low sun's glow through them only made bright spots.)
    float tr = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0) * (0.25 + 0.75 * smoothstep(0.1, 1.0, vGH)) * 0.9 * (1.0 - 0.85 * vGTop);
    // (Wrapped: grass isn't a hard surface, so light reaches past the terminator.)
    float dl = dot(geometryNormal, directLight.direction);
    float wrap = max(0.0, clamp(dl * 0.55 + 0.45, 0.0, 1.0) - saturate(dl)) * 0.6 * (1.0 - vGTop);
    float up = mix(0.55, 1.0, smoothstep(0.2, 1.0, vGH));
    reflectedLight.directDiffuse += directLight.color * RECIPROCAL_PI * (material.diffuseColor * (vec3(1.15, 1.25, 0.6) * tr + wrap) + vec3(0.9, 0.95, 1.0) * 0.035 * vGGust * up);
  }`;

/** The old procedural blades, now for crops in fields only: three tapering strips, in rows. */
function cropRing(n: number, spacing: number, width: number, inner: number) {
  const segs = 3, pos: number[] = [], idx: number[] = [];
  for (let b = 0; b < 3; b++) {
    const a = b * 2.094 + 0.3 * b, ca = Math.cos(a), sa = Math.sin(a), o0 = pos.length / 3;
    for (let k = 0; k <= segs; k++) {
      const y = k / segs, w = (1 - y * 0.85) * 0.5, out = 0.3 + y * y * 1.6;
      const pt = (x: number) => pos.push(ca * out - sa * x, y * (0.85 + 0.15 * b), sa * out + ca * x);
      if (k < segs) { pt(-w); pt(w); } else pt(0);
    }
    for (let k = 0; k < segs - 1; k++) { const o = o0 + k * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    const o = o0 + (segs - 1) * 2; idx.push(o, o + 1, o + 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  g.instanceCount = n * n;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  return { g, n, spacing, width, inner };
}

function cropMaterial(r: ReturnType<typeof cropRing>) {
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.85, vertexColors: false });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, grassUniforms, wind, gustUniforms, { uGSpacing: { value: r.spacing }, uGN: { value: r.n }, uGWidth: { value: r.width }, uGInner: { value: r.inner } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        ${SWAY_GLSL}
        uniform sampler2D tGrassCol, tGrassHgt; uniform vec3 uGMap, uGCam; uniform float uGShow;
        uniform float uGSpacing, uGN, uGWidth, uGInner;
        varying vec3 vGCol; varying float vGY;
        float gHash(vec2 p) { return fract(sin(dot(p, vec2(41.31, 289.17))) * 43758.5453); }
        vec2 gHgt(vec2 uv) {
          vec2 t = uv * uGMap.z - 0.5, f = fract(t), b = (floor(t) + 0.5) / uGMap.z, e = vec2(1.0 / uGMap.z, 0.0);
          return mix(mix(texture2D(tGrassHgt, b).rg, texture2D(tGrassHgt, b + e.xy).rg, f.x),
                     mix(texture2D(tGrassHgt, b + e.yx).rg, texture2D(tGrassHgt, b + e.xx).rg, f.x), f.y);
        }`)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;')
      .replace('#include <beginnormal_vertex>', `
        vec3 gPos = vec3(0.0, -1e5, 0.0);
        vec3 objectNormal = vec3(0.0, 1.0, 0.0);
        vGCol = vec3(0.0); vGY = position.y;
        {
          float id = float(gl_InstanceID);
          vec2 cell = vec2(mod(id, uGN), floor(id / uGN)) - uGN * 0.5;
          vec2 wc = floor(uGCam.xz / uGSpacing) + cell;
          vec2 p = (wc + vec2(gHash(wc), gHash(wc + 17.3))) * uGSpacing;
          vec2 uv0 = vec2(p.x + uGMap.x, -p.y + uGMap.x) / uGMap.y, uv = (uv0 * (uGMap.z - 1.0) + 0.5) / uGMap.z;
          // The crop stands in rows: each field its own way and spacing.
          vec4 fk = texture2D(tGrassHgt, (floor(uv * uGMap.z) + 0.5) / uGMap.z);
          if (fk.b < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float ang = fk.a * 3.14159, sp = 0.6 + 0.5 * fract(fk.a * 7.3);
          vec2 ax = vec2(cos(ang), sin(ang)), ay = vec2(-ax.y, ax.x);
          float u = dot(p, ax), w = dot(p, ay);
          w = (floor(w / sp) + 0.5) * sp + (gHash(wc + 2.2) - 0.5) * sp * 0.15;
          p = ax * u + ay * w;
          uv0 = vec2(p.x + uGMap.x, -p.y + uGMap.x) / uGMap.y; uv = (uv0 * (uGMap.z - 1.0) + 0.5) / uGMap.z;
          float r = gHash(wc + 3.1);
          vec4 c = texture2D(tGrassCol, uv);
          float d = length(p - uGCam.xz), R = uGN * uGSpacing * 0.5;
          float fade = (1.0 - smoothstep(R * 0.6, R * 0.95, d)) * smoothstep(uGInner * 0.8, uGInner * 1.1, d) * uGShow;
          if (uv0.x > 0.0 && uv0.x < 1.0 && uv0.y > 0.0 && uv0.y < 1.0 && r < c.a && fade > 0.01) {
            vec2 hg = gHgt(uv);
            float tall = hg.y * (0.9 + 0.2 * gHash(wc + 7.7)) * fade;
            float a = gHash(wc + 9.2) * 6.283, ca = cos(a), sa = sin(a);
            float wd = uGWidth * (0.7 + 0.6 * r / max(c.a, 0.01));
            vec3 q = vec3(position.x * wd, position.y * tall, position.z * wd);
            q = vec3(q.x * ca - q.z * sa, q.y, q.x * sa + q.z * ca);
            vec2 lean = vec2(gHash(wc + 4.4) - 0.5, gHash(wc + 5.5) - 0.5) * 0.15;
            q.xz += lean * position.y * position.y * tall;
            q += windSway(p, position.y, 1.0, 0.55) * tall * 3.0;
            gPos = vec3(p.x, hg.x, p.y) + q;
            float st = uGMap.y / (uGMap.z - 1.0);
            vec2 eu = vec2(st / uGMap.y, 0.0);
            float hx = gHgt(uv + eu.xy).x - gHgt(uv - eu.xy).x, hz = gHgt(uv + eu.yx).x - gHgt(uv - eu.yx).x;
            objectNormal = normalize(vec3(-hx / (2.0 * st), 1.0, hz / (2.0 * st)));
            vGCol = c.rgb * c.rgb * 1.1;
          }
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGCol; varying float vGY;')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb = vGCol * mix(0.55, 1.18, vGY);`);
  };
  mat.customProgramCacheKey = () => 'hexcrop';
  return mat;
}

function kitMaterial(T: (typeof TYPES)[number], ring: number, n: number, salt: number) {
  // (Lambert: grass shows next to no specular, and a cheaper light model matters with this much overdraw.)
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  const [mr, mg, mb] = hexLin(KIT_MEAN[T.kit]);
  const per = {
    uSpacing: { value: T.sp[ring] }, uN: { value: n }, uInner: { value: ring ? T.rings[0] : 0 }, uOuter: { value: T.rings[ring] },
    uSalt: { value: salt }, uFarRing: { value: ring }, uStiff: { value: T.stiff }, uCh: { value: T.ch }, uGate: { value: T.gate ?? 0 },
    uWidthK: { value: ring ? 1.12 : 1 }, uHS: { value: new THREE.Vector2(...T.hs) },
    uWMax: { value: 1 }, uBlock: { value: new THREE.Vector2() }, uBN: { value: n }, uKitInv: { value: new THREE.Vector3(1 / mr, 1 / mg, 1 / mb) }, uKitLum: { value: 0.2126 * mr + 0.7152 * mg + 0.0722 * mb }, uDry: { value: new THREE.Vector3(...(T.dry ?? STRAW)) },
  };
  mat.userData.per = per;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, grassUniforms, gustUniforms, per);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + KIT_VERT_COMMON)
      .replace('#include <beginnormal_vertex>', KIT_VERT_MAIN)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + KIT_FRAG_COMMON)
      // Both faces lit alike (three turns a back face's normal away, blackening it).
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + KIT_FRAG_COLOR)
      .replace('#include <lights_lambert_pars_fragment>', THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
        /(void RE_Direct_Lambert\([^)]*\) \{)/, '$1\n' + KIT_TRANSLUCENT));
  };
  mat.customProgramCacheKey = () => 'hexgrasskit';
  return mat;
}

/** The kit's clump as the instancing shader wants it: its custom attributes renamed (gUv, gH, ...). */
function clumpGeometry(src: THREE.BufferGeometry, instances: number) {
  const g = new THREE.InstancedBufferGeometry();
  const A = (k: string) => src.getAttribute(k);
  const n = A('position').count, fam = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { fam[i * 3] = A('_step').getX(i); fam[i * 3 + 1] = A('_count').getX(i); fam[i * 3 + 2] = A('_drop').getX(i); }
  g.setAttribute('position', A('position'));
  g.setAttribute('gUv', A('uv'));
  g.setAttribute('gH', A('_h'));
  g.setAttribute('gStrip', A('_strip'));
  g.setAttribute('gFam', new THREE.BufferAttribute(fam, 3));
  g.setAttribute('gNrm', A('normal'));
  g.setIndex(src.getIndex());
  g.instanceCount = instances;
  // Instanced draws need a bounding sphere; the clumps go wherever the camera is.
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  return g;
}

export class Grass {
  readonly group = new THREE.Group();
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private kitOn = false;
  readonly field: GrassField;
  private readonly dress: (mat: THREE.Material) => void;

  /** `dress` is called on every material made (the view's atmosphere and shadow hooks). */
  constructor(field: GrassField, m: LocalMap, kit: GrassKit | null, dress: (mat: THREE.Material) => void = () => {}) {
    this.field = field; this.dress = dress;
    grassUniforms.tGrassCol.value = field.col;
    grassUniforms.tGrassHgt.value = field.hgt;
    grassUniforms.tGrassKind.value = field.kind;
    grassUniforms.tGrassMacro.value = field.macro;
    grassUniforms.tGrassTint.value = field.tint;
    grassUniforms.uGMap.value.set(m.size / 2, m.size, m.res);
    // (The reeds stand ~3 m tall; the fade and the lean keep everything else under that.)
    grassUniforms.uGHRange.value.set(field.hRange[0] - 0.5, field.hRange[1] + 3.2);
    // Crops in rows, where the tile has fields: near fine, far coarser.
    if (field.fields) for (const r of [cropRing(260, 0.32, 0.07, 0), cropRing(200, 1.1, 0.2, 36)]) this.add(r.g, cropMaterial(r), 'crops');
    if (kit) this.useKit(kit);
  }

  /** The kit's clumps, for the kinds on this tile (they can arrive after the tile is built). */
  useKit(kit: GrassKit) {
    if (this.kitOn) return;
    this.kitOn = true;
    grassUniforms.tGrassAtlas.value = kit.atlas;
    grassUniforms.uAtlasPx.value.set(kit.atlasPx, kit.atlasPx);
    TYPES.forEach((T, ti) => {
      if (!this.field.has[T.ch]) return;   // most tiles need two or three of the seven types
      for (const ring of [0, 1]) {
        const src = kit.geo.get(`grass_${T.name}_lod${ring}`);
        if (!src) continue;
        // The ring's square of cells, in B x B blocks of b x b: one geometry, a material per block.
        // A kind that is only a share of the tile's grass: a coarser grid with each cell more likely
        // kept (uWMax divides it out), so as many clumps from far fewer cells.
        const wm = Math.min(1, this.field.wMax[T.ch] + 0.01);
        const sp = T.sp[ring] / Math.sqrt(Math.max(wm, 0.15)), outer = T.rings[ring], B = ring ? 6 : 4;
        const b = Math.ceil((Math.ceil(2 * outer * 1.1 / sp) + 2) / B), n = B * b;
        const g = clumpGeometry(src, b * b);
        this.geos.push(g);
        for (let by = 0; by < B; by++) for (let bx = 0; bx < B; bx++) {
          const mat = kitMaterial(T, ring, n, 13.7 * (1 + ti));
          const per = mat.userData.per as { uWMax: { value: number }; uSpacing: { value: number }; uBlock: { value: THREE.Vector2 }; uBN: { value: number } };
          per.uWMax.value = wm; per.uSpacing.value = sp;
          per.uBlock.value.set(bx * b, by * b); per.uBN.value = b;
          const mesh = this.add(g, mat, `${T.name}_lod${ring}`);
          this.blocks.push({ mesh, sp, x0: bx * b - n / 2, z0: by * b - n / 2, b, ch: T.ch, outer: outer * 1.25, inner: ring ? T.rings[0] * 0.5 : 0 });
        }
      }
    });
  }

  private add(g: THREE.BufferGeometry, mat: THREE.Material, what: string) {
    this.dress(mat);
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    // (After the ground and the plants: what they hide is rejected by depth before the grass shades it.)
    mesh.renderOrder = 1;
    mesh.name = 'grass';
    mesh.userData.grass = what;
    this.group.add(mesh);
    this.mats.push(mat);
    if (!this.geos.includes(g)) this.geos.push(g);
    return mesh;
  }

  /** The blocks of the kit's rings, each a draw the view can skip. */
  private blocks: { mesh: THREE.Mesh; sp: number; x0: number; z0: number; b: number; ch: number; outer: number; inner: number }[] = [];
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();
  private box = new THREE.Box3();
  private fwd = new THREE.Vector3();

  /** Follow the camera (map coordinates, three.js axes) at hAG metres over the ground; draw only the
   * blocks of cells that are on screen, in their ring, and where their kind grows. */
  update(camera: THREE.PerspectiveCamera, hAG: number) {
    const cam = camera.position;
    grassUniforms.uGCam.value.copy(cam);
    grassUniforms.uGShow.value = 1 - THREE.MathUtils.smoothstep(hAG, 25, 70);
    this.group.visible = grassUniforms.uGShow.value > 0.01;
    if (!this.group.visible || !this.blocks.length) return;
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.fwd);
    // (Map coordinates: the orbit camera's own space. Cells are walked toward where it looks.)
    grassUniforms.uGFlip.value.set(this.fwd.x < 0 ? 1 : 0, this.fwd.z < 0 ? 1 : 0);
    this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const [hLo, hHi] = [grassUniforms.uGHRange.value.x, grassUniforms.uGHRange.value.y];
    const half = grassUniforms.uGMap.value.x, F = this.field, CN = F.coarseN;
    for (const k of this.blocks) {
      const x0 = (Math.floor(cam.x / k.sp) + k.x0) * k.sp, z0 = (Math.floor(cam.z / k.sp) + k.z0) * k.sp, x1 = x0 + k.b * k.sp, z1 = z0 + k.b * k.sp;
      // In the ring: not wholly past its outer edge, nor wholly inside the hole of a far ring.
      const dx = Math.max(x0 - cam.x, 0, cam.x - x1), dz = Math.max(z0 - cam.z, 0, cam.z - z1);
      const fx = Math.max(Math.abs(cam.x - x0), Math.abs(cam.x - x1)), fz = Math.max(Math.abs(cam.z - z0), Math.abs(cam.z - z1));
      let on = Math.hypot(dx, dz) < k.outer && Math.hypot(fx, fz) > k.inner;
      if (on) {
        // Its kind somewhere under it (the coarse map runs north: map y is -z), and the ground's
        // height range there, for a tight box to test against the view.
        const i0 = Math.max(0, Math.floor((x0 - 1 + half) / COARSE)), i1 = Math.min(CN - 1, Math.floor((x1 + 1 + half) / COARSE));
        const j0 = Math.max(0, Math.floor((-z1 - 1 + half) / COARSE)), j1 = Math.min(CN - 1, Math.floor((-z0 + 1 + half) / COARSE));
        let lo = Infinity, hi = -Infinity, kind = false;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const q = j * CN + i;
          if (F.coarse[q * 4 + k.ch] > 2) kind = true;
          lo = Math.min(lo, F.coarseH[q * 2]); hi = Math.max(hi, F.coarseH[q * 2 + 1]);
        }
        on = kind;
        if (on) {
          this.box.min.set(x0 - 1, Math.max(hLo, lo - 0.5), z0 - 1); this.box.max.set(x1 + 1, Math.min(hHi, hi + 3.2), z1 + 1);
          on = this.frustum.intersectsBox(this.box);
        }
      }
      k.mesh.visible = on;
      // Nearer blocks first (all after the ground: renderOrder 1..2).
      if (on) k.mesh.renderOrder = 1 + Math.min(0.99, Math.hypot(dx, dz) / 400);
    }
  }

  dispose() {
    // (The kit's own buffers are shared between tiles: only the instanced wrappers go.)
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of [this.field.col, this.field.hgt, this.field.kind, this.field.macro, this.field.tint]) t.dispose();
  }
}
