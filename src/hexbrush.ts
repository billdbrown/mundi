/**
 * Bushes and brush in the hex view (2026-12-06): the kit's eight plants (public/assets/hex/brush.glb, made in
 * obsidian-katana flora/brush; its integration note is flora/brush/MUNDI.md) in place of the planet's blob
 * shrubs. Which plant grows where is brushkit.ts.
 *
 * Drawn the way the grass is (hexgrass.ts): no shrub is placed on the CPU. Each plant and seed has a world
 * grid of cells around the camera, jittered; a cell holds a shrub by its density map (the biome's plan,
 * thinned under trees, off paths, water, fields and snow) times a slow patch noise (stands and gaps). The
 * same cells give LOD0 within ~45 m and LOD1 to ~120 m, so a shrub swaps detail in place; beyond, the
 * kit's impostors (LOD2) stand on a coarser grid, larger, out to a range that grows with the camera's
 * height. Each ring is drawn in blocks the CPU skips when off screen, outside the ring, or where the
 * plant grows nowhere under them. The wind is the grass's (GUST_GLSL): stiff stems, fluttering tips.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LAYERS, L_DEPTH, L_FIELD, L_PATH, L_SNOW, GRASS_STRIDE, type LocalMap } from './hexlocal.ts';
import { GUST_GLSL, gustUniforms } from './hexwind.ts';
import { grassUniforms, GRASS_COMMON } from './hexgrass.ts';
import { PLANTS, PLANT, BIOME_BRUSH, PLANT_MAX, TWIN_SHARE, type Plant, type Season } from './brushkit.ts';

/** Per tile: the eight plants' densities (0..1 of each plant's most, before the patch noise), as two maps. */
export interface BrushField {
  a: THREE.DataTexture; b: THREE.DataTexture;
  /** Which plants grow anywhere on the tile, and the most of each. */
  has: boolean[]; wMax: number[];
  /** The most of each plant per COARSE square, 8 bytes a square, rows north. */
  coarse: Uint8Array; coarseN: number;
  /** Per sample: how much of the ground the shrubs' crowns cover (0..1), for thinning the grass. */
  cover: Float32Array;
}
const COARSE = 16;

/**
 * Build the density maps: grain (hexstyle.ts groundGrain, soil / stone / snow per sample), shade (crowns
 * overhead, at shadeRes) and the tile's frame, as the grass does.
 */
