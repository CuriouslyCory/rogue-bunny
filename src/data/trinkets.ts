/**
 * Trinkets (docs/design.md, "Trinkets (this Run only)"): special Debris that stays stuck in the fur
 * for the rest of the Run and changes a rule. Each has one or two tags; three Trinkets sharing a tag
 * give that tag's set bonus. Phase 1 has the House's eight starting Trinkets over four tags (Sharp,
 * Magnetic, Charged, Sticky; Bouncy, Heavy and Hot come later), three per tag, and four more that
 * unlocks bought with Fluff add to the pool (src/data/unlocks.ts). Effects live in src/trinkets/; every number
 * here is a starting value to tune with `pnpm sim`. Ranges are in Bunny radii (r).
 */
import type { RarityId } from './keepsakes';

/** A Trinket's (or Keepsake's) trait: drives set bonuses (and, from slice 11, Fusing recipes). */
export type TrinketTag = 'sharp' | 'magnetic' | 'charged' | 'sticky';

export const TRINKET_TAGS: readonly TrinketTag[] = ['sharp', 'magnetic', 'charged', 'sticky'];

/** Trinket rarities, on the Keepsake scale (src/data/keepsakes.ts) so Fusing can carry them over. */
export type TrinketRarity = Extract<RarityId, 'common' | 'rare' | 'epic'>;

export interface TrinketData {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly description: string;
  /** One or two tags. */
  readonly tags: readonly [TrinketTag] | readonly [TrinketTag, TrinketTag];
  readonly rarity: TrinketRarity;
}

export const TRINKETS = {
  thumbtack: { id: 'thumbtack', name: 'Thumbtack', icon: '📌', description: "Hazards' weak points are 30° wider", tags: ['sharp', 'magnetic'], rarity: 'common' },
  cactus_spine: { id: 'cactus_spine', name: 'Cactus Spine', icon: '🌵', description: "A Dash into a Hazard's dangerous side stuns it for 0.6 s instead of hurting you", tags: ['sharp'], rarity: 'rare' },
  fridge_magnet: { id: 'fridge_magnet', name: 'Fridge Magnet', icon: '🧲', description: 'Wider magnet pull (+0.5 r, within your Character’s cap)', tags: ['magnetic'], rarity: 'common' },
  aa_battery: { id: 'aa_battery', name: 'AA Battery', icon: '🔋', description: 'Breaking a Hazard resets your Dash', tags: ['charged'], rarity: 'rare' },
  chewing_gum: { id: 'chewing_gum', name: 'Chewing Gum', icon: '🍬', description: 'A Hazard that hits you is slowed 50% for 3 s', tags: ['sticky'], rarity: 'common' },
  balloon: { id: 'balloon', name: 'Balloon', icon: '🎈', description: 'Once per Room, a hit pops it instead: no damage, and Hazards within 2 r are stunned for 1 s', tags: ['charged', 'sticky'], rarity: 'rare' },
  burr: { id: 'burr', name: 'Burr', icon: '🌰', description: "Rolling into a Hazard's weak point without Dashing deals a quarter of a Dash (once a second per Hazard)", tags: ['sharp', 'sticky'], rarity: 'common' },
  copper_coil: { id: 'copper_coil', name: 'Copper Coil', icon: '🌀', description: 'Breaking a Hazard stuns every other Hazard within 3 r for 1 s', tags: ['magnetic', 'charged'], rarity: 'epic' },
  // Unlocked with Fluff (src/data/unlocks.ts): not in a fresh save's pool.
  safety_pin: { id: 'safety_pin', name: 'Safety Pin', icon: '🧷', description: "Hazards' weak points are 20° wider (adds to Thumbtack)", tags: ['sharp'], rarity: 'common' },
  paper_clip: { id: 'paper_clip', name: 'Paper Clip', icon: '📎', description: 'Tufts and scrap within 3 r are pulled to you, magnet or not', tags: ['magnetic'], rarity: 'common' },
  static_sock: { id: 'static_sock', name: 'Static Sock', icon: '🧦', description: 'Dash cooldown 20% shorter (within your Character’s cap)', tags: ['charged'], rarity: 'rare' },
  duct_tape: { id: 'duct_tape', name: 'Duct Tape', icon: '🩹', description: 'Knockback resistance +0.2 (within your Character’s cap)', tags: ['sticky'], rarity: 'common' },
} as const satisfies Record<string, TrinketData>;

