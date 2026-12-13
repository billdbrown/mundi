/**
 * The kit's trees in the hex view (2026-12-07): obsidian-katana's trees (public/assets/hex/trees/<tree>.glb, packed by
 * obsidian-katana flora/trees/pack.mjs) in place of the plant pack's and the planet's own, for the kinds treekit.ts
 * maps. Each tree file is fetched the first time a hex needs it.
 *
 * A tree file holds, per picked seed: LOD1 (crown cards and limbs, ~800-1,200 triangles), a mid LOD (~250: trunk, main
 * limbs and the largest card clusters) and an octahedral impostor (octimpostor.ts: the tree baked from 49 directions,
 * colour and normals). Wood samples the tree's bark texture (<tree>_bark.webp) tinted by its vertex colour; vertex
 * alpha is 0 on wood and 1 on leaves. The hex places them as instances: LOD1 near the camera, the mid LOD beyond, the
 * impostor past that, swapped as the camera moves (as PackPlants does). They sway in the shared wind (hexwind.ts: the
 * grass's and shrubs' gusts), stiffer than either: trunks hold still, the crown moves, and their shadows move too.
 * Shadows come from the mid LOD alone (an unseen copy of it under the LOD1 trees): LOD1 casting cost ~1 ms in dense
 * woods for a shadow nobody could tell apart.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SWAY_GLSL, gustUniforms, wind } from './hexwind.ts';
import { TWIN_FILES, type KitTree } from './treekit.ts';
import { octImpostor } from './octimpostor.ts';

interface Seed { seed: number; H: number; R: number; C: THREE.Vector3; OR: number; N: number; oct: THREE.Texture; octN: THREE.Texture }
export interface KitTreeData {
  name: string;
  seeds: Seed[];
  /** Per `<seed>_<lod>`: LOD1, LOD2 (the mid LOD) and 3 (the impostor's card). */
  geo: Map<string, THREE.BufferGeometry>;
  /** The leaf texture (cards) and the bark (wood). */
  leaf: THREE.Texture; bark: THREE.Texture;
  /** Hex materials: the model (LOD1 and mid) and its shadow caster; each seed's impostor; the shadow proxy's (unseen). */
  mat: THREE.Material; depth: THREE.Material; oct: Map<number, THREE.Material>; unseen: THREE.Material;
  /** Leafless (TWIN_FILES `bare`): no cards, and the mid LOD stands in for the impostor. */
  bare: boolean;
}

/** How stiff the trees are in the wind (the grass runs 0.75-1.6, the shrubs 1.6-3.5). */
const TREE_STIFF = 4;

/** GLSL for the vertex stage: the wind on a life-size tree, `uTreeH` metres tall, in the model's own metres. */
const TREE_SWAY = /* glsl */`
  #include <begin_vertex>
  #ifdef USE_INSTANCING
  {
    vec3 base = instanceMatrix[3].xyz;
    float y01 = clamp(position.y / uTreeH, 0.0, 1.2);
    // (leaf: 1 on crown cards, 0 on wood: the trunk bends, only the leaves flutter.)
    transformed += windSway(base.xz, y01, vTreeLeaf, ${TREE_STIFF.toFixed(1)}) * uTreeH;
  }
  #endif`;

/** Cards take the leaf texture; wood the bark, tinted by its vertex colour. */
const TREE_MAP = /* glsl */`
  vec4 sampledDiffuseColor = vTreeLeaf > 0.5 ? texture2D( map, vMapUv ) : vec4( texture2D( tBark, vMapUv ).rgb, 1.0 );
  diffuseColor *= sampledDiffuseColor;`;

/** The tree look: leaves from the atlas tinted by the instance colour, wood the bark texture by its vertex colour. */
function leafMaterial(map: THREE.Texture, bark: THREE.Texture, H: number, dress: (m: THREE.Material) => void) {
  const mat = new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, wind, gustUniforms, { uTreeH: { value: H }, tBark: { value: bark } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${SWAY_GLSL}\nuniform float uTreeH;\nvarying float vTreeLeaf;`)
      .replace('#include <color_vertex>', `
        vTreeLeaf = color.a;
        vColor = vec4(color.rgb, 1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, color.a);
        #endif`)
      .replace('#include <begin_vertex>', TREE_SWAY);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTreeLeaf;\nuniform sampler2D tBark;')
      // (The kit's normals are rounded crown normals, not the cards' faces: both sides lit alike.)
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      .replace('#include <map_fragment>', TREE_MAP);
  };
  mat.customProgramCacheKey = () => 'kittree';
  dress(mat);
  return mat;
}