export function brushField(m: LocalMap, grain: Float32Array, shade: Uint8Array, shadeRes: number, inFrame: (x: number, y: number) => boolean): BrushField {
  const R = m.res, N = R * R, G = m.grass;
  const a = new Uint8Array(N * 4), b = new Uint8Array(N * 4), cover = new Float32Array(N);
  const has = PLANTS.map(() => false), wMax = PLANTS.map(() => 0);
  const CN = Math.ceil(m.size / COARSE), coarse = new Uint8Array(CN * CN * 8), cstep = m.size / (R - 1);
  // Per plant: the ground one shrub covers (m2, at its mean size) and how much it shades the grass.
  const area = PLANTS.map((p) => { const P = PLANT[p], s = (P.size[0] + P.size[1]) / 2; return Math.PI * (P.r * s) ** 2 * P.shade; });
  for (let v = 0; v < N; v++) {
    if (!G || !G.length) break;
    const plan = BIOME_BRUSH[G[v * GRASS_STRIDE + 6]];
    if (!plan) continue;
    const L = v * LAYERS, ly = (k: number) => m.layers[L + k];
    const i = v % R, j = (v / R) | 0;
    if (ly(L_FIELD) > 0.5 || ly(L_PATH) > 0.3) continue;
    const h = m.heights[v];
    if (ly(L_DEPTH) > 0 || (m.sea && h < 0.3) || (!Number.isNaN(m.lakeLevel) && m.lakeMask[v] > 0.5 && h < m.lakeLevel + 0.2)) continue;
    if (!inFrame(-m.size / 2 + i * cstep, -m.size / 2 + j * cstep)) continue;
    const sh = shade[Math.min(shadeRes - 1, Math.floor((j + 0.5) / R * shadeRes)) * shadeRes + Math.min(shadeRes - 1, Math.floor((i + 0.5) / R * shadeRes))] / 255;
    const bare = Math.max(grain[v * 3], grain[v * 3 + 1]);
    const snow = ly(L_SNOW), snowK = snow > 0.35 ? 0 : 1 - snow / 0.35 * 0.5;
    const base = Math.max(0, 1 - bare * 1.3) * snowK;
    if (base <= 0) continue;
    const ci = Math.min(CN - 1, Math.floor(i * cstep / COARSE)), cj = Math.min(CN - 1, Math.floor(j * cstep / COARSE));
    let cov = 0;
    PLANTS.forEach((p, k) => {
      const d = plan[p] ?? 0;
      if (!d) return;
      const w = d / PLANT_MAX[p] * base * (PLANT[p].under ? 1 - 0.5 * sh : 1 - sh);
      if (w <= 0.004) return;
      const by = Math.round(255 * Math.min(1, w));
      (k < 4 ? a : b)[v * 4 + (k & 3)] = by;
      has[k] = true; wMax[k] = Math.max(wMax[k], w);
      const q = (cj * CN + ci) * 8 + k;
      coarse[q] = Math.max(coarse[q], by);
      cov += w * PLANT_MAX[p] / 100 * area[k];
    });
    cover[v] = Math.min(0.92, cov);
  }
  const tex = (d: Uint8Array) => {
    const t = new THREE.DataTexture(d, R, R, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  };
  return { a: tex(a), b: tex(b), has, wMax, coarse, coarseN: CN, cover };
}

/** The kit: geometry per plant, seed and LOD, the seeds' sizes, and the atlas. */
export interface BrushKit {
  geo: Map<string, THREE.BufferGeometry>;
  seeds: Map<Plant, { seed: number; H: number; R: number }[]>;
  atlas: THREE.Texture; atlasPx: THREE.Vector2;
}
let kitP: Promise<BrushKit> | null = null;
/** Load the kit once (public/assets/hex/brush.glb: 2 MB, the atlas inside as WebP, quantized attributes). */
export function loadBrushKit(): Promise<BrushKit> {
  return kitP ??= new GLTFLoader().loadAsync('/assets/hex/brush.glb').then((gltf) => {
    const geo = new Map<string, THREE.BufferGeometry>(), seeds = new Map<Plant, { seed: number; H: number; R: number }[]>();
    let atlas: THREE.Texture | null = null;
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // (Node extras: plant, seed, lod, H, R, twin, stiff, tris; the mesh may sit under its node.)
      const e = (Object.keys(mesh.userData).length ? mesh.userData : mesh.parent?.userData ?? {}) as { plant: Plant; seed: number; lod: number; H: number; R: number };
      const name = `${e.plant}_${e.seed}_${e.lod}`;
      geo.set(name, mesh.geometry);
      if (e.lod === 0) {
        if (!seeds.has(e.plant)) seeds.set(e.plant, []);
        seeds.get(e.plant)!.push({ seed: e.seed, H: e.H, R: e.R });
      }
      atlas ??= (mesh.material as THREE.MeshStandardMaterial).map;
    });
    if (!atlas) throw new Error('brush.glb has no atlas');
    const t = atlas as THREE.Texture;
    t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
    const img = t.image as { width?: number; height?: number };
    return { geo, seeds, atlas: t, atlasPx: new THREE.Vector2(img?.width ?? 2048, img?.height ?? 4096) };
  });
}

export const brushUniforms = {
  tBrushA: { value: null as THREE.DataTexture | null },
  tBrushB: { value: null as THREE.DataTexture | null },
  tBrushAtlas: { value: null as THREE.Texture | null },
  uBAtlasPx: { value: new THREE.Vector2(2048, 4096) },
  /** The LOD rings (m): LOD0 to uBR.x, LOD1 to uBR.y, impostors to uBR.z (grows with the camera's height). Nearer
   * than the kit's 45 / 120 m: from the hex camera almost nothing in view is closer than 17 m, and LOD0-1 out there
   * cost ~2 ms in chaparral for detail a pixel can't hold. */
  uBR: { value: new THREE.Vector3(28, 75, 260) },
};

