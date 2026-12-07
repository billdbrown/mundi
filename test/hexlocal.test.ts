import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, DEFAULT_PARAMS } from '../src/world.ts';
import { buildLocalMap, riverCrossings, GRASS_STRIDE, LAYERS, L_DEPTH, type LocalOptions } from '../src/hexlocal.ts';
import { findSpot } from '../src/debug.ts';

const world = generateWorld({ ...DEFAULT_PARAMS, seed: 7, detail: 30 });
const riverCell = findSpot(world, 'river');

test('a hex map is the same every time', () => {
  const a = buildLocalMap(world, riverCell, { res: 65 });
  const b = buildLocalMap(world, riverCell, { res: 65 });
  assert.deepEqual(a.heights, b.heights);
  assert.deepEqual(a.trees, b.trees);
  assert.ok(a.heights.every(Number.isFinite));
});

test('grass: none under water, reeds along the river, the same every time', () => {
  const a = buildLocalMap(world, riverCell, { res: 129 }), b = buildLocalMap(world, riverCell, { res: 129 });
  assert.deepEqual(a.grass, b.grass);
  const N = a.res * a.res;
  assert.equal(a.grass.length, N * GRASS_STRIDE);
  let wet = 0, reeds = 0, any = 0;
  for (let v = 0; v < N; v++) {
    const k = a.grass.subarray(v * GRASS_STRIDE, v * GRASS_STRIDE + 4);
    if (a.layers[v * LAYERS + L_DEPTH] > 0) { wet++; assert.equal(k[0] + k[1] + k[2] + k[3], 0, 'no grass under water'); }
    if (k[3] > 128) reeds++;
    if (k[0] + k[1] + k[2] + k[3] > 0) any++;
  }
  assert.ok(reeds > 0 && any > N * 0.2, `wet ${wet}, reeds ${reeds}, grassy ${any} of ${N}`);
  // (The blurred backdrop carries none.)
  assert.equal(buildLocalMap(world, riverCell, { res: 65, extent: 5, plants: false }).grass.length, 0);
});

test('rivers cross each hex edge on the edge the planet says, 30-70% along it as the planet draws them', () => {
  const settings: [string, Partial<LocalOptions>][] = [['default', {}], ['plain shrink 20x', { mag: 20, vScale: 20, vSoft: 0, riverMode: 'scaled', crags: false }]];
  for (const [name, o] of settings) {
    const v = { id: name };
    const m = buildLocalMap(world, riverCell, { res: 65, ...o });
    assert.ok(m.rivers.length > 0, 'the river cell has river pieces');
    // Every crossing sits on the boundary between two cells: on this hex's outline when the
    // piece leaves or enters it, which is the case we can check from the hex's own corners.
    const H = m.hex, n = H.length / 2;
    const onEdge = ([x, y]: [number, number]) => {
      for (let k = 0; k < n; k++) {
        const ax = H[k * 2], ay = H[k * 2 + 1], bx = H[((k + 1) % n) * 2], by = H[((k + 1) % n) * 2 + 1];
        const ex2 = bx - ax, ey2 = by - ay, t = ((x - ax) * ex2 + (y - ay) * ey2) / (ex2 * ex2 + ey2 * ey2);
        if (t >= 0.29 && t <= 0.71 && Math.hypot(x - ax - ex2 * t, y - ay - ey2 * t) < 1e-3 * m.size) return true;
      }
      return false;
    };
    const touching = m.rivers.filter((_, i) => {
      const p = m.rivers[i].pts, last = p.length / 4 - 1;
      const atCentre = (x: number, y: number) => Math.hypot(x, y) < 1e-6 * m.size;
      return atCentre(p[0], p[1]) || atCentre(p[last * 4], p[last * 4 + 1]);
    });
    assert.ok(touching.length > 0);
    for (const r of touching) assert.ok(onEdge(riverCrossings({ ...m, rivers: [r] })[0]), `${v.id}: crossing on an edge`);
  }
});

test('river water never runs uphill', () => {
  const m = buildLocalMap(world, riverCell, { res: 65 });
  for (const r of m.rivers) {
    for (let s = 1; s < r.pts.length / 4; s++) assert.ok(r.pts[s * 4 + 2] <= r.pts[(s - 1) * 4 + 2] + 1e-4);
  }
});

test('the hex is drawn mag times smaller than it is', () => {
  const a = buildLocalMap(world, riverCell, { res: 33, mag: 10 });
  const b = buildLocalMap(world, riverCell, { res: 33, mag: 20 });
  assert.ok(Math.abs(a.localWidth / b.localWidth - 2) < 1e-6);
  assert.ok(Math.abs(a.trueWidthKm - b.trueWidthKm) < 1e-6);
});

test('the wide backdrop map has the same ground as the hex where they overlap', () => {
  for (const spot of ['river', 'mountain', 'coast'] as const) {
    const c = findSpot(world, spot);
    // Same grid spacing: 3x the ground on 3x the samples (less one), so grid points coincide.
    const a = buildLocalMap(world, c, { res: 65 });
    const b = buildLocalMap(world, c, { res: 193, extent: 3, plants: false });
    // Rivers are carved per map from paths clipped to it, so their channels may differ a little
    // (the view takes the hex's own heights near the seam); the ground itself must match.
    // So the worst difference is taken away from them (150 m clear of either map's rivers).
    const nearRiver = (x: number, y: number) => [a, b].some((m) => m.rivers.some((r) => {
      for (let k = 0; k < r.pts.length; k += 4) if (Math.hypot(r.pts[k] - x, r.pts[k + 1] - y) < 150) return true;
      return false;
    }));
    const step = a.size / 64;
    let worst = 0, off = 0;
    for (let j = 0; j < 65; j++) for (let i = 0; i < 65; i++) {
      const d = Math.abs(a.heights[j * 65 + i] - b.heights[(j + 64) * 193 + i + 64]);
      if (d > 0.05) off++;
      if (!nearRiver(-a.size / 2 + i * step, -a.size / 2 + j * step)) worst = Math.max(worst, d);
    }
    assert.ok(off / (65 * 65) < 0.1, `${spot}: ${off} of ${65 * 65} points differ`);
    assert.ok(worst < 3, `${spot}: heights differ by up to ${worst.toFixed(2)} m`);
  }
});
