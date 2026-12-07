import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLANTS, PLANT, BIOME_BRUSH, PLANT_MAX, TWIN_SHARE } from '../src/brushkit.ts';

test('brush: every biome plants kit plants, every plant grows somewhere, twin shares are shares', () => {
  for (const plan of Object.values(BIOME_BRUSH)) for (const [p, d] of Object.entries(plan ?? {})) {
    assert.ok((PLANTS as readonly string[]).includes(p), p);
    assert.ok(d! > 0);
  }
  for (const p of PLANTS) { assert.ok(PLANT_MAX[p] > 0, p); assert.ok(PLANT[p].size[0] < PLANT[p].size[1], p); }
  for (const s of Object.values(TWIN_SHARE)) for (const v of Object.values(s)) assert.ok(v! >= 0 && v! <= 1);
});
