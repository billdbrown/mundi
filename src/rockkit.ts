/**
 * Rocks (2026-12-12): obsidian-katana's rock kit (public/assets/hex/rocks.glb; its integration note is stone/rocks/
 * MUNDI.md) in the hex view. Pure data and packing, no three.js: hexlocal.ts (the worker) writes each rock's stone and
 * weathering into the plant's colour slot, and hexrocks.ts (the view) picks the kit's kind and draws it.
 */
import { B } from './biomes.ts';

export const ROCK_KINDS = ['boulder', 'slab', 'outcrop', 'scree'] as const;
export type RockKind = (typeof ROCK_KINDS)[number];

/** Stone types: 0 granite, 1 basalt, 2 sandstone. Their lit means (sRGB), for the biome tint. */
export const STONE_MEAN = [0x9a958b, 0x5c5853, 0xb6896a];

export interface BiomeRock {
  /** Weights for granite, basalt, sandstone. */
  stone: [number, number, number];
  /** Moss (x the ground's wetness), dry (desert varnish and sand; -1: by the climate), lichen. */
  moss: number; dry: number; lichen: number;
  /** Kit kinds' weights (boulder, slab, outcrop, scree), and the size factor. */
  kinds: [number, number, number, number]; size?: number;
  /** Field stones: the chance per 7 m cell of one more rock (with its gathering) where the pack's were too thin. */
  extra?: number;
}

/** Per biome (MUNDI.md's tables). Biomes not listed take DEFAULT_ROCK. */
export const BIOME_ROCK: Partial<Record<number, BiomeRock>> = {
  [B.MOUNTAIN]: { stone: [0.75, 0.25, 0], moss: 0.05, dry: 0, lichen: 0.35, kinds: [1.6, 1.0, 0.3, 0.3], extra: 0.015 },
  [B.PEAK]: { stone: [0.75, 0.25, 0], moss: 0.05, dry: 0, lichen: 0.35, kinds: [1.2, 1.0, 0.04, 0.6] },
  [B.TUNDRA]: { stone: [0.85, 0.15, 0], moss: 0.15, dry: 0, lichen: 0.7, kinds: [2.4, 0.7, 0.12, 0.5], extra: 0.01 },
  [B.ALPINE_MEADOW]: { stone: [0.85, 0.15, 0], moss: 0.15, dry: 0, lichen: 0.85, kinds: [2.4, 0.7, 0.12, 0.5] },
  [B.POLAR_DESERT]: { stone: [0.85, 0.15, 0], moss: 0.05, dry: 0, lichen: 0.85, kinds: [2.4, 0.7, 0.12, 0.5] },
  [B.COLD_DESERT]: { stone: [0.6, 0.4, 0], moss: 0, dry: 0.4, lichen: 0.3, kinds: [3.0, 1.2, 0.12, 0.8], size: 1.3 },
  [B.FOREST]: { stone: [0.6, 0.4, 0], moss: 0.75, dry: 0, lichen: 0.1, kinds: [2.4, 0.5, 0.1, 0.1], size: 1.2 },
  [B.TAIGA]: { stone: [0.6, 0.4, 0], moss: 0.75, dry: 0, lichen: 0.1, kinds: [2.4, 0.5, 0.1, 0.1], size: 1.2 },
  [B.MIXED_FOREST]: { stone: [0.6, 0.4, 0], moss: 0.75, dry: 0, lichen: 0.1, kinds: [2.4, 0.5, 0.1, 0.1], size: 1.2 },
  [B.MONTANE_FOREST]: { stone: [0.6, 0.4, 0], moss: 0.75, dry: 0, lichen: 0.15, kinds: [2.4, 0.5, 0.1, 0.1], size: 1.2, extra: 0.015 },
  [B.TEMPERATE_RAIN]: { stone: [0.6, 0.4, 0], moss: 0.9, dry: 0, lichen: 0.05, kinds: [2.4, 0.5, 0.1, 0.1], size: 1.2, extra: 0.06 },
  [B.SAVANNA]: { stone: [0.7, 0, 0.3], moss: 0, dry: 0.45, lichen: 0.1, kinds: [0.6, 0.15, 0.4, 0.02], size: 1.4, extra: 0.04 },
  [B.PALM_SAVANNA]: { stone: [0.7, 0, 0.3], moss: 0, dry: 0.45, lichen: 0.1, kinds: [0.5, 0.2, 0.25, 0.08] },
  [B.DESERT]: { stone: [0, 0.15, 0.85], moss: 0, dry: 1, lichen: 0, kinds: [2.0, 2.4, 1.0, 0.3], extra: 0.1 },
  [B.DESERT_SCRUB]: { stone: [0, 0.15, 0.85], moss: 0, dry: 1, lichen: 0, kinds: [2.0, 2.4, 1.0, 0.3], extra: 0.07 },
  [B.CANYONS]: { stone: [0, 0, 1], moss: 0, dry: 1, lichen: 0, kinds: [1.6, 2.4, 1.2, 0.3] },
  [B.BADLANDS]: { stone: [0, 0, 1], moss: 0, dry: 1, lichen: 0, kinds: [1.6, 2.4, 1.2, 0.3] },
  [B.KARST]: { stone: [1, 0, 0], moss: 0.4, dry: 0, lichen: 0.2, kinds: [0.6, 0.3, 0.05, 0.2] },
  [B.STEPPE]: { stone: [0.7, 0.2, 0.1], moss: 0, dry: -1, lichen: 0.25, kinds: [0.6, 0.3, 0.05, 0.2] },
  [B.HEATH]: { stone: [0.8, 0.2, 0], moss: 0.3, dry: 0, lichen: 0.4, kinds: [0.6, 0.3, 0.05, 0.2] },
};
export const DEFAULT_ROCK: BiomeRock = { stone: [0.7, 0.25, 0.05], moss: 0.4, dry: -1, lichen: 0.2, kinds: [1.5, 0.6, 0.05, 0.3] };

