/**
 * Rocks in the hex view (2026-12-12): obsidian-katana's rock kit (public/assets/hex/rocks.glb, from stone/rocks; its
 * integration note is stone/rocks/MUNDI.md) in place of the plant pack's rocks. Four kinds (boulder, slab, outcrop,
 * scree patch), a few picked seeds each, at three levels of detail; one material for all of them that colours the
 * stone by type (granite, basalt, sandstone) and weathers it per rock (moss, snow, desert varnish and sand, lichen),
 * from what the generator knew where it lies (rockkit.ts, packed in the plant's colour slot by hexlocal.ts).
 *
 * Each rock is set on the ground the way the kit's field page does it: tilted toward the slope (slabs and scree
 * patches most, outcrops least), then sunk so its tilted base lies under the lowest ground in its footprint, a little
 * further for good measure. Talus at a cliff's foot gets its biggest blocks; on a cliff face, slabs are set into the
 * rock as ledges. Detail by distance, as the trees: LOD0 within 70 m, LOD1 to 180 m, the kit's low mesh beyond (with
 * the baked normals it lights the same at any size, so the swaps don't show). Shadows from LOD1 (an unseen copy of it
 * under the LOD0 rocks casts for them); the far mesh receives only.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { grassUniforms } from './hexgrass.ts';

export interface RockSeed { kind: string; seed: number; H: number; R: number; sink: number }
export interface RockKitData { seeds: Map<string, RockSeed[]>; geo: Map<string, THREE.BufferGeometry>; mat: THREE.Material; unseen: THREE.Material; depth: THREE.Material }

let kitP: Promise<RockKitData> | null = null, kit: RockKitData | null = null;
let dressMat: (m: THREE.Material) => void = () => {};
/** The view's hooks (atmosphere, shadow cascades), for the rock material when it is made. */
export function setRockDress(f: (m: THREE.Material) => void) { dressMat = f; }
export const rockKitReady = () => kit;

/** The rock material (the kit's field/rock_shader.js), in map space: Mundi's hex sits on the planet in Golden Earth. */
const STONE_GLSL = /* glsl */`
  const vec3 ST_GRANITE = vec3(0.315, 0.305, 0.285), ST_BASALT = vec3(0.135, 0.137, 0.142), ST_SAND = vec3(0.47, 0.265, 0.155);
  const vec3 MOSS_A = vec3(0.07, 0.11, 0.03), MOSS_B = vec3(0.15, 0.20, 0.055);
  const vec3 LICHEN_A = vec3(0.50, 0.51, 0.44), LICHEN_B = vec3(0.55, 0.36, 0.10), LICHEN_C = vec3(0.30, 0.34, 0.20);
  const vec3 SNOW = vec3(0.86, 0.89, 0.94), VARNISH = vec3(0.11, 0.065, 0.04);
  // (No sin() hash: at map coordinates in the hundreds of metres it lost precision and turned to per-pixel noise.)
  float rh1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float rvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(rh1(i), rh1(i + vec2(1, 0)), f.x), mix(rh1(i + vec2(0, 1)), rh1(i + vec2(1, 1)), f.x), f.y); }
  float rvn3(vec3 p) { return 0.5 * (rvn(p.xy + p.z * 1.7) + rvn(p.yz * 1.13 + p.x * 0.9 + 3.1)); }
  float rfbm(vec3 p) { return 0.55 * rvn3(p) + 0.3 * rvn3(p * 2.3 + 1.7) + 0.15 * rvn3(p * 5.1 + 4.2); }`;

