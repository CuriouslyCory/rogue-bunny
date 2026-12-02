/**
 * The per-Run Trinket rules (installed once by createRun, after the Character Perks). Every rule
 * reads run.hasTrinketRule(id) (the Trinket, or a shared Keepsake in the Loadout carrying its rule) / run.hasSetBonus(tag) when it fires, so Trinkets taken later or
 * restored on Resume need no install step. Numbers are in src/data/trinkets.ts (TRINKET_EFFECTS).
 *
 * Hooks:
 *   CombatSystem.guards (src/perks/combat.ts)
 *     Cactus Spine   first in line (where Spiky Dash was): while dashing, a hit is negated and the
 *                    Bunny gets short i-frames.
 *     Balloon        last in line (before Bubble Wrap): once per Room, a hit is negated and
 *                    Hazards near the Bunny are stunned; ready again on entering a Room.
 *   HazardManager.contactOverride (chained ahead of any earlier one; skipped while Amassing, but for
 *   Cactus Spine, the Sticky set and the Chewing Gum record)
 *     Cactus Spine   while dashing, the Hazard is stunned (cause 'spiky') before its contact resolves,
 *                    so a Hazard that first touches the Bunny inside the Hazard update is stunned too.
 *     Sticky set     the Hazard is slowed before its contact resolves (same reason).
 *     Chewing Gum    the Hazard is recorded as this tick's toucher, so a hit it lands slows it.
 *     Burr           rolling (not dashing) into a weak point deals `burrDashes` of a Dash
 *                    (`damageHazard`, cause 'trinket'), once per `burrInterval` s per Hazard; the
 *                    weak-point contact then runs as usual.
 *     Sharp set      touching a Hazard off its weak point stuns it (cause 'trinket') instead of
 *                    hurting the Bunny, once per `sharpRearm` s per Hazard.
 *   The `trinkets` System (order 295: after combat, before Hazards)
 *     Cactus Spine   while dashing, every Hazard touched is stunned (cause 'spiky'); a Dash that
 *                    lands on a weak point (`hazardDamaged` cause 'dash') stuns too, since that
 *                    contact ends the Dash inside the Hazard update.
 *     Sticky set     every Hazard touching the Bunny is slowed (`HazardStatus.slow`).
 *     Magnetic set   Debris absorbed this tick pulls nearby absorbable Debris toward the Bunny.
 *   Events
 *     AA Battery     hazardBroken: the Dash cooldown resets.
 *     Copper Coil    hazardBroken: other Hazards near where it broke are stunned.
 *     Chewing Gum    bunnyDamaged: the Hazard that hit is slowed: the one whose contact is resolving
 *                    this tick if it is of the hit's source type, else the nearest of that type
 *                    (hits that land outside a contact, such as a spray).
 *     Charged set    hazardDamaged by a Dash: half a Dash arcs to the nearest other Hazard with health.
 * Stuns emit hazardStunned; Balloon, AA Battery, Copper Coil and the Sharp set emit trinketTriggered.
 * Thumbtack and Fridge Magnet are set once by their `apply` (./trinkets.ts).
 */
import type { Debris } from '../entities/debris';
import { TRINKET_EFFECTS as FX } from '../data/trinkets';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import type { System } from '../game/system';
import { HazardManager, type Hazard } from '../hazards';
import { pushBunnyOut } from '../hazards/common';
import { bodyRadius } from '../hazards/readout';
import { isStunned, type StunCause } from '../hazards/status';
import { installCombatHooks, type CombatSystem } from '../perks/combat';
import { canAbsorbDebris } from '../systems/absorb';

declare module '../core/events' {
  interface GameEvents {
    /** A Trinket (or a tag's set bonus: `trinketId` is `set:<tag>`) fired: Balloon popped, AA Battery reset the Dash, Copper Coil or the Sharp set stunned. */
    trinketTriggered: { trinketId: string };
  }
}

export const TRINKET_SYSTEM_ID = 'trinkets';

export class TrinketSystem implements System {
  readonly id = TRINKET_SYSTEM_ID;
  readonly order = 295;
  /** Balloon: not yet popped in this Room. */
  balloonReady = true;
  /** run.time of each Hazard's last Burr hit and Sharp-set stun. */
  private readonly burrAt = new Map<number, number>();
  private readonly sharpAt = new Map<number, number>();
  /** Magnetic set: where Debris was absorbed since the last update. */
  private readonly pulls: Array<{ x: number; z: number }> = [];
  private readonly scratch: Debris[] = [];
  /** Chewing Gum: the Hazard whose contact the manager is resolving, and the run.time it began. */
  private toucher: Hazard | null = null;
  private toucherAt = -1;