/** Kit kinds by ground: talus at a cliff's foot, loose scree, and ledges set into a cliff face. */
export const TALUS_KINDS: [number, number, number, number] = [12, 10, 0, 7];
export const SCREE_KINDS: [number, number, number, number] = [1.5, 1, 0, 3.5];
export const LEDGE_KINDS: [number, number, number, number] = [0, 0.88, 0.12, 0];

const sm = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * A rock's stone and weathering, packed into the plant colour slot (24 bits): bit 23 set, the stone type in bits
 * 20-21, then moss, snow, dry and lichen, five bits each. r: 0..1, the rock's own random (which stone of the mix).
 */
export function rockColour(biome: number, snow: number, wet: number, moist: number, temp: number, r: number): number {
  const b = BIOME_ROCK[biome] ?? DEFAULT_ROCK, w = b.stone, tot = w[0] + w[1] + w[2];
  const stone = r * tot < w[0] ? 0 : r * tot < w[0] + w[1] ? 1 : 2;
  const climateDry = sm(0.34, 0.1, moist) * sm(0.12, 0.28, temp);
  const q = (x: number) => Math.round(31 * Math.max(0, Math.min(1, x)));
  // (Wet: the ground's lushness or woods, or a wet climate; a rainforest's open slopes grow moss too.)
  const moss = b.moss * Math.min(1, Math.max(wet, sm(0.3, 0.6, moist)) * 0.9 + 0.15), sn = sm(0.35, 0.6, snow);
  const dry = b.dry < 0 ? 0.6 * climateDry : b.dry * (0.6 + 0.4 * climateDry);
  return (1 << 23) | (stone << 20) | (q(moss) << 15) | (q(sn) << 10) | (q(dry) << 5) | q(b.lichen * (1 - 0.6 * sn));
}
/** Unpack: stone type and the weathering (moss, snow, dry, lichen), or null for an old-style colour. */
export function rockUnpack(c: number): { stone: number; wx: [number, number, number, number] } | null {
  if (!(c & (1 << 23))) return null;
  return { stone: (c >> 20) & 3, wx: [((c >> 15) & 31) / 31, ((c >> 10) & 31) / 31, ((c >> 5) & 31) / 31, (c & 31) / 31] };
}
