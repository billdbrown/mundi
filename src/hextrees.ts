/**
 * The kit's trees in the hex view (2026-12-07): obsidian-katana's trees (public/assets/hex/trees/<tree>.glb, packed by
 * obsidian-katana flora/trees/pack.mjs) in place of the plant pack's and the planet's own, for the kinds treekit.ts
 * maps. Each tree file is fetched the first time a hex needs it.
 *
 * A tree file holds, per picked seed, LOD1 (crown cards and limbs, ~800-1,200 triangles; bark is vertex colour,
 * vertex alpha 0 on wood and 1 on leaves) and LOD2 (a crossed impostor). The hex places them as instances, LOD1
 * near the camera and the impostor beyond, swapped as the camera moves (as PackPlants does). They sway in the
 * shared wind (hexwind.ts: the grass's and shrubs' gusts), stiffer than either: trunks hold still, the crown moves,
 * and their shadows move with them.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SWAY_GLSL, gustUniforms, wind } from './hexwind.ts';
import { TWIN_FILES, type KitTree } from './treekit.ts';

export interface KitTreeData {
  name: string;
  seeds: { seed: number; H: number; R: number }[];
  geo: Map<string, THREE.BufferGeometry>;
  /** LOD1 and impostor materials, and their shadow (depth) materials. */
  mat: THREE.Material[]; depth: THREE.Material[];
  /** The leaf and impostor textures (the planet view makes its own materials from them). */
  leaf: THREE.Texture; imp: THREE.Texture;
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
    // (leaf: 1 on crown cards and impostors, 0 on wood: the trunk bends, only the leaves flutter.)
    transformed += windSway(base.xz, y01, vTreeLeaf, ${TREE_STIFF.toFixed(1)}) * uTreeH;
  }
  #endif`;

/** The tree look: leaves from the atlas tinted by the instance colour, wood from the vertex colour alone. */
function leafMaterial(map: THREE.Texture, H: number, dress: (m: THREE.Material) => void) {
  const mat = new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, wind, gustUniforms, { uTreeH: { value: H } });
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
      .replace('#include <common>', '#include <common>\nvarying float vTreeLeaf;')
      // (The kit's normals are rounded crown normals, not the cards' faces: both sides lit alike.)
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      // Wood has no texture: its colour is the vertex colour (the uv points at nothing in particular).
      .replace('#include <map_fragment>', `
        vec4 sampledDiffuseColor = vTreeLeaf > 0.5 ? texture2D( map, vMapUv ) : vec4( 1.0 );
        diffuseColor *= sampledDiffuseColor;`);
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