/** The shadow caster for it: the same wind, and the leaves' cut-outs (wood always solid). */
function depthMaterial(map: THREE.Texture, H: number) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, wind, gustUniforms, { uTreeH: { value: H } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${SWAY_GLSL}\nuniform float uTreeH;\nattribute vec4 color;\nvarying float vTreeLeaf;`)
      .replace('#include <begin_vertex>', 'vTreeLeaf = color.a;\n' + TREE_SWAY);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTreeLeaf;')
      .replace('#include <map_fragment>', `
        vec4 sampledDiffuseColor = vTreeLeaf > 0.5 ? texture2D( map, vMapUv ) : vec4( 1.0 );
        diffuseColor *= sampledDiffuseColor;`);
  };
  mat.customProgramCacheKey = () => 'kittreedepth';
  return mat;
}

const loading = new Map<string, Promise<KitTreeData>>();
const loaded = new Map<string, KitTreeData>();
let dressMat: (m: THREE.Material) => void = () => {};
/** The view's hooks (atmosphere, shadow cascades), given to every tree material made. */
export function setTreeDress(f: (m: THREE.Material) => void) { dressMat = f; }

const tl = new THREE.TextureLoader();
const webp = async (file: string, srgb = true) => {
  const t = await tl.loadAsync(`/assets/hex/trees/${file}`);
  t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** A tree file, fetched once (or a texture twin over its base tree's geometry). */
export function loadKitTree(name: string): Promise<KitTreeData> {
  let p = loading.get(name);
  if (!p) {
    const kind = TWIN_FILES[name], base = kind === 'textures' || kind === 'bare' ? name.replace(/_(autumn|gold|spring|bare)$/, '') : name;
    p = Promise.all([new GLTFLoader().loadAsync(`/assets/hex/trees/${base}.glb`), webp(`${base}_bark.webp`).catch(() => null)]).then(async ([gltf, barkTex]) => {
      const geo = new Map<string, THREE.BufferGeometry>(), seeds: Seed[] = [];
      let leaf: THREE.Texture | null = null;
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const e = (Object.keys(mesh.userData).length ? mesh.userData : mesh.parent?.userData ?? {}) as { seed: number; lod: number; H: number; R: number; C: number[]; OR: number; N: number };
        geo.set(`${e.seed}_${e.lod}`, mesh.geometry);
        const m = mesh.material as THREE.MeshStandardMaterial;
        if (e.lod === 1) leaf ??= m.map;
        if (e.lod === 3) seeds.push({ seed: e.seed, H: e.H, R: e.R, C: new THREE.Vector3(...e.C), OR: e.OR, N: e.N, oct: m.map!, octN: m.normalMap! });
      });
      seeds.sort((a, b) => a.seed - b.seed);
      if (kind === 'bare') {
        // Leafless: a clear leaf texture cuts every card away (and from the shadow), leaving the wood.
        leaf = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); leaf.needsUpdate = true;
      } else if (base !== name) {
        // A texture twin: the base tree's shapes in the season's colours (its leaves and its impostors' colour).
        leaf = await webp(`${name}_leaf.webp`);
        await Promise.all(seeds.map(async (s) => { s.oct = await webp(`${name}_${s.seed}_oct.webp`); }));
      }
      const H = Math.max(...seeds.map((s) => s.H));
      const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
      const L = (leaf ?? white) as THREE.Texture, Bk = barkTex ?? white;
      L.anisotropy = 4; L.needsUpdate = true;
      Bk.wrapS = Bk.wrapT = THREE.RepeatWrapping; Bk.anisotropy = 4; Bk.needsUpdate = true;
      const oct = new Map<number, THREE.Material>();
      for (const s of seeds) {
        const m = new THREE.MeshLambertMaterial();
        dressMat(m);
        octImpostor(m, { C: s.C, R: s.OR, N: s.N, albedo: s.oct, normal: s.octN });
        oct.set(s.seed, m);
      }
      const data: KitTreeData = { name, seeds, geo, leaf: L, bark: Bk, mat: leafMaterial(L, Bk, H, dressMat), depth: depthMaterial(L, H), oct,
        // (Unseen, but with the leaves' map and cut-out: three copies those into the shadow caster from the mesh's own.)
        unseen: new THREE.MeshBasicMaterial({ map: L, alphaTest: 0.5, side: THREE.DoubleSide, colorWrite: false, depthWrite: false }), bare: kind === 'bare' };
      loaded.set(name, data);
      return data;
    });
    loading.set(name, p);
  }
  return p;
}
/** The tree if it has arrived, else null. */
export const kitTreeReady = (name: string) => loaded.get(name) ?? null;

/**
 * The kit's trees for one hex: per tree and seed, LOD1 within `near` metres of the camera, the mid LOD to `mid`, the
 * impostor beyond, swapped as the camera moves; and the mid LOD's shadow for the LOD1 trees.
 */
export class KitTrees {
  readonly group = new THREE.Group();
  private sets: { m: THREE.InstancedMesh[]; mtx: Float32Array; col: Float32Array; pos: Float32Array; bare: boolean }[] = [];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private readonly near: number;
  private readonly mid: number;

  /** byModel: per `<tree>|<seed>`, the instances' matrices (16 floats each, in the tree's own metres) and colours. */
  constructor(byModel: Map<string, { mtx: number[]; col: number[] }>, near: number, mid: number) {
    this.near = near; this.mid = mid;
    for (const [key, d] of byModel) {
      const [name, seed] = key.split('|'), t = loaded.get(name);
      if (!t) continue;
      const n = d.mtx.length / 16, mtx = new Float32Array(d.mtx), col = new Float32Array(d.col), pos = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) pos.set([mtx[k * 16 + 12], mtx[k * 16 + 13], mtx[k * 16 + 14]], k * 3);
      const make = (lod: number, mat: THREE.Material, cast: boolean) => {
        const m = new THREE.InstancedMesh(t.geo.get(`${seed}_${lod}`)!, mat, n);
        if (cast) m.customDepthMaterial = t.depth;
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        m.count = 0;
        m.castShadow = cast; m.receiveShadow = mat !== t.unseen; m.frustumCulled = false;
        // ('plants': the view's material hooks skip it, they are on already; geometry and materials are shared.)
        m.name = 'plants';
        this.group.add(m);
        return m;
      };
      // LOD1 (no shadow of its own), the mid LOD, the impostor, and the mid LOD's shadow under the LOD1 trees.
      this.sets.push({ m: [make(1, t.mat, false), make(2, t.mat, true), make(3, t.oct.get(+seed)!, false), make(2, t.unseen, true)], mtx, col, pos, bare: t.bare });
    }
  }

  /** Swap detail as the camera moves (cam in the trees' own coordinates). Cheap unless it moved. */
  update(cam: THREE.Vector3) {
    if (cam.distanceToSquared(this.last) < (this.near * 0.1) ** 2) return;
    this.last.copy(cam);
    const n2 = this.near * this.near, m2 = this.mid * this.mid;
    for (const s of this.sets) {
      const A = s.m.map((m) => m.instanceMatrix.array as Float32Array), C = s.m.map((m) => m.instanceColor!.array as Float32Array);
      const c = [0, 0, 0, 0];
      const put = (b: number, k: number) => { A[b].set(s.mtx.subarray(k * 16, k * 16 + 16), c[b] * 16); C[b].set(s.col.subarray(k * 3, k * 3 + 3), c[b] * 3); c[b]++; };
      for (let k = 0; k < s.pos.length / 3; k++) {
        const dx = s.pos[k * 3] - cam.x, dy = s.pos[k * 3 + 1] - cam.y, dz = s.pos[k * 3 + 2] - cam.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < n2) { put(0, k); put(3, k); } else if (d2 < m2 || s.bare) put(1, k); else put(2, k);
      }
      s.m.forEach((m, b) => { m.count = c[b]; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; });
    }
  }

  dispose() { for (const s of this.sets) for (const m of s.m) m.dispose(); }
}

export type { KitTree };