function rockMaterial(tNrm: THREE.Texture, tAO: THREE.Texture, tDetail: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  const U = { tNrm: { value: tNrm }, tAO: { value: tAO }, tDetail: { value: tDetail }, uRockLift: { value: 1.0 } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { tGrassHgt: grassUniforms.tGrassHgt, tGrassCol: grassUniforms.tGrassCol, uGMap: grassUniforms.uGMap });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 iStone; attribute vec4 iWx; attribute vec2 iRnd; attribute vec2 rUv;
        varying vec3 vRM, vRW, vOP; varying vec4 vStone, vWx; varying vec2 vRUv, vRnd; varying mat3 vNMm, vNMw; varying float vCamD;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vOP = position; vRUv = rUv; vStone = iStone; vWx = iWx; vRnd = iRnd;
        // (Map space for the ground, the stone's texture and the weather; world space for the light.)
        vNMm = inverse(transpose(mat3(instanceMatrix)));
        vNMw = inverse(transpose(mat3(modelMatrix) * mat3(instanceMatrix)));
        vRM = (instanceMatrix * vec4(transformed, 1.0)).xyz;
        vRW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vCamD = length((inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - vRM);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${STONE_GLSL}
        uniform sampler2D tNrm, tAO, tDetail, tGrassHgt, tGrassCol; uniform vec3 uGMap; uniform float uRockLift; uniform mat4 modelMatrix;
        varying vec3 vRM, vRW, vOP; varying vec4 vStone, vWx; varying vec2 vRUv, vRnd; varying mat3 vNMm, vNMw; varying float vCamD;
        vec3 gWN; float gAO, gSnow;`)
      .replace('#include <normal_fragment_maps>', `{
        // The baked normal in world space, with a fine triplanar relief (map space), as a surface gradient.
        vec3 nm = normalize(vNMm * (texture2D(tNrm, vRUv).xyz * 2.0 - 1.0));
        vec3 aw = pow(abs(nm), vec3(4.0)); aw /= aw.x + aw.y + aw.z;
        vec3 dp = vRM * 1.6;
        float hgt = aw.x * texture2D(tDetail, dp.zy).a + aw.y * texture2D(tDetail, dp.xz).a + aw.z * texture2D(tDetail, dp.xy).a;
        // (Derivatives in map space: world positions are planet-sized in Golden Earth and too coarse to difference.)
        vec3 wn = nm;
        vec3 dpx = dFdx(vRM), dpy = dFdy(vRM);
        float hx = dFdx(hgt), hy = dFdy(hgt);
        vec3 r1 = cross(dpy, wn), r2 = cross(wn, dpx);
        float det = dot(dpx, r1);
        float fade = (1.0 - smoothstep(14.0, 40.0, vCamD)) * (1.0 - 0.8 * gSnow);
        vec3 grad = sign(det) * (hx * r1 + hy * r2);
        wn = normalize(abs(det) * wn - grad * 0.012 * fade);
        wn = normalize(mat3(modelMatrix) * wn);
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
      }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float st = vStone.a;
        vec3 base = st < 0.5 ? ST_GRANITE : st < 1.5 ? ST_BASALT : ST_SAND;
        vec3 bn = texture2D(tNrm, vRUv).xyz * 2.0 - 1.0;
        gWN = normalize(vNMw * bn);
        vec3 gn = normalize(vNMm * bn);
        vec3 aw = pow(abs(gn), vec3(4.0)); aw /= aw.x + aw.y + aw.z;
        vec3 dp = vRM * 0.55 + vRnd.x * 7.0;
        vec4 d = aw.x * texture2D(tDetail, dp.zy) + aw.y * texture2D(tDetail, dp.xz) + aw.z * texture2D(tDetail, dp.xy);
        float lum = st < 0.5 ? d.r : st < 1.5 ? d.g : d.b;
        // Sandstone: bedding bands along the rock's own layers, so a tilted plate shows tilted strata.
        float band = st > 1.5 ? 0.86 + 0.28 * rvn(vec2(vOP.y * 9.0 + rvn(vOP.xz * 1.3) * 1.5, vRnd.x * 13.0)) : 1.0;
        vec3 alb = base * mix(1.0, 2.0 * lum, 0.8) * band * vStone.rgb * uRockLift;
        alb *= 0.9 + 0.2 * vRnd.x;
        vec2 ac = texture2D(tAO, vRUv).rg;
        float ao = ac.r, cv = ac.g; gAO = ao; gSnow = 0.0;
        alb *= mix(0.82, 1.18, smoothstep(0.3, 0.75, cv));
        // The ground under this point (the grass's maps: height in metres, the painted colour).
        vec2 muv = (vec2(vRM.x + uGMap.x, -vRM.z + uGMap.x) / uGMap.y * (uGMap.z - 1.0) + 0.5) / uGMap.z;
        float gh = texture2D(tGrassHgt, muv).r;
        vec3 gc = texture2D(tGrassCol, muv).rgb; gc *= gc;
        float above = vRM.y - gh;
        // (Map space: y up; three's +z is south, so a north face has n.z < 0.)
        float up = gn.y, north = -gn.z;
        float n1 = rfbm(vRM * 1.3 + vRnd.x * 5.0), n2 = rfbm(vRM * 4.7 + 2.0);
        // Desert varnish down the sides, strongest mid-height.
        float streak = rvn(vec2(dot(vRM.xz, vec2(0.8, 0.6)) * 3.1, vRM.y * 0.35 + vRnd.x * 9.0));
        float varn = vWx.z * (1.0 - smoothstep(0.35, 0.85, up)) * smoothstep(0.35, 0.75, streak + 0.25 * n1) * smoothstep(0.05, 0.5, above);
        alb = mix(alb, VARNISH * (0.8 + 0.4 * n2), varn * 0.75);
        // Lichen flecks: pale grey-green and rust, on tops and the weather side.
        // (Fine flecks a few centimetres across, thicker in patches; not blotches.)
        float fl = 0.6 * rvn3(vRM * 13.0 + 5.0) + 0.4 * rvn3(vRM * 31.0 + 9.0);
        float lf = smoothstep(0.6, 0.66, fl + 0.18 * (n1 - 0.5) + 0.1 * up) * vWx.w;
        vec3 lc = mix(LICHEN_A, mix(LICHEN_C, LICHEN_B, step(0.6, rvn(vRM.xz * 7.1))), step(0.45, rvn(vRM.xz * 3.3 + 3.0)));
        alb = mix(alb, lc, lf * 0.85);
        // Moss on wet ground: tops, north faces and creases first, thickest near the ground.
        float mm = vWx.x * smoothstep(0.25, 0.75, 0.55 * up + 0.45 * north + 0.6 * (1.0 - ao) + 0.5 * (n1 - 0.5) + 0.35 * (1.0 - smoothstep(0.0, 1.2, above)));
        alb = mix(alb, mix(MOSS_A, MOSS_B, n2) * (0.85 + 0.3 * n1), smoothstep(0.35, 0.65, mm));
        // Snow on top faces, thin to the edges.
        float sn = vWx.y * smoothstep(0.42, 0.7, up + 0.22 * (n1 - 0.5) + 0.12 * (cv - 0.5));
        alb = mix(alb, SNOW * (0.92 + 0.1 * n2), sn); gSnow = sn;
        // Sand and dust at the base and lying on ledges.
        float sand = vWx.z * max(1.0 - smoothstep(0.0, 0.35 + 0.25 * n1, above), smoothstep(0.82, 0.95, up) * smoothstep(0.5, 0.7, n1) * 0.8);
        alb = mix(alb, gc * 1.05, sand);
        // The base: the soil's colour a hand's breadth up, then a dark contact band at the ground.
        alb = mix(alb, gc * 0.75, (1.0 - smoothstep(0.0, 0.16, above)) * 0.55);
        alb *= mix(0.45, 1.0, smoothstep(-0.02, 0.22, above));
        alb *= mix(0.72, 1.0, ao);
        diffuseColor.rgb = alb;
      }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.9, 0.7, gSnow);')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= mix(0.3, 1.0, gAO);');
  };
  m.customProgramCacheKey = () => 'hexrock';
  dressMat(m);
  return m;
}

