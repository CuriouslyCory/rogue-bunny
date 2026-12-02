/**
 * Typed event bus. One bus lives on the Game and outlives Runs, so long-lived
 * subscribers (audio, UI, analytics) subscribe once at boot.
 *
 * To add events from another module, augment the interface:
 *
 *   declare module '../core/events' {
 *     interface GameEvents { hazardStunned: { hazardId: number } }
 *   }
 */
import type { AreaStats, RunEndReason, RunStats } from '../game/runStats';
import type { RunSnapshot } from '../game/snapshot';
import type { KeepsakeRef } from '../data/keepsakes';
import type { RewardId, RoomKind } from '../data/floor';
import type { TrinketTag } from '../data/trinkets';
import type { DifficultyId } from '../shared/difficulty';
import type { AreaId } from '../world/types';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface GameEvents {
  /** A new Run has been created and is about to start simulating (`resumed`: a saved Run put back, see `Game.resumeRun`). */
  runStarted: { seed: string; characterId: string; resumed?: boolean };
  /**
   * The Run is about to be stored in the saved Run slot: on pause, or a hidden tab on another
   * in-Run screen (`Game.checkpointRun`, the Run goes on), or Save & quit (`Game.saveAndQuit`, it
   * is disposed). May fire several times per Run. Listeners may write their own fields into
   * `snapshot` (the Keepsake tracker, leaderboard posting).
   */
  runSuspended: { snapshot: RunSnapshot };
  /** Debris (or anything absorbable) was absorbed by the Bunny. */
  debrisAbsorbed: {
    typeId: string;
    /** Debris radius in cm. */
    size: number;
    position: Vec3Like;
    /** Bunny radius after absorbing. */
    radius: number;
    kind: 'debris' | 'hazard';
  };
  /** Bunny radius changed (growth or shrink). */
  bunnyGrew: { radius: number; previousRadius: number };
  /**
   * The Run moved to an Area with another world unit: every world length was multiplied by
   * `factor` (old unit / new unit). Views holding sizes (stuck Debris) rescale; no growth happened.
   */
  bunnyRebased: { factor: number; unit: number };
  /**
   * Entering an Area with an arrival radius (`AREAS[area].arrivalRadius`, the Continent) scaled the
   * Bunny up off screen, after the re-base: `radius` from `previousRadius` (world units). Not
   * growth (no bunnyGrew, no Tier-up): views holding sizes refresh, nothing is awarded.
   */
  bunnyLeapt: { radius: number; previousRadius: number };
  /** Crossed a Tier threshold upward. Emitted once per Tier crossed. */
  tierUp: { tier: number; previousTier: number; tierName: string };
  /**
   * A hit landed (mass is health): `amount` is the share of volume it took, `volume` the r³ shed
   * (0 for a `lethal` hit, which ends the Run instead), radii in world units.
   */
  bunnyDamaged: { amount: number; source: string; volume: number; radius: number; previousRadius: number; lethal: boolean };
  /** Lost mass came back (`amount`: share of the volume before). */
  bunnyHealed: { amount: number; radius: number };
  bunnyDied: { source: string };
  dashStarted: { cooldown: number };
  /** The Run is over. `runKey` tells Runs apart: a Run is credited once per key (src/meta/meta.ts). */
  runEnded: { runKey: string; reason: RunEndReason; stats: RunStats };
  /** Simulation stopped (user pause, modal screen, tab hidden). `reason` is the screen id. */
  paused: { reason: string };
  resumed: { reason: string };
  screenChanged: { from: string | null; to: string };
  hazardSpawned: { hazardId: number; defId: string };
  hazardRemoved: { hazardId: number; defId: string; absorbed: boolean };
  pickupSpawned: { pickupId: number; defId: string };
  pickupCollected: { pickupId: number; defId: string };
  pickupExpired: { defId: string };
  perkApplied: { perkId: string; stacks: number };
  /** A Keepsake was tucked into an open Loadout slot mid-Run (`Run.tuckIn`); `loadout` is the Run's whole Loadout now. */
  keepsakeTuckedIn: { characterId: string; ref: KeepsakeRef; loadout: KeepsakeRef[] };
  /** An Area's exit opened (after its boss). Position = centre of the opening. */
  exitOpened: { area: AreaId; x: number; z: number };
  /** The Bunny left a cleared Area for the next one (emitted just before areaEntered). */
  areaCompleted: { stats: AreaStats; characterId: string; difficulty: DifficultyId };
  /** The Bunny left for another area; the Run has swapped `run.house` and repopulated Debris. */
  areaEntered: { area: AreaId; timeSec: number };
  /** A Room's doorway opened (goal met, Bunny big enough to push one of its Doors). `room` = node index; position = centre of the opening. */
  doorOpened: { room: number; roomId: string; x: number; z: number };
  /** The Bunny rolled into a Room's open doorway (once per touch): the Floor map opens to pick a Door. */
  doorReached: { room: number; roomId: string };
  /**
   * The Bunny went through Door `door` of Room `room` into Room `to` (node indexes); `surplus` =
   * volume (real cm³ of r³) above the Door's maximum, compacted on the way into `currency` Lint.
   */
  doorPassed: { room: number; roomId: string; door: number; to: number; surplus: number; currency: number };
  /** The Run moved into Room (node) `room` of its Floor, on map row `row`; the Run has swapped `run.house` and repopulated Debris. */
  roomEntered: { room: number; roomId: string; kind: RoomKind; row: number; timeSec: number };
  /**
   * Room `room`'s goal was met (on entry for a Room without one) and its reward given: `drafts` Perk
   * drafts queued on `run.perkDraft` and `trinketPicks` picks on `run.trinketPick` (the browser opens
   * them), `currency` Lint paid, and `trinkets` the Trinkets given outright (an Ambush's; emitted after their trinketTaken).
   */
  roomRewarded: { room: number; roomId: string; kind: RoomKind; reward: RewardId; drafts: number; currency: number; trinkets: string[]; trinketPicks: number };
  /** The Run took Trinket `trinketId` (src/trinkets) from `source` (not emitted for a resumed Run's). */
  trinketTaken: { trinketId: string; source: 'stash' | 'ambush' | 'trader' | 'config' };
  /** The Run's Trinkets with tag `tag` reached SET_BONUS_COUNT: its set bonus is on for the rest of the Run. */
  setBonusGained: { tag: TrinketTag };
  /** The Run's Lint (`run.currency`, src/data/currency.ts) changed by `amount` (negative: spent) to `total`: a Door's surplus, a Room reward or a Lint Trader purchase. */
  currencyChanged: { amount: number; total: number; source: 'surplus' | 'reward' | 'purchase' };
  /**
   * Offer `index` of the Lint Trader's stall in Room `room` was bought (`item` as src/game/trader.ts
   * `itemKey` names it) for `price` Lint, paid in Lint or with `volume` (real cm³ of r³) of the Bunny's mass.
   */
  traderPurchase: { room: number; index: number; item: string; price: number; paid: 'currency' | 'mass'; volume: number };
  /** An Ambush's wave `wave` (0-based, of `waves`) began; it lasts `seconds` unless its Hazards are all gone sooner. */
  ambushWave: { room: number; roomId: string; wave: number; waves: number; seconds: number };
  /** An Ambush's wave `wave` ended: `broken` when its Hazards were all gone before its time ran out (else survived). */
  ambushWaveEnded: { room: number; roomId: string; wave: number; waves: number; broken: boolean };
  /** The cheat code was entered (src/cheats): the Run stops counting for leaderboards and Keepsakes. Once per Run. */
  cheatsUnlocked: { timeSec: number };
}