/** A tree file, fetched once (or a texture twin over its base tree's geometry). */
export function loadKitTree(name: string): Promise<KitTreeData> {
  let p = loading.get(name);
  if (!p) {
    const base = TWIN_FILES[name] === 'textures' ? name.replace(/_(autumn|gold)$/, '') : name;
    p = new GLTFLoader().loadAsync(`/assets/hex/trees/${base}.glb`).then(async (gltf) => {
      const geo = new Map<string, THREE.BufferGeometry>(), seeds: KitTreeData['seeds'] = [];
      let leaf: THREE.Texture | null = null, imp: THREE.Texture | null = null;
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const e = (Object.keys(mesh.userData).length ? mesh.userData : mesh.parent?.userData ?? {}) as { seed: number; lod: number; H: number; R: number };
        geo.set(`${e.seed}_${e.lod}`, mesh.geometry);
        if (e.lod === 1) seeds.push({ seed: e.seed, H: e.H, R: e.R });
        const m = (mesh.material as THREE.MeshStandardMaterial).map;
        if (e.lod === 1) leaf ??= m; else imp ??= m;
      });
      if (base !== name) {
        // A texture twin: the base tree's shapes in the season's colours.
        const tl = new THREE.TextureLoader();
        const [l, i] = await Promise.all([tl.loadAsync(`/assets/hex/trees/${name}_leaf.webp`), tl.loadAsync(`/assets/hex/trees/${name}_impostor.webp`)]);
        for (const t of [l, i]) { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; }
        leaf = l; imp = i;
      }
      const H = Math.max(...seeds.map((s) => s.H));
      const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
      const L = (leaf ?? white) as THREE.Texture, I = (imp ?? white) as THREE.Texture;
      for (const t of [L, I]) { t.anisotropy = 4; t.needsUpdate = true; }
      const data: KitTreeData = { name, seeds, geo, leaf: L, imp: I, mat: [leafMaterial(L, H, dressMat), leafMaterial(I, H, dressMat)], depth: [depthMaterial(L, H), depthMaterial(I, H)] };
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
 * The kit's trees for one hex: per tree and seed a pair of instanced meshes, LOD1 within `near` metres of the camera
 * and the impostor beyond, swapped as the camera moves.
 */
export class KitTrees {
  readonly group = new THREE.Group();
  private sets: { lod1: THREE.InstancedMesh; lod2: THREE.InstancedMesh; mtx: Float32Array; col: Float32Array; pos: Float32Array }[] = [];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private readonly near: number;

  /** byModel: per `<tree>|<seed>`, the instances' matrices (16 floats each, in the tree's own metres) and colours. */
  constructor(byModel: Map<string, { mtx: number[]; col: number[] }>, near: number) {
    this.near = near;
    for (const [key, d] of byModel) {
      const [name, seed] = key.split('|'), t = loaded.get(name);
      if (!t) continue;
      const n = d.mtx.length / 16, mtx = new Float32Array(d.mtx), col = new Float32Array(d.col), pos = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) pos.set([mtx[k * 16 + 12], mtx[k * 16 + 13], mtx[k * 16 + 14]], k * 3);
      const make = (lod: 1 | 2) => {
        const m = new THREE.InstancedMesh(t.geo.get(`${seed}_${lod}`)!, t.mat[lod - 1], n);
        m.customDepthMaterial = t.depth[lod - 1];
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        m.count = 0;
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
        // ('plants': the view's material hooks skip it, they are on already; geometry and materials are shared.)
        m.name = 'plants';
        this.group.add(m);
        return m;
      };
      this.sets.push({ lod1: make(1), lod2: make(2), mtx, col, pos });
    }
  }

  /** Swap detail near the camera (cam in the trees' own coordinates). Cheap unless it moved. */
  update(cam: THREE.Vector3) {
    if (cam.distanceToSquared(this.last) < (this.near * 0.1) ** 2) return;
    this.last.copy(cam);
    const r2 = this.near * this.near;
    for (const s of this.sets) {
      const A = s.lod1.instanceMatrix.array as Float32Array, Bm = s.lod2.instanceMatrix.array as Float32Array;
      const AC = s.lod1.instanceColor!.array as Float32Array, BC = s.lod2.instanceColor!.array as Float32Array;
      let a = 0, b = 0;
      for (let k = 0; k < s.pos.length / 3; k++) {
        const dx = s.pos[k * 3] - cam.x, dy = s.pos[k * 3 + 1] - cam.y, dz = s.pos[k * 3 + 2] - cam.z;
        if (dx * dx + dy * dy + dz * dz < r2) { A.set(s.mtx.subarray(k * 16, k * 16 + 16), a * 16); AC.set(s.col.subarray(k * 3, k * 3 + 3), a * 3); a++; }
        else { Bm.set(s.mtx.subarray(k * 16, k * 16 + 16), b * 16); BC.set(s.col.subarray(k * 3, k * 3 + 3), b * 3); b++; }
      }
      s.lod1.count = a; s.lod2.count = b;
      for (const m of [s.lod1, s.lod2]) { m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; }
    }
  }

  dispose() { for (const s of this.sets) { s.lod1.dispose(); s.lod2.dispose(); } }
}

export type { KitTree };