  constructor(
    private readonly run: Run,
    combat: CombatSystem,
  ) {
    combat.guards.unshift(this.cactusGuard);
    combat.guards.push(this.balloonGuard);
    const prev = run.hazards.contactOverride;
    run.hazards.contactOverride = (r, h) => this.contact(r, h) || (prev?.(r, h) ?? false);
    const on = run.disposables.add.bind(run.disposables);
    on(
      run.events.on('hazardDamaged', (e) => {
        if (e.cause !== 'dash') return;
        const h = this.find(e.hazardId);
        if (!h) return;
        // Emitted while the Dash is still on, before the weak-point contact ends it.
        if (e.health > 0) this.cactusStun(h);
        if (e.damage > 0 && run.hasSetBonus('charged')) this.arc(h);
      }),
    );
    on(
      run.events.on('hazardBroken', (e) => {
        if (run.hasTrinketRule('aa_battery') && run.bunny.dashCooldownLeft > 0) {
          run.bunny.dashCooldownLeft = 0;
          run.events.emit('trinketTriggered', { trinketId: 'aa_battery' });
        }
        if (run.hasTrinketRule('copper_coil')) {
          const reach = FX.coilRadius * run.bunny.radius;
          let n = 0;
          for (const o of run.hazards.hazards) {
            if (o.id === e.hazardId || o.dead || o.intangible) continue;
            if (Math.hypot(o.x - e.x, o.z - e.z) - bodyRadius(o) <= reach && this.stun(o, FX.coilStun, 'trinket')) n++;
          }
          if (n > 0) run.events.emit('trinketTriggered', { trinketId: 'copper_coil' });
        }
      }),
    );
    on(
      run.events.on('bunnyDamaged', (e) => {
        if (e.lethal || !run.hasTrinketRule('chewing_gum')) return;
        const b = run.bunny;
        const t = this.toucher;
        if (t && this.toucherAt === run.time && !t.dead && t.def.id === e.source) {
          run.hazards.status.slow(t, FX.stickySeconds, FX.stickySlow);
          return;
        }
        let best: Hazard | null = null;
        let bestD = Infinity;
        for (const h of run.hazards.hazards) {
          if (h.dead || h.def.id !== e.source) continue;
          const d = Math.hypot(h.x - b.x, h.z - b.z);
          if (d < bestD) [best, bestD] = [h, d];
        }
        if (best) run.hazards.status.slow(best, FX.stickySeconds, FX.stickySlow);
      }),
    );
    on(
      run.events.on('debrisAbsorbed', (e) => {
        if (e.kind === 'debris' && run.hasSetBonus('magnetic')) this.pulls.push({ x: e.position.x, z: e.position.z });
      }),
    );
    const reset = () => {
      this.balloonReady = true;
      this.burrAt.clear();
      this.sharpAt.clear();
      this.pulls.length = 0;
    };
    on(run.events.on('roomEntered', reset));
    on(run.events.on('areaEntered', reset));
  }

  update(_dt: number, run: Run): void {
    const b = run.bunny;
    const cactus = b.dashing && run.hasTrinketRule('cactus_spine');
    const sticky = run.hasSetBonus('sticky');
    if (cactus || sticky) {
      for (const h of run.hazards.hazards) {
        if (h.dead || !HazardManager.touches(run, h)) continue;
        if (cactus) this.cactusStun(h);
        if (sticky) run.hazards.status.slow(h, FX.stickySeconds, FX.stickySlow);
      }
    }
    if (this.pulls.length > 0) this.pullDebris(run);
  }

  /** Cactus Spine: stuns `h` if the Bunny is dashing with it and `h` is not already stunned. */
  private cactusStun(h: Hazard): void {
    const run = this.run;
    const b = run.bunny;
    if (!b.dashing || !run.hasTrinketRule('cactus_spine') || h.dead || isStunned(h)) return;
    if (!this.stun(h, FX.cactusSpineStun, 'spiky')) return;
    b.invulnerable = Math.max(b.invulnerable, FX.cactusSpineIframes);
  }

  /** Stuns `h` for `seconds` and emits hazardStunned; false if the stun was refused. */
  private stun(h: Hazard, seconds: number, cause: StunCause): boolean {
    if (!this.run.hazards.status.stun(h, seconds, cause)) return false;
    this.run.events.emit('hazardStunned', { hazardId: h.id, defId: h.def.id, seconds });
    return true;
  }

  private find(id: number): Hazard | undefined {
    return this.run.hazards.hazards.find((x) => x.id === id && !x.dead);
  }