const BRUSH_VERT_COMMON = /* glsl */`
  ${GUST_GLSL}
  ${GRASS_COMMON}
  uniform sampler2D tGrassCol, tGrassHgt, tGrassTint, tBrushA, tBrushB;
  uniform vec3 uGMap, uGCam, uBR; uniform vec2 uGHRange, uGFlip;
  uniform vec2 uBlock, uSize, uPatch; uniform float uBN, uN, uSp, uSalt, uLod, uCh, uWMax, uStiff, uFlutter, uTwin, uLift; uniform vec3 uBTint;
  attribute vec2 gUv; attribute vec3 gNrm; attribute vec4 gVc, gFam; attribute float gH, gFlex, gTdv;
  varying vec2 vBUv; varying vec3 vBTint, vBGround, vBWP; varying float vBH, vBGust, vBTop, vBWood;
  float bEdge(vec2 p, float d, float R) {
    float n = 0.6 * gVn(p * 0.05 + 5.0) + 0.4 * gVn(p * 0.21 + 1.0);
    return smoothstep(R * 0.8, R, d + (n - 0.5) * R * 0.3);
  }
  float bGround(vec2 uv) {
    vec2 t = uv * uGMap.z - 0.5, f = fract(t), b = (floor(t) + 0.5) / uGMap.z, e = vec2(1.0 / uGMap.z, 0.0);
    return mix(mix(texture2D(tGrassHgt, b).r, texture2D(tGrassHgt, b + e.xy).r, f.x),
               mix(texture2D(tGrassHgt, b + e.yx).r, texture2D(tGrassHgt, b + e.xx).r, f.x), f.y);
  }
  #define B_DROP { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }`;