export type GameEventName = keyof GameEvents;
export type Handler<K extends GameEventName> = (payload: GameEvents[K]) => void;

export class EventBus<E extends object = GameEvents> {
  private handlers = new Map<keyof E, Set<(payload: never) => void>>();

  on<K extends keyof E>(type: K, handler: (payload: E[K]) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as (payload: never) => void);
    return () => this.off(type, handler);
  }

  once<K extends keyof E>(type: K, handler: (payload: E[K]) => void): () => void {
    const off = this.on(type, (p) => {
      off();
      handler(p);
    });
    return off;
  }

  off<K extends keyof E>(type: K, handler: (payload: E[K]) => void): void {
    this.handlers.get(type)?.delete(handler as (payload: never) => void);
  }

  /** Handlers run synchronously; a throwing handler is logged and does not stop the others. */
  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const set = this.handlers.get(type);
    if (!set || set.size === 0) return;
    for (const h of [...set]) {
      try {
        (h as (p: E[K]) => void)(payload);
      } catch (err) {
        console.error(`[events] handler for "${String(type)}" threw`, err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

/** Collects unsubscribe functions so a Run/view can drop all its listeners at once. */
export class Disposables {
  private fns: Array<() => void> = [];
  add(fn: () => void): void {
    this.fns.push(fn);
  }
  dispose(): void {
    for (const fn of this.fns.splice(0).reverse()) fn();
  }
}