/**
 * The rocks' shadow, drawn a few centimetres inside the stone: the caster is LOD1 under a LOD0 surface that does not
 * quite match it, and without the inset the stone shadows itself in a speckle.
 */
function insetDepth() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed -= normal * 0.08;');
  };
  m.customProgramCacheKey = () => 'hexrockdepth';
  return m;
}

/** The kit, fetched once. */
export function loadRockKit(): Promise<RockKitData> {
  return kitP ??= new GLTFLoader().loadAsync('/assets/hex/rocks.glb').then((gltf) => {
    const geo = new Map<string, THREE.BufferGeometry>(), seeds = new Map<string, RockSeed[]>();
    let mat: THREE.MeshStandardMaterial | null = null;
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const e = (Object.keys(mesh.userData).length ? mesh.userData : mesh.parent?.userData ?? {}) as { kind: string; seed: number; lod: number; H: number; R: number; sink: number };
      const g = mesh.geometry;
      g.setAttribute('rUv', g.getAttribute('uv'));
      geo.set(`${e.kind}_${e.seed}_${e.lod}`, g);
      if (e.lod === 0) { if (!seeds.has(e.kind)) seeds.set(e.kind, []); seeds.get(e.kind)!.push({ kind: e.kind, seed: e.seed, H: e.H, R: e.R, sink: e.sink }); }
      mat ??= mesh.material as THREE.MeshStandardMaterial;
    });
    const M = mat as unknown as THREE.MeshStandardMaterial;
    const detail = M.map!, nrm = M.normalMap!, ao = M.aoMap!;
    detail.colorSpace = THREE.NoColorSpace; detail.wrapS = detail.wrapT = THREE.RepeatWrapping; detail.needsUpdate = true;
    for (const t of [nrm, ao]) { t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; }
    kit = { seeds, geo, mat: rockMaterial(nrm, ao, detail), unseen: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), depth: insetDepth() };
    return kit;
  });
}