  /** Cactus Spine's hit blocker: while dashing, the hit is negated. */
  private readonly cactusGuard = (): boolean => {
    const run = this.run;
    const b = run.bunny;
    if (!b.dashing || !run.hasTrinketRule('cactus_spine')) return false;
    b.invulnerable = Math.max(b.invulnerable, FX.cactusSpineIframes);
    return true;
  };

  /** Balloon's hit blocker: once per Room the hit is negated and Hazards near the Bunny are stunned. */
  private readonly balloonGuard = (): boolean => {
    const run = this.run;
    if (!this.balloonReady || !run.hasTrinketRule('balloon')) return false;
    this.balloonReady = false;
    const b = run.bunny;
    b.invulnerable = Math.max(b.invulnerable, TUNING.invulnerability);
    const reach = FX.balloonRadius * b.radius;
    for (const h of run.hazards.hazards) {
      if (h.dead || h.intangible) continue;
      if (Math.hypot(h.x - b.x, h.z - b.z) - b.radius - bodyRadius(h) <= reach) this.stun(h, FX.balloonStun, 'trinket');
    }
    run.events.emit('trinketTriggered', { trinketId: 'balloon' });
    return true;
  };

  /** HazardManager.contactOverride: the Burr and the Sharp set (see the file header). True if it handled the contact. */
  private contact(run: Run, h: Hazard): boolean {
    const b = run.bunny;
    if (h.dead) return false;
    // A contact that starts inside the Hazard update gets the Cactus stun before it resolves, as one
    // already touching at the System's update does (the stunned Hazard then counts as a weak point).
    this.cactusStun(h);
    if (run.hasSetBonus('sticky')) run.hazards.status.slow(h, FX.stickySeconds, FX.stickySlow);
    this.toucher = h;
    this.toucherAt = run.time;
    if (b.amassing) return false;
    const weak = isStunned(h) || (h.inWeakPoint?.(b.x, b.z, b.weakPointWiden) ?? false);
    if (weak) {
      if (h.health && !b.dashing && run.hasTrinketRule('burr') && this.ready(this.burrAt, h, FX.burrInterval)) {
        this.burrAt.set(h.id, run.time);
        run.hazards.damageHazard(h, FX.burrDashes, 'trinket');
      }
      return false;
    }
    if (!run.hasSetBonus('sharp') || !this.ready(this.sharpAt, h, FX.sharpRearm)) return false;
    if (!this.stun(h, FX.sharpStun, 'trinket')) return false;
    this.sharpAt.set(h.id, run.time);
    if (h.separate) h.separate(run);
    else pushBunnyOut(run, h.x, h.z, bodyRadius(h));
    run.events.emit('trinketTriggered', { trinketId: 'set:sharp' });
    return true;
  }

  private ready(at: Map<number, number>, h: Hazard, interval: number): boolean {
    const t = at.get(h.id);
    return t === undefined || this.run.time - t >= interval;
  }

  /** Charged set: half a Dash to the nearest other Hazard with health within reach of `from`. */
  private arc(from: Hazard): void {
    const run = this.run;
    const reach = FX.chargedRadius * run.bunny.radius;
    let best: Hazard | null = null;
    let bestD = Infinity;
    for (const o of run.hazards.hazards) {
      if (o === from || o.dead || o.intangible || !o.health) continue;
      const d = Math.hypot(o.x - from.x, o.z - from.z) - bodyRadius(o);
      if (d <= reach && d < bestD) [best, bestD] = [o, d];
    }
    if (best) run.hazards.damageHazard(best, FX.chargedDashes, 'trinket');
  }

  /** Magnetic set: each absorbed piece pulls up to `magneticPieces` absorbable Debris near it toward the Bunny. */
  private pullDebris(run: Run): void {
    const b = run.bunny;
    const reach = FX.magneticRadius * b.radius;
    for (const p of this.pulls) {
      const near = run.debris.query(p.x, p.z, reach, (this.scratch.length = 0, this.scratch));
      const pick = near
        .filter((d) => d.alive && canAbsorbDebris(b, d))
        .map((d) => ({ d, dist: Math.hypot(d.x - p.x, d.z - p.z) }))
        .sort((x, y) => x.dist - y.dist)
        .slice(0, FX.magneticPieces);
      for (const { d } of pick) run.debris.move(d, d.x + (b.x - d.x) * FX.magneticPull, d.z + (b.z - d.z) * FX.magneticPull);
    }
    this.pulls.length = 0;
  }
}

/** Installs the Trinket rules on a Run (after the combat hooks). Idempotent. */
export function installTrinkets(run: Run): TrinketSystem {
  const existing = run.getSystem<TrinketSystem>(TRINKET_SYSTEM_ID);
  if (existing) return existing;
  const sys = new TrinketSystem(run, installCombatHooks(run));
  run.addSystem(sys);
  return sys;
}
