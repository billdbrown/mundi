/**
 * What grass grows where (2026-12-06): the grass kit's four kinds (meadow, prairie, tussock, reeds;
 * public/assets/hex/grass.glb, from obsidian-katana flora/grass) per biome, with the colour each
 * biome's grass is drawn in. Pure data, no three.js: the hex generator (hexlocal.ts, in the worker)
 * writes the kind weights per sample from it, and the grass (hexgrass.ts) reads the colours.
 *
 * Kinds and colours follow the kit's integration note (flora/grass/MUNDI.md), mapped to flora.ts MIX:
 * a biome's colour is its TUFT colour there unless noted. The shader keeps the biome's hue at the painted
 * ground's brightness, then turns it into a tint on the kit's own colour (colour / the kind's mean, per
 * channel, clamped), so the atlas keeps its detail and the grass sits in the style's grade.
 */
import { B } from './biomes.ts';

/** The kit's kinds, in the order of the kind map's channels (r, g, b, a). */
export const KINDS = ['meadow', 'prairie', 'tussock', 'reeds'] as const;
export type GrassKind = (typeof KINDS)[number];

export interface BiomeGrass {
  /** Weights for meadow, prairie, tussock, reeds (0..1 each). */
  kinds: [number, number, number, number];
  /** The grass's colour (sRGB hex): the tint's target. */
  colour: number;
  /** The least a density drift can thin it to (0..1): a meadow stays a sward, desert grass is patchy. */
  floor?: number;
  /** Height, times the clump's own (tundra grass is short). */
  height?: number;
  /** Flowering drifts, times the ground's own rule (0 none). */
  flowers?: number;
  /** How far a dry drift goes to straw (1 the full way; heath and alpine grass don't bleach so). */
  dry?: number;
}

/** Per biome. Biomes not listed have no grass (water, ice, sand, rock, bare desert). */
export const BIOME_GRASS: Partial<Record<number, BiomeGrass>> = {
  [B.GRASSLAND]: { kinds: [1, 0, 0, 0], colour: 0x52663a, floor: 0.7, flowers: 1 },
  [B.PRAIRIE]: { kinds: [0.25, 0.75, 0, 0], colour: 0x7d8a40, floor: 0.85, flowers: 0.6, dry: 0.7 },
  [B.SAVANNA]: { kinds: [0, 1, 0, 0], colour: 0x847c3e, floor: 0.6 },
  [B.PALM_SAVANNA]: { kinds: [0, 1, 0, 0], colour: 0x857e40, floor: 0.6 },
  [B.DRY_FOREST]: { kinds: [0.4, 0.6, 0, 0], colour: 0x7a7640, floor: 0.3 },
  // (Dusty grey-green-gold, not yellow: under Golden Earth's dry paint the plain MIX colour went straw.)
  [B.STEPPE]: { kinds: [0, 0.3, 0.7, 0], colour: 0x7a7c56, floor: 0.55, dry: 0.45 },
  [B.TUNDRA]: { kinds: [0.2, 0, 0.8, 0], colour: 0x5e5f44, floor: 0.6, height: 0.6, dry: 0.4 },
  [B.ALPINE_MEADOW]: { kinds: [0.8, 0, 0.2, 0], colour: 0x5a7438, floor: 0.7, height: 0.8, flowers: 1, dry: 0.3 },
  // (Brown-purple-green: heather among the grass. Little tussock: the heather is the cover, hexbrush.ts.)
  [B.HEATH]: { kinds: [0, 0, 0.15, 0], colour: 0x625650, floor: 0.6, height: 0.8, dry: 0.15 },
  [B.COLD_DESERT]: { kinds: [0, 0, 0.6, 0], colour: 0x8a8862, floor: 0.2, height: 0.7 },
  [B.DESERT_SCRUB]: { kinds: [0, 0, 0.5, 0], colour: 0x9a9258, floor: 0.15, height: 0.8 },
  [B.MARSH]: { kinds: [0.35, 0, 0, 0.65], colour: 0x6b7038, floor: 0.8 },
  [B.BOG]: { kinds: [0.2, 0, 0.5, 0.3], colour: 0x6e6440, floor: 0.7, height: 0.8 },
  [B.FLOODPLAIN]: { kinds: [0.7, 0, 0, 0.3], colour: 0x5d7a36, floor: 0.75, flowers: 1 },
  [B.SALT_MARSH]: { kinds: [0, 0, 0.6, 0.4], colour: 0x7d8046, floor: 0.7, height: 0.8 },
  [B.SWAMP]: { kinds: [0, 0, 0, 1], colour: 0x4d5a2c, floor: 0.6 },
  // Woods: a thin sward in the clearings; the canopy's shade (hexgrass.ts) thins it under the trees.
  [B.TAIGA]: { kinds: [0.5, 0, 0, 0], colour: 0x5a5c3e, floor: 0.5, height: 0.8 },
  [B.FOREST]: { kinds: [0.6, 0, 0, 0], colour: 0x56703a, floor: 0.5 },
  [B.MIXED_FOREST]: { kinds: [0.6, 0, 0, 0], colour: 0x56703a, floor: 0.5 },
  [B.TEMPERATE_RAIN]: { kinds: [0.5, 0, 0, 0], colour: 0x4e6a34, floor: 0.5 },
  [B.MONTANE_FOREST]: { kinds: [0.5, 0, 0.1, 0], colour: 0x56703a, floor: 0.5, height: 0.85 },
  [B.LARCH]: { kinds: [0.4, 0, 0.2, 0], colour: 0x6a6a38, floor: 0.5, height: 0.85 },
  [B.MONSOON]: { kinds: [0.4, 0.2, 0, 0], colour: 0x6a7a34, floor: 0.5 },
  [B.KARST]: { kinds: [0.5, 0, 0, 0], colour: 0x56703a, floor: 0.5 },
  [B.RAINFOREST]: { kinds: [0.25, 0, 0, 0], colour: 0x4e6a34, floor: 0.4 },
  [B.CLOUD_FOREST]: { kinds: [0.3, 0, 0, 0], colour: 0x4e6a34, floor: 0.4 },
  // Dry shrubland: bunch grass between the bushes.
  [B.CHAPARRAL]: { kinds: [0.2, 0.2, 0.3, 0], colour: 0x7a7a48, floor: 0.4, height: 0.85 },
  [B.MOUNTAIN]: { kinds: [0, 0, 0.4, 0], colour: 0x6e6a44, floor: 0.3, height: 0.7 },
  [B.CANYONS]: { kinds: [0, 0, 0.15, 0], colour: 0x86884e, floor: 0.15, height: 0.7 },
  [B.BADLANDS]: { kinds: [0, 0, 0.1, 0], colour: 0x86884e, floor: 0.15, height: 0.7 },
};

/**
 * The kit's mean colour per clump type (sRGB), measured over its atlas cells (MUNDI.md); a tint is
 * the biome's colour over this, per channel in linear.
 */
export const KIT_MEAN: Record<GrassKind, number> = { meadow: 0x556f32, prairie: 0x7d7944, tussock: 0x928756, reeds: 0x7d7a5a };
