/**
 * Octahedral impostors for the kit's trees (2026-12-07): a camera-facing card that shows the tree as baked from the
 * nearest of 49 directions over the upper hemisphere (obsidian-katana flora/trees/bake.html), blending the three
 * nearest frames so turning round a tree never pops, and lit by the baked normals so it takes the sun and the grade as
 * the near model does. Used by the hex view (hextrees.ts) and the planet (lodflora.ts).
 *
 * The frame layout and each frame's axes must match the bake: frame (i, j) of an N x N atlas looks from the direction
 * the warped hemi-octahedral map gives for (i, j) / (N - 1) (elevation 5 deg at the edge to 90 at the centre, as t^1.3),
 * through an orthographic camera 2 R across, centred on C, its up the model's +y (or -z looking straight down).
 */
import * as THREE from 'three';

export interface OctParams {
  C: THREE.Vector3; R: number; N: number; albedo: THREE.Texture; normal: THREE.Texture;
  /** How far the baked normals lean toward the model's up (0 none): the planet's low sun lit their sides too hard. */
  up?: number;
}

const OCT_COMMON = /* glsl */`
  uniform vec3 uOctC; uniform float uOctR, uOctN;
  varying vec2 vOctUv0, vOctUv1, vOctUv2; varying vec3 vOctW, vOctX, vOctY, vOctZ;
  const float OCT_EL0 = 0.0872665, OCT_EL1 = 1.4835299;   // 5 deg, and 90 - 5 deg
  vec3 octDecode(vec2 uv) {
    vec2 s = uv * 2.0 - 1.0;
    vec2 q = vec2(s.x + s.y, s.x - s.y) * 0.5;
    float t = max(0.0, 1.0 - abs(q.x) - abs(q.y));
    float az = abs(q.x) + abs(q.y) < 1e-6 ? 0.0 : atan(q.y, q.x);
    float el = OCT_EL0 + OCT_EL1 * pow(t, 1.3);
    return vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  }
  vec2 octEncode(vec3 d) {
    float el = asin(clamp(d.y, -1.0, 1.0));
    float t = pow(clamp((el - OCT_EL0) / OCT_EL1, 0.0, 1.0), 1.0 / 1.3);
    float az = atan(d.z, d.x);
    vec2 dir = vec2(cos(az), sin(az));
    vec2 q = dir * (1.0 - t) / (abs(dir.x) + abs(dir.y));
    return vec2(q.x + q.y, q.x - q.y) * 0.5 + 0.5;
  }
  void octAxes(vec3 d, out vec3 rx, out vec3 ry) {
    vec3 up = abs(d.y) > 0.999 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
    rx = normalize(cross(up, d)); ry = cross(d, rx);
  }
  // A frame's atlas uv for model point p: its cell (i, j), and p projected onto the frame's own axes.
  vec2 octFrameUv(vec2 ij, vec3 p) {
    vec3 rx, ry; octAxes(octDecode(ij / (uOctN - 1.0)), rx, ry);
    vec2 l = vec2(dot(p - uOctC, rx), dot(p - uOctC, ry)) / (2.0 * uOctR) + 0.5;
    return vec2((ij.x + clamp(l.x, 0.0, 1.0)) / uOctN, (uOctN - ij.y - clamp(l.y, 0.0, 1.0)) / uOctN);
  }`;

const OCT_VERTEX = /* glsl */`
  vec3 octPos, objectNormal;
  {
    #ifdef USE_INSTANCING
      mat4 toWorld = modelMatrix * instanceMatrix;
    #else
      mat4 toWorld = modelMatrix;
    #endif
    vec3 camO = (inverse(toWorld) * vec4(cameraPosition, 1.0)).xyz;
    vec3 d = normalize(camO - uOctC);
    vec3 rx, ry; octAxes(d, rx, ry);
    octPos = uOctC + (rx * position.x + ry * position.y) * uOctR;
    objectNormal = d;
    // The three frames round the view direction, and their weights (a triangle of the grid).
    vec2 g = clamp(octEncode(d), 0.0, 1.0) * (uOctN - 1.0);
    vec2 b = min(floor(g), vec2(uOctN - 2.0)), f = g - b;
    vec2 a0, a1, a2;
    if (f.x + f.y < 1.0) { a0 = b; a1 = b + vec2(1.0, 0.0); a2 = b + vec2(0.0, 1.0); vOctW = vec3(1.0 - f.x - f.y, f.x, f.y); }
    else { a0 = b + vec2(1.0); a1 = b + vec2(1.0, 0.0); a2 = b + vec2(0.0, 1.0); vOctW = vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x); }
    vOctUv0 = octFrameUv(a0, octPos); vOctUv1 = octFrameUv(a1, octPos); vOctUv2 = octFrameUv(a2, octPos);
    // Model to view space, for the baked normals.
    mat3 toView = mat3(viewMatrix) * mat3(toWorld);
    vOctX = normalize(toView[0]); vOctY = normalize(toView[1]); vOctZ = normalize(toView[2]);
  }`;

/**
 * Turn a lit material (Lambert or Standard, instanced) into an octahedral impostor: its map is the albedo atlas;
 * chain this after any other hooks (it keeps theirs).
 */
export function octImpostor(mat: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial, p: OctParams) {
  mat.map = p.albedo;
  mat.alphaTest = 0.5;
  mat.side = THREE.DoubleSide;
  const u = { uOctC: { value: p.C }, uOctR: { value: p.R }, uOctN: { value: p.N }, tOctN: { value: p.normal }, uOctUp: { value: p.up ?? 0 } };
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey?.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + OCT_COMMON)
      .replace('#include <beginnormal_vertex>', OCT_VERTEX)
      .replace('#include <begin_vertex>', 'vec3 transformed = octPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tOctN; uniform float uOctUp;\nvarying vec2 vOctUv0, vOctUv1, vOctUv2; varying vec3 vOctW, vOctX, vOctY, vOctZ;')
      .replace('#include <map_fragment>', `
        vec4 sampledDiffuseColor = texture2D(map, vOctUv0) * vOctW.x + texture2D(map, vOctUv1) * vOctW.y + texture2D(map, vOctUv2) * vOctW.z;
        diffuseColor *= sampledDiffuseColor;`)
      .replace('#include <normal_fragment_begin>', `
        vec3 octN = (texture2D(tOctN, vOctUv0).rgb * vOctW.x + texture2D(tOctN, vOctUv1).rgb * vOctW.y + texture2D(tOctN, vOctUv2).rgb * vOctW.z) * 2.0 - 1.0;
        octN = mix(octN, vec3(0.0, 1.0, 0.0), uOctUp);
        float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
        vec3 normal = normalize(vOctX * octN.x + vOctY * octN.y + vOctZ * octN.z);
        vec3 nonPerturbedNormal = normal;`);
  };
  mat.customProgramCacheKey = () => (key ? key() : '') + '|oct';
  mat.needsUpdate = true;
}