/** One rock's instance: matrix (16), stone (tint rgb, type), weathering (moss, snow, dry, lichen), random. */
export interface RockInstance { mtx: number[]; stone: number[]; wx: number[]; rnd: number; cast: boolean }

/**
 * The kit's rocks for one hex: per kind and seed, LOD0 within `near` metres, LOD1 to `mid`, the low mesh beyond, and
 * LOD1's shadow for the LOD0 rocks; swapped as the camera moves.
 */
export class KitRocks {
  readonly group = new THREE.Group();
  private sets: { m: THREE.InstancedMesh[]; at: THREE.InstancedBufferAttribute[][]; mtx: Float32Array; stone: Float32Array; wx: Float32Array; rnd: Float32Array; pos: Float32Array; cast: Uint8Array }[] = [];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private readonly near: number;
  private readonly mid: number;

  constructor(byModel: Map<string, RockInstance[]>, near: number, mid: number) {
    this.near = near; this.mid = mid;
    const K = kit!;
    for (const [key, list] of byModel) {
      const n = list.length;
      const mtx = new Float32Array(n * 16), stone = new Float32Array(n * 4), wx = new Float32Array(n * 4), rnd = new Float32Array(n * 2), pos = new Float32Array(n * 3), cast = new Uint8Array(n);
      list.forEach((r, k) => { mtx.set(r.mtx, k * 16); stone.set(r.stone, k * 4); wx.set(r.wx, k * 4); rnd[k * 2] = r.rnd; pos.set([r.mtx[12], r.mtx[13], r.mtx[14]], k * 3); cast[k] = r.cast ? 1 : 0; });
      const ms: THREE.InstancedMesh[] = [], ats: THREE.InstancedBufferAttribute[][] = [];
      // LOD0 (no shadow of its own), LOD1, the low mesh, LOD1's shadow under the LOD0 rocks, and LOD1 for stones too
      // small to be worth a shadow.
      for (const [lod, cast, seen] of [[0, false, true], [1, true, true], [2, false, true], [1, true, false], [1, false, true]] as const) {
        const src = K.geo.get(`${key}_${lod}`)!, g = new THREE.BufferGeometry();
        for (const a of ['position', 'normal', 'rUv'] as const) g.setAttribute(a, src.getAttribute(a));
        g.setIndex(src.getIndex());
        const at = [new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4), new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4), new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2)];
        g.setAttribute('iStone', at[0]); g.setAttribute('iWx', at[1]); g.setAttribute('iRnd', at[2]);
        const m = new THREE.InstancedMesh(g, seen ? K.mat : K.unseen, n);
        m.count = 0; m.castShadow = cast; m.receiveShadow = seen; m.frustumCulled = false;
        if (cast) m.customDepthMaterial = K.depth;
        m.name = 'plants';
        this.group.add(m); ms.push(m); ats.push(at);
      }
      this.sets.push({ m: ms, at: ats, mtx, stone, wx, rnd, pos, cast });
    }
  }

  /** Swap detail as the camera moves (cam in the rocks' own coordinates). Cheap unless it moved. */
  update(cam: THREE.Vector3) {
    if (cam.distanceToSquared(this.last) < (this.near * 0.1) ** 2) return;
    this.last.copy(cam);
    const n2 = this.near * this.near, m2 = this.mid * this.mid;
    for (const s of this.sets) {
      const c = [0, 0, 0, 0, 0];
      const put = (b: number, k: number) => {
        const j = c[b]++, A = s.at[b];
        (s.m[b].instanceMatrix.array as Float32Array).set(s.mtx.subarray(k * 16, k * 16 + 16), j * 16);
        (A[0].array as Float32Array).set(s.stone.subarray(k * 4, k * 4 + 4), j * 4);
        (A[1].array as Float32Array).set(s.wx.subarray(k * 4, k * 4 + 4), j * 4);
        (A[2].array as Float32Array).set(s.rnd.subarray(k * 2, k * 2 + 2), j * 2);
      };
      for (let k = 0; k < s.pos.length / 3; k++) {
        const dx = s.pos[k * 3] - cam.x, dy = s.pos[k * 3 + 1] - cam.y, dz = s.pos[k * 3 + 2] - cam.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < n2) { put(0, k); if (s.cast[k]) put(3, k); } else if (d2 < m2) put(s.cast[k] ? 1 : 4, k); else put(2, k);
      }
      s.m.forEach((m, b) => { m.count = c[b]; m.instanceMatrix.needsUpdate = true; for (const a of s.at[b]) a.needsUpdate = true; });
    }
  }

  dispose() { for (const s of this.sets) for (const m of s.m) { m.geometry.dispose(); m.dispose(); } }
}
