/**
 * Which kit tree stands in for which Mundi tree (2026-12-07): the obsidian-katana trees (public/assets/hex/trees/,
 * packed by obsidian-katana flora/trees/pack.mjs: per tree, LOD1 and a crossed impostor for each picked seed) mapped
 * onto Mundi's plant kinds (flora.ts) and species families (species.ts), by biome where one kind covers several
 * trees. Pure data: hextrees.ts (the hex view) and lodflora.ts (the planet) read it.
 *
 * Kinds with no kit tree keep Mundi's own: prickly pear, the shrubs (hexbrush.ts), reeds, rocks (hexrocks.ts).
 */
import { B } from './biomes.ts';
import { CONIFER, BROADLEAF, PALM, CACTUS, ACACIA, BIRCH } from './flora.ts';
import { FIRST, FAMILIES, VARIANTS, type Family } from './species.ts';

export const KIT_TREES = ['acacia', 'baobab', 'ceiba', 'columnar', 'cypress', 'eucalypt', 'flametree', 'flametree_green', 'japanesemaple', 'joshua',
  'larch', 'mangrove', 'maple', 'palm', 'pine', 'saguaro', 'spruce', 'treefern', 'umbrellapine', 'birch', 'willow'] as const;
export type KitTree = (typeof KIT_TREES)[number];

/** Families a kit tree stands in for, whatever the biome. */
const BY_FAMILY: Partial<Record<Family, KitTree>> = {
  spruce: 'spruce', umbrellaPine: 'umbrellapine', cypress: 'cypress', poplar: 'columnar', eucalypt: 'eucalypt',
  emergent: 'ceiba', baobab: 'baobab', joshua: 'joshua', royalPalm: 'palm', mangrove: 'mangrove', treeFern: 'treefern',
  oak: 'maple', willow: 'willow',
};
const TROPICAL = new Set<number>([B.RAINFOREST, B.CLOUD_FOREST, B.MONSOON, B.MANGROVE, B.SWAMP]);
const SPRUCE_COUNTRY = new Set<number>([B.TAIGA, B.MONTANE_FOREST, B.TEMPERATE_RAIN, B.TUNDRA, B.MOUNTAIN, B.BOG, B.ALPINE_MEADOW]);

/**
 * The kit tree for a plant of `kind` in `biome`, or null to keep Mundi's own. r: 0..1, the plant's own random,
 * for mixes (a share of a temperate wood's broadleaves are small maples of the ornamental kind).
 */
export function kitTreeFor(kind: number, biome: number, r: number): KitTree | null {
  if (kind >= FIRST) {
    const fam = FAMILIES[Math.floor((kind - FIRST) / VARIANTS)];
    return BY_FAMILY[fam] ?? null;
  }
  if (kind === CONIFER) return biome === B.LARCH ? 'larch' : SPRUCE_COUNTRY.has(biome) ? 'spruce' : 'pine';
  if (kind === BROADLEAF) {
    // (In the wet forests the flame tree stands out of flower: in bloom it made red patches through the canopy.)
    if (TROPICAL.has(biome)) return r < 0.08 ? (biome === B.MONSOON ? 'flametree' : 'flametree_green') : 'ceiba';
    if (biome === B.DRY_FOREST || biome === B.SAVANNA || biome === B.PALM_SAVANNA) return 'flametree';
    if (biome === B.KARST || biome === B.MIXED_FOREST || biome === B.CLOUD_FOREST) return r < 0.2 ? 'japanesemaple' : 'maple';
    return 'maple';
  }
  if (kind === PALM) return 'palm';
  if (kind === ACACIA) return 'acacia';
  if (kind === CACTUS) return 'saguaro';
  if (kind === BIRCH) return 'birch';
  return null;
}

/**
 * Leaf brightness under Mundi's grade (Golden Earth's low, warm sun): the kit's dark conifers went near-black.
 * Applied with the instance colour, so it lifts the leaves and impostors, not the wood.
 */
export const TREE_LIFT: Partial<Record<KitTree, number>> = {
  willow: 0.55,
  spruce: 2.1, pine: 1.4, cypress: 1.4, larch: 1.3, umbrellapine: 1.3, mangrove: 1.7, columnar: 1.15, maple: 1.1, ceiba: 1.15, treefern: 1.15,
};

/**
 * Seasonal twins: autumn maple, golden larch and birch, spring willow, and the flame tree out of flower (green) in the
 * dry season. Where the season is known (the planet view: sky.ts uSeason by hemisphere) a twin shows in its season;
 * the hex view has no season of its own and uses the base trees (summer).
 */
export const TWINS = { maple: 'maple_autumn', larch: 'larch_gold', flametree: 'flametree_green', birch: 'birch_autumn', willow: 'willow_spring' } as const;
/** Twins that show in spring (season phase under 0.25), not autumn. */
export const SPRING_TWINS = new Set<string>(['willow']);
/**
 * How the twin is shipped: textures only over the base tree's geometry, a tree of its own, or `bare`: the base tree
 * with its leaf cards hidden and the mid LOD (wood) in place of the impostor; the snowy hex's birch (its handover's
 * winter fake: no bare twin was baked).
 */
export const TWIN_FILES: Record<string, 'textures' | 'tree' | 'bare'> = { maple_autumn: 'textures', larch_gold: 'textures', flametree_green: 'tree',
  birch_autumn: 'textures', willow_spring: 'textures', birch_bare: 'bare' };