const BRUSH_VERT_MAIN = /* glsl */`
  vec3 gPos, objectNormal;
  {
    float id = float(gl_InstanceID);
    vec2 ij = vec2(mod(id, uBN), floor(id / uBN));
    ij = mix(ij, uBN - 1.0 - ij, uGFlip);
    vec2 wc = floor(uGCam.xz / uSp) + ij + uBlock - floor(uN * 0.5);
    vec2 p = (wc + 0.1 + 0.8 * vec2(gH1(wc + uSalt), gH1(wc + uSalt + 17.3))) * uSp;
    vec2 uv0 = vec2(p.x + uGMap.x, -p.y + uGMap.x) / uGMap.y;
    float d = length(p - uGCam.xz);
    if (uv0.x <= 0.0 || uv0.y <= 0.0 || uv0.x >= 1.0 || uv0.y >= 1.0) B_DROP
    // The rings: LOD0 and LOD1 on the same cells, swapped at a jittered radius; impostors on their own
    // coarser cells, fading in across LOD1's ragged outer edge.
    float dj = d + (gH1(wc + uSalt + 5.5) - 0.5) * 8.0, fade = 1.0;
    if (uLod < 0.5) { if (dj >= uBR.x) B_DROP }
    else if (uLod < 1.5) { if (dj < uBR.x || d > uBR.y * 1.15) B_DROP fade = 1.0 - bEdge(p, d, uBR.y); }
    else { if (d < uBR.y * 0.75 || d > uBR.z * 1.15) B_DROP fade = bEdge(p, d, uBR.y) * (1.0 - bEdge(p, d, uBR.z)); }
    float e = max(uWMax, 0.15);
    float r = gH1(wc + uSalt + 3.1) * e;
    if (r >= uWMax) B_DROP
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(p.x, uGHRange.x, p.y, 1.0);
    vec4 c1 = projectionMatrix * modelViewMatrix * vec4(p.x, uGHRange.y, p.y, 1.0);
    if (d > 5.0 && ((c0.w <= 0.0 && c1.w <= 0.0) || (c0.x > c0.w * 1.25 && c1.x > c1.w * 1.25) || (c0.x < -c0.w * 1.25 && c1.x < -c1.w * 1.25) ||
        (c0.y > c0.w * 1.25 && c1.y > c1.w * 1.25) || (c0.y < -c0.w * 1.25 && c1.y < -c1.w * 1.25))) B_DROP
    vec2 uv = (uv0 * (uGMap.z - 1.0) + 0.5) / uGMap.z;
    vec4 dm = uCh < 3.5 ? texture2D(tBrushA, uv) : texture2D(tBrushB, uv);
    float c = mod(uCh, 4.0);
    float w = c < 0.5 ? dm.r : c < 1.5 ? dm.g : c < 2.5 ? dm.b : dm.a;
    // Stands and gaps: a slow patch noise, never below a quarter of the plan.
    float pn = 0.7 * gVn(p / 24.0 + uCh * 5.3) + 0.3 * gVn(p / 7.0 - uCh * 2.9);
    w *= 0.25 + 1.5 * smoothstep(uPatch.x, uPatch.y, pn);
    if (r >= w * fade) B_DROP
    float rnd = gH1(wc + uSalt + 9.1);
    // (A card missing from some shrubs: cheap variety; fam.z < 0 marks a top card, never dropped.)
    if (gFam.z > 0.0 && fract(gFam.w * 13.7 + rnd * 5.3) < gFam.z) B_DROP
    vec4 tn = texture2D(tGrassTint, uv);
    // Size: the plan's range, smaller where the grass is short (tundra, alpine); impostors stand in for
    // a sparser grid, so a little larger.
    float sc = mix(uSize.x, uSize.y, gH1(wc + uSalt + 7.7)) * sqrt(tn.a * 2.0) * (uLod > 1.5 ? 1.3 : 1.0);
    float sq = 0.85 + 0.3 * gH1(wc + uSalt + 8.3);
    float sxz = sc * sqrt(2.0 - sq), sy = sc * sq;
    float ang = gH1(wc + uSalt + 2.9) * 6.2832, ca = cos(ang), sa = sin(ang);
    vec3 q = vec3(position.x * sxz, position.y * sy, position.z * sxz);
    q = vec3(q.x * ca - q.z * sa, q.y, q.x * sa + q.z * ca);
    vec3 n = normalize(vec3(gNrm.x * ca - gNrm.z * sa, gNrm.y, gNrm.x * sa + gNrm.z * ca));
    vec2 leanDir = vec2(cos(rnd * 40.0), sin(rnd * 40.0));
    q.xz += leanDir * (gH1(wc + uSalt + 4.4) - 0.5) * 0.12 * q.y;
    // The wind: the grass's gusts; stiff stems bend with height squared, card tips flutter.
    vec2 wd = gustDir();
    float g = gustAt(p), ph = rnd * 6.2832;
    float bend = (uGWK * (0.25 + g) + uGWK * 0.15 * sin(uGWT * 1.3 + ph + dot(p, wd) * 0.2)) / uStiff;
    float hh = clamp(gH, 0.0, 1.3), Hw = max(q.y, 0.0);
    vec2 off = wd * bend * hh * hh * 0.16 * (0.4 + sy);
    float fl = gFlex * (0.35 + g) * uGWK * uFlutter;
    vec3 flut = vec3(sin(uGWT * 6.3 + ph + gFam.w * 17.0 + gH * 5.0), 0.5 * sin(uGWT * 5.1 + ph * 1.7 + gFam.w * 9.0),
                     cos(uGWT * 7.1 + ph + gFam.w * 23.0)) * fl * 0.035;
    q.xz += off;
    q.y -= dot(off, off) * 0.5 / max(Hw + 0.2, 0.2) * step(0.001, Hw);
    q += flut * (1.0 - gVc.a);
    gPos = vec3(p.x, bGround(uv) - 0.03, p.y) + q;
    objectNormal = normalize(n + vec3(off.x, 0.0, off.y) * 0.5);
    // The twin (bloom, out of flower, green, copper): in drifts, by a 30 m noise.
    float twin = uTwin < 0.0 ? 0.0 : uTwin > 0.99 ? 1.0 : step(gVn(p / 30.0 - uCh * 3.7), 0.5 + (uTwin - 0.5) * 0.9);
    float sib = floor(fract(gFam.w * 7.13 + rnd * 3.71) * gFam.y);
    vBUv = gUv + vec2(sib * gFam.x, twin * gTdv);
    vBTop = gFam.z < 0.0 ? 1.0 : 0.0; vBWood = gVc.a; vBH = hh; vBGust = g; vBWP = gPos;
    vec3 gc = texture2D(tGrassCol, uv).rgb; vBGround = gc * gc;
    float cj = gH1(wc + uSalt + 6.6);
    vec3 tint = uBTint * uLift * (0.84 + 0.32 * cj) * vec3(1.0 + 0.10 * (cj - 0.5), 1.0, 1.0 - 0.14 * (cj - 0.5));
    // (Wood samples a white patch: its colour is the vertex colour. On cards the vertex colour is occlusion.)
    vBTint = gVc.a > 0.5 ? gVc.rgb * (0.8 + 0.4 * cj) * sqrt(uLift) : tint * gVc.rgb;
  }`;

