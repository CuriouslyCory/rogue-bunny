/**
 * The Stash's Trinket pick (`run.trinketPick`): pick 1 of TRINKET_PICK_CHOICES Trinkets the Run
 * doesn't have, drawn by rarity weight from the Run's seed. `Run.rewardRoom` queues a pick before
 * emitting roomRewarded; the browser opens src/ui/screens/trinketPick.ts, headless callers (the sim,
 * tests) choose from `offer`. Choosing takes the Trinket (source 'stash'), consumes one pending pick
 * and prepares the next offer; nothing left to offer drops the remaining picks. No rerolls (the
 * Reroll Upgrade's Trinket choice is slice 10's).
 */
import type { Rng } from '../core/rng';
import { TRINKET_PICK_CHOICES } from '../data/trinkets';
import type { Run } from '../game/run';
import { availableTrinkets, drawTrinkets, type TrinketDef } from './index';

/** The Trinkets on offer. `serial` changes with every new offer. */
export interface TrinketOffer {
  readonly serial: number;
  readonly trinkets: readonly TrinketDef[];
}

const NO_OFFER: TrinketOffer = { serial: 0, trinkets: [] };

export class TrinketPick {
  /** Picks still to make (the current offer included). */
  pending = 0;
  private current: TrinketOffer = NO_OFFER;
  private serial = 0;
  private readonly rng: Rng;

  constructor(private readonly run: Run) {
    this.rng = run.rng.fork('trinket-pick');
  }

  get offer(): TrinketOffer {
    return this.current;
  }

  /** A pick is waiting. */
  get active(): boolean {
    return !this.run.ended && this.pending > 0 && this.current.trinkets.length > 0;
  }

  /** Adds `count` pending picks and prepares an offer if none is up. */
  queue(count = 1): void {
    if (this.run.ended || count <= 0) return;
    this.pending += count;
    if (this.current.trinkets.length === 0) this.prepare();
  }

  /**
   * Takes `trinketId` from the current offer. False (changing nothing) for a Trinket not on the
   * offer or already taken (bought at the Trader meanwhile), a stale `serial`, an ended Run, or
   * nothing pending.
   */
  choose(trinketId: string, serial = this.current.serial): boolean {
    if (!this.active || serial !== this.current.serial) return false;
    if (!this.current.trinkets.some((t) => t.id === trinketId) || this.run.hasTrinket(trinketId)) return false;
    this.pending--;
    this.current = NO_OFFER;
    this.run.takeTrinket(trinketId, 'stash');
    if (this.pending > 0) this.prepare();
    return true;
  }

  /** A new offer if one on the current offer was taken elsewhere (Run.takeTrinket calls it). */
  revalidate(): void {
    if (this.pending <= 0 || this.current.trinkets.length === 0) return;
    if (this.current.trinkets.every((t) => !this.run.hasTrinket(t.id))) return;
    this.prepare();
  }

  private prepare(): void {
    const trinkets = drawTrinkets(availableTrinkets(this.run), TRINKET_PICK_CHOICES, this.rng);
    if (trinkets.length === 0) {
      this.pending = 0;
      this.current = NO_OFFER;
      return;
    }
    this.current = { serial: ++this.serial, trinkets };
  }
}
