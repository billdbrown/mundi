/**
 * What brush grows where (2026-12-06): the bushes-and-brush kit's eight plants (public/assets/hex/brush.glb,
 * made in obsidian-katana flora/brush; its integration note is flora/brush/MUNDI.md) per biome, in place of
 * the planet's blob shrubs (flora.ts SCRUB and the roundShrub family) in the hex view. Pure data, no three.js:
 * hexbrush.ts turns it into density maps and draws the plants.
 */
import { B } from './biomes.ts';

/** The kit's plants, in the order of the two density maps' channels (A: rgba, B: rgba). */
export const PLANTS = ['evergreen', 'sage', 'heath', 'broom', 'thorn', 'deadbrush', 'bracken', 'berry'] as const;
export type Plant = (typeof PLANTS)[number];

export interface PlantRule {
  /** How much it resists the wind (the grass runs 0.75-1.6), and how much its leaf tips flutter. */
  stiff: number; flutter: number;
  /** Size range, times the kit's life-size plant. */
  size: [number, number];
  /** Stands and gaps: the patch noise's threshold (a slow noise, so it is never wallpaper). */
  patch: [number, number];
  /** Mean crown radius at size 1 (m): how much ground one covers, for thinning the grass under it. */
  r: number;
  /** How far toward the root the ground colour reaches (0..1 of its height), and how much light shines through. */
  root: number; trans: number;
  /** Twig cells (thorn, dead brush): no alpha thickening at distance, or they turn into solid blobs. */
  twig?: boolean;
  /** How much of the grass under its crown it shades out (heath and bracken are a carpet of their own). */
  shade: number;
  /** Grows under trees (the forest understorey); the rest keep to open ground. */
  under?: boolean;
  /** Leaf brightness under Mundi's grade (the kit's dark evergreens went near-black in Golden Earth's light). */
  lift?: number;
  /** A colour tint on the leaves (linear multipliers): grey sage read as boulders under Golden Earth's warm light. */
  tint?: [number, number, number];
  /** Alpha thickening at distance (x the atlas's measured mip factor; thin fronds need more). */
  thick?: number;
}

export const PLANT: Record<Plant, PlantRule> = {
  evergreen: { stiff: 3.2, flutter: 0.8, size: [0.7, 1.15], patch: [0.3, 0.55], r: 1.5, root: 0.18, trans: 0.8, shade: 0.9, lift: 2.4 },
  sage: { stiff: 2.4, flutter: 1.1, size: [0.7, 1.2], patch: [0.25, 0.5], r: 0.67, root: 0.18, trans: 0.8, shade: 0.8, tint: [0.82, 1.0, 0.78] },
  heath: { stiff: 2.6, flutter: 0.9, size: [1.3, 2.0], patch: [0.28, 0.48], r: 0.52, root: 0.25, trans: 0.8, shade: 0.9 },
  broom: { stiff: 1.9, flutter: 1.2, size: [0.75, 1.15], patch: [0.4, 0.6], r: 0.66, root: 0.18, trans: 0.8, shade: 0.8 },
  thorn: { stiff: 3.5, flutter: 0.7, size: [1.05, 1.5], patch: [0.2, 0.55], r: 1.8, root: 0.18, trans: 0.5, twig: true, shade: 0.2 },
  deadbrush: { stiff: 3.0, flutter: 0.5, size: [0.7, 1.2], patch: [0.2, 0.6], r: 0.78, root: 0.18, trans: 0.4, twig: true, shade: 0.2 },
  bracken: { stiff: 1.6, flutter: 1.3, size: [1.5, 2.2], patch: [0.33, 0.55], r: 1.05, root: 0.12, trans: 0.8, shade: 0.7, under: true, lift: 1.25, thick: 3 },
  berry: { stiff: 2.8, flutter: 0.9, size: [0.7, 1.1], patch: [0.3, 0.6], r: 1.26, root: 0.18, trans: 0.8, shade: 0.9, under: true, lift: 1.8 },
};

/**
 * Shrubs per 100 m2 at full weight, per biome (MUNDI.md's table; the MIX entries they replace are noted
 * there). Biomes not listed have none of the kit (marsh, swamp and the like keep their willows and reeds).
 */
export const BIOME_BRUSH: Partial<Record<number, Partial<Record<Plant, number>>>> = {
  [B.CHAPARRAL]: { evergreen: 16 },
  [B.HEATH]: { heath: 70, broom: 0.9, berry: 0.15 },
  [B.BOG]: { heath: 15, berry: 0.3 },
  [B.STEPPE]: { sage: 10, broom: 0.25, deadbrush: 0.5 },
  [B.COLD_DESERT]: { sage: 4, deadbrush: 1 },
  [B.DESERT_SCRUB]: { deadbrush: 2.6, sage: 2.5, thorn: 1 },
  [B.SAVANNA]: { thorn: 2.2, deadbrush: 0.6 },
  [B.PALM_SAVANNA]: { thorn: 2.2, deadbrush: 0.6 },
  [B.CANYONS]: { thorn: 0.4, deadbrush: 0.8 },
  [B.BADLANDS]: { thorn: 0.4, deadbrush: 0.8 },
  [B.DRY_FOREST]: { thorn: 1, evergreen: 1 },
  [B.KARST]: { evergreen: 3, berry: 0.5 },
  [B.FOREST]: { bracken: 18, berry: 1.6 },
  [B.MIXED_FOREST]: { bracken: 18, berry: 1.6 },
  [B.TAIGA]: { bracken: 18, berry: 1.6 },
  [B.LARCH]: { bracken: 18, berry: 1.6 },
  [B.TEMPERATE_RAIN]: { bracken: 12, berry: 1 },
  [B.MONTANE_FOREST]: { bracken: 10, berry: 1 },
  [B.MONSOON]: { berry: 1.5, bracken: 6 },
  [B.GRASSLAND]: { broom: 0.3, berry: 0.2 },
  [B.PRAIRIE]: { broom: 0.3, berry: 0.2 },
  [B.TUNDRA]: { heath: 20, berry: 0.2 },
  [B.ALPINE_MEADOW]: { heath: 20, berry: 0.2 },
};

/** The most of each plant anywhere (per 100 m2): a density map's 1. */
export const PLANT_MAX = Object.fromEntries(PLANTS.map((p) => [p, Math.max(...Object.values(BIOME_BRUSH).map((b) => b?.[p] ?? 0))])) as Record<Plant, number>;

/**
 * The twins (a second row of the atlas): evergreen in bloom, heath out of flower, broom out of flower
 * (green), bracken turned copper. The share of each plant in its twin, by season, in drifts (a slow noise
 * over the map), not bush by bush. The hex view has no season of its own yet: it uses `summer`, a
 * flowering midsummer where every twin shows a little. With the planet's season (sky.ts uSeason) passed
 * in, pick the row by the hemisphere's phase.
 */
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const TWIN_SHARE: Record<Season, Partial<Record<Plant, number>>> = {
  spring: { evergreen: 0.35, heath: 1, broom: 0.15, bracken: 0 },
  summer: { evergreen: 0.25, heath: 0.22, broom: 0.35, bracken: 0.1 },
  autumn: { evergreen: 0, heath: 1, broom: 1, bracken: 1 },
  winter: { evergreen: 0, heath: 1, broom: 1, bracken: 1 },
};