const BRUSH_FRAG_COMMON = /* glsl */`
  ${GRASS_COMMON}
  uniform sampler2D tBrushAtlas; uniform vec2 uBAtlasPx; uniform float uMipK, uBerry, uRootK, uTransK; uniform vec3 uGCam;
  varying vec2 vBUv; varying vec3 vBTint, vBGround, vBWP; varying float vBH, vBGust, vBTop, vBWood;`;

const BRUSH_FRAG_COLOR = /* glsl */`
  {
    vec4 tx = texture2D(tBrushAtlas, vBUv);
    vec2 dx = dFdx(vBUv * uBAtlasPx), dy = dFdy(vBUv * uBAtlasPx);
    float mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
    float a = vBWood > 0.5 ? 1.0 : tx.a * (1.0 + uMipK * mip);
    vec3 V = normalize(uGCam - vBWP);
    if (vBTop > 0.5) a *= smoothstep(0.30, 0.62, abs(V.y));               // top cards are for cameras above
    if (a < 0.5) discard;
    vec3 alb = vBWood > 0.5 ? vBTint : tx.rgb * vBTint;
    // Berries far off: red specks over the leaf cards (one per 16 texels, never under ~1.5 px), once the
    // texture's own are too small to see.
    if (uBerry > 0.5 && vBWood < 0.5 && vBTop < 0.5) {
      vec2 bc = vBUv * uBAtlasPx / 16.0, bi = floor(bc), bf = fract(bc);
      float fp = length(fwidth(bc));
      float on = step(gH1(bi + 0.37), 0.04) * smoothstep(0.2, 0.45, vBH);
      vec2 ctr = 0.3 + 0.4 * vec2(gH1(bi + 1.1), gH1(bi + 2.3));
      float rad = max(0.14, fp * 0.75);
      float cov = on * (1.0 - smoothstep(rad - fp * 0.5, rad + fp * 0.5, length(bf - ctr)));
      alb = mix(alb, vec3(0.62, 0.025, 0.02), cov * smoothstep(0.3, 0.6, fp));
    }
    // The base dark and earthy into the ground (no floating mounds); the gust's sheen; its own shade low down.
    alb = mix(vBGround * 0.55, alb, smoothstep(0.0, uRootK, vBH));
    alb *= 0.9 + 0.25 * vBGust * smoothstep(0.3, 1.0, vBH);
    alb *= mix(0.7, 1.0, smoothstep(0.0, 0.85, vBH));
    diffuseColor = vec4(alb, 1.0);
  }`;

const BRUSH_TRANSLUCENT = /* glsl */`
  {
    float tr = vBWood > 0.5 ? 0.0 : pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0) * (0.3 + 0.7 * smoothstep(0.2, 1.0, vBH)) * uTransK * (1.0 - 0.8 * vBTop);
    float dl = dot(geometryNormal, directLight.direction);
    float wrap = max(0.0, clamp(dl * 0.6 + 0.4, 0.0, 1.0) - saturate(dl)) * 0.5 * (1.0 - vBTop);
    reflectedLight.directDiffuse += directLight.color * RECIPROCAL_PI * material.diffuseColor * (vec3(1.1, 1.2, 0.7) * tr + wrap);
  }`;