export type TrinketId = keyof typeof TRINKETS;

/** Trinkets sharing a tag that give its set bonus. */
export const SET_BONUS_COUNT = 3;

/** Each tag's set bonus, as the HUD and the pick screen name it. */
export const SET_BONUSES: Readonly<Record<TrinketTag, { readonly name: string; readonly icon: string; readonly description: string }>> = {
  sharp: { name: 'Sharp', icon: '📍', description: 'Touching a Hazard outside its weak point stuns it for 0.5 s instead of hurting you (each Hazard once every 3 s)' },
  magnetic: { name: 'Magnetic', icon: '🧲', description: 'Absorbed Debris pulls nearby Debris in with it' },
  charged: { name: 'Charged', icon: '⚡', description: 'A Dash that lands on a weak point arcs to the nearest other Hazard within 4 r for half a Dash' },
  sticky: { name: 'Sticky', icon: '🍯', description: 'Any Hazard that touches you is slowed 50% for 3 s' },
};

/** Trinket and set bonus numbers. */
export const TRINKET_EFFECTS = {
  /** Thumbtack: added to each edge of every weak-point arc (degrees), so each arc is twice this wider. */
  thumbtackWidenDeg: 15,
  /** Cactus Spine: stun (s) on a Hazard Dashed into, and the i-frames (s) the Bunny gets. */
  cactusSpineStun: 0.6,
  cactusSpineIframes: 0.5,
  /** Fridge Magnet: magnet radius added (r), below the Character's cap like a Perk's. */
  fridgeMagnetRadius: 0.5,
  /** Safety Pin: added to each edge of every weak-point arc (degrees), on top of Thumbtack's. */
  safetyPinWidenDeg: 10,
  /** Paper Clip: reach (r beyond the Bunny's surface) of the pull on Tufts and scrap, whatever the magnet stat. */
  paperClipReach: 3,
  /** Static Sock: Dash cooldown multiplier (below the Character's cap). */
  staticSockCooldown: 0.8,
  /** Duct Tape: knockback resistance added (below the Character's cap). */
  ductTapeKnockback: 0.2,
  /** Chewing Gum (and the Sticky set): the slowed Hazard's speed multiplier (its whole update runs this slow) and the seconds it lasts. */
  stickySlow: 0.5,
  stickySeconds: 3,
  /** Balloon: once per Room; stuns Hazards within this reach (r, from the Bunny's surface) for this long (s). */
  balloonRadius: 2,
  balloonStun: 1,
  /** Burr: share of a Dash's damage a roll into a weak point deals, at most once per `burrInterval` seconds per Hazard. */
  burrDashes: 0.25,
  burrInterval: 1,
  /** Copper Coil: reach (r, from where the Hazard broke to another Hazard's edge) and stun (s). */
  coilRadius: 3,
  coilStun: 1,
  /** Sharp set: stun (s) on a Hazard touched off its weak point, then that Hazard can't be stunned so again for `sharpRearm` s. */
  sharpStun: 0.5,
  sharpRearm: 3,
  /** Magnetic set: absorbed Debris pulls up to `magneticPieces` absorbable pieces within `magneticRadius` r of it this share of the way to the Bunny. */
  magneticRadius: 1.5,
  magneticPieces: 3,
  magneticPull: 0.6,
  /** Charged set: reach (r, from the Hazard Dashed to another Hazard's edge) and the share of a Dash the arc deals. */
  chargedRadius: 4,
  chargedDashes: 0.5,
} as const;

/** How likely each rarity is when a Trinket is drawn (a Stash's offer, an Ambush's reward, the Trader's stock). */
export const TRINKET_RARITY_WEIGHT: Readonly<Record<TrinketRarity, number>> = { common: 3, rare: 2, epic: 1 };

/** A Stash offers this many Trinkets to pick one from. */
export const TRINKET_PICK_CHOICES = 3;