/** The kit's shrub as the instancing shader wants it: its attributes renamed (gUv, gNrm, gVc...). */
function shrubGeometry(src: THREE.BufferGeometry, instances: number) {
  const g = new THREE.InstancedBufferGeometry();
  const A = (k: string) => src.getAttribute(k);
  g.setAttribute('position', A('position'));
  g.setAttribute('gUv', A('uv'));
  g.setAttribute('gNrm', A('normal'));
  g.setAttribute('gVc', A('color'));
  g.setAttribute('gFam', A('_fam'));
  g.setAttribute('gH', A('_h'));
  g.setAttribute('gFlex', A('_flex'));
  g.setAttribute('gTdv', A('_tdv'));
  g.setIndex(src.getIndex());
  g.instanceCount = instances;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  return g;
}

function shrubMaterial(per: Record<string, THREE.IUniform>) {
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.userData.per = per;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, grassUniforms, gustUniforms, brushUniforms, per);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + BRUSH_VERT_COMMON)
      .replace('#include <beginnormal_vertex>', BRUSH_VERT_MAIN)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BRUSH_FRAG_COMMON)
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + BRUSH_FRAG_COLOR)
      .replace('#include <lights_lambert_pars_fragment>', THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
        /(void RE_Direct_Lambert\([^)]*\) \{)/, '$1\n' + BRUSH_TRANSLUCENT));
  };
  mat.customProgramCacheKey = () => 'hexbrush';
  return mat;
}

/** LOD rings: blocks per side, how far the ring's square reaches (m), and the grid's spacing factor. */
const RINGS = [{ B: 2, reach: (R: THREE.Vector3) => R.x + 6, spK: 1 }, { B: 4, reach: (R: THREE.Vector3) => R.y * 1.15, spK: 1 }, { B: 4, reach: () => IMPOSTOR_MAX * 1.15, spK: 2 }];
/** The farthest the impostors go (m), from high up. */
const IMPOSTOR_MAX = 600;

export class Brush {
  readonly group = new THREE.Group();
  readonly field: BrushField;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private kitOn = false;
  private readonly dress: (mat: THREE.Material) => void;
  private readonly season: Season;
  private blocks: { mesh: THREE.Mesh; sp: number; x0: number; z0: number; b: number; ch: number; lod: number }[] = [];
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();
  private box = new THREE.Box3();

  constructor(field: BrushField, kit: BrushKit | null, dress: (mat: THREE.Material) => void = () => {}, season: Season = 'summer') {
    this.field = field; this.dress = dress; this.season = season;
    brushUniforms.tBrushA.value = field.a;
    brushUniforms.tBrushB.value = field.b;
    if (kit) this.useKit(kit);
  }

  /** The kit's plants, for those on this tile (they can arrive after the tile is built). */
  useKit(kit: BrushKit) {
    if (this.kitOn) return;
    this.kitOn = true;
    brushUniforms.tBrushAtlas.value = kit.atlas;
    brushUniforms.uBAtlasPx.value.copy(kit.atlasPx);
    const R = brushUniforms.uBR.value;
    PLANTS.forEach((plant, ch) => {
      if (!this.field.has[ch]) return;
      const P = PLANT[plant], seeds = kit.seeds.get(plant) ?? [];
      // Each seed its own grid: a plant's density shared between its seeds, and (as the grass does) a
      // coarser grid where the plant is only a share of the tile's, with each cell more likely kept.
      const wm = Math.min(1.75, 1.75 * this.field.wMax[ch] + 0.01), e = Math.max(wm, 0.15);
      // (A cell's area: 100 / (most per 100 m2 x e), times the seeds sharing it; e is the most this tile
      // asks for, the patch noise's 1.75 included, so a cell is kept with chance (density x patch) / e.)
      const base = Math.sqrt(100 / PLANT_MAX[plant] * seeds.length / e);
      const twin = TWIN_SHARE[this.season][plant];
      seeds.forEach((s, si) => {
        const salt = 11.3 * (ch + 1) + 3.7 * (si + 1);
        RINGS.forEach((ring, lod) => {
          const src = kit.geo.get(`${plant}_${s.seed}_${lod}`);
          if (!src) return;
          const sp = base * ring.spK, n0 = Math.ceil(2 * ring.reach(R) / sp) + 2;
          const b = Math.ceil(n0 / ring.B), n = ring.B * b;
          const g = shrubGeometry(src, b * b);
          this.geos.push(g);
          for (let by = 0; by < ring.B; by++) for (let bx = 0; bx < ring.B; bx++) {
            const per: Record<string, THREE.IUniform> = {
              uBlock: { value: new THREE.Vector2(bx * b, by * b) }, uBN: { value: b }, uN: { value: n }, uSp: { value: sp },
              uSalt: { value: salt + (lod === 2 ? 0.51 : 0) }, uLod: { value: lod }, uCh: { value: ch }, uWMax: { value: wm },
              uSize: { value: new THREE.Vector2(...P.size) }, uPatch: { value: new THREE.Vector2(...P.patch) },
              uStiff: { value: P.stiff }, uFlutter: { value: P.flutter }, uTwin: { value: twin ?? -1 },
              uMipK: { value: P.twig && lod < 2 ? 0 : 0.045 * (P.thick ?? 1) }, uLift: { value: P.lift ?? 1 }, uBTint: { value: new THREE.Vector3(...(P.tint ?? [1, 1, 1])) }, uBerry: { value: plant === 'berry' ? 1 : 0 },
              uRootK: { value: P.root }, uTransK: { value: P.trans },
            };
            const mat = shrubMaterial(per);
            this.dress(mat);
            const mesh = new THREE.Mesh(g, mat);
            mesh.frustumCulled = false; mesh.receiveShadow = true;
            mesh.renderOrder = 1;
            mesh.name = 'brush';
            mesh.userData.brush = `${plant}_${s.seed}_lod${lod}`;
            this.group.add(mesh);
            this.mats.push(mat);
            this.blocks.push({ mesh, sp, x0: bx * b - Math.floor(n / 2), z0: by * b - Math.floor(n / 2), b, ch, lod });
          }
        });
      });
    });
  }

  /** Follow the camera (map coordinates) at hAG metres up; draw only the blocks that can show. */
  update(camera: THREE.PerspectiveCamera, hAG: number) {
    if (!this.blocks.length) return;
    const R = brushUniforms.uBR.value;
    R.z = Math.min(IMPOSTOR_MAX, Math.max(240, hAG * 2.5));
    const cam = camera.position;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const hLo = grassUniforms.uGHRange.value.x, hHi = grassUniforms.uGHRange.value.y;
    const half = grassUniforms.uGMap.value.x, F = this.field, CN = F.coarseN;
    for (const k of this.blocks) {
      const x0 = (Math.floor(cam.x / k.sp) + k.x0) * k.sp, z0 = (Math.floor(cam.z / k.sp) + k.z0) * k.sp, x1 = x0 + k.b * k.sp, z1 = z0 + k.b * k.sp;
      const dx = Math.max(x0 - cam.x, 0, cam.x - x1), dz = Math.max(z0 - cam.z, 0, cam.z - z1);
      const fx = Math.max(Math.abs(cam.x - x0), Math.abs(cam.x - x1)), fz = Math.max(Math.abs(cam.z - z0), Math.abs(cam.z - z1));
      const near = Math.hypot(dx, dz), far = Math.hypot(fx, fz);
      // In its ring.
      let on = k.lod === 0 ? near < R.x + 6 : k.lod === 1 ? near < R.y * 1.15 && far > R.x - 6 : near < R.z * 1.15 && far > R.y * 0.75;
      if (on) {
        on = false;
        const i0 = Math.max(0, Math.floor((x0 + half) / COARSE)), i1 = Math.min(CN - 1, Math.floor((x1 + half) / COARSE));
        const j0 = Math.max(0, Math.floor((-z1 + half) / COARSE)), j1 = Math.min(CN - 1, Math.floor((-z0 + half) / COARSE));
        for (let j = j0; j <= j1 && !on; j++) for (let i = i0; i <= i1; i++) if (F.coarse[(j * CN + i) * 8 + k.ch] > 1) { on = true; break; }
      }
      if (on) {
        this.box.min.set(x0 - 2, hLo, z0 - 2); this.box.max.set(x1 + 2, hHi, z1 + 2);
        on = this.frustum.intersectsBox(this.box);
      }
      k.mesh.visible = on;
      if (on) k.mesh.renderOrder = 1 + Math.min(0.99, near / 800);
    }
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.field.a.dispose(); this.field.b.dispose();
  }
}
