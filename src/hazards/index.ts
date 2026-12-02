/**
 * Hazard extension point: registry, Hazard interface and the HazardManager System.
 * Implementations live next to this file (roomba.ts, lintRoller.ts, ...); install.ts
 * registers them all and wires the spawn director per Run.
 *
 * The HazardManager (a System) owns live Hazards: it calls update(), adds/removes their
 * object3d under run.entityRoot, and resolves Bunny contact generically:
 *   - hazard.size <= Bunny radius × absorbRatio → absorbed (growth via run.absorbMass,
 *     hazard.onAbsorbed, hazardRemoved {absorbed: true}); never for a Hazard with `health`
 *     (Broken, not outgrown) unless its health is `absorbable` (a boss's outgrow path)
 *   - otherwise, if `manager.contactOverride` is set and returns true for it, that handled the
 *     contact (src/abilities: Tumble's Amass swallows small Hazards and stops charging bosses)
 *   - otherwise, for a Hazard with `health`, contact on its weak point (`inWeakPoint`, or anywhere
 *     while stunned) never hurts the Bunny: a Dash there lands once per Dash (`landDash`: `dashHit`
 *     damage, `hazardDamaged` with cause 'dash', then `onDamaged`), and a Hazard whose health runs
 *     out is Broken (`breakHazard`: scrap, `hazardBroken`, onBroken, hazardRemoved {absorbed: false})
 *   - otherwise → hazard.onContact(run) (deal damage, knockback, suction... your call); while the
 *     Hazard ignores the Bunny (`ignoresBunnyFor`; ignoresBunny) it runs with `bunny.harmless`
 *     set, so it still separates its body but its hit lands nothing
 *   An `intangible` Hazard (the Expansion) never touches, so none of these apply to it.
 * Abilities and Perks deal damage in Dash units through the same rule (docs/design.md, "Abilities"):
 * `damageHazard(h, dashes, cause)` (Discharge, Amass) deals `dashes` × what a Dash would deal, and
 * nothing while a Dash would be too small; Smother lands a whole Dash (`landDash`, cause 'smother').
 * Status effects (stun, clog, Grounded, Unnoticed, slowed: the update runs at `slowFactor` × dt) and boss Hits go through `manager.status`
 * (./status.ts), which the manager ticks once per frame before any Hazard updates.
 * Spawning policy is pluggable via `manager.director`.
 */
import type { Object3D } from 'three';
import { circleVsCircle, circleVsRect } from '../core/math';
import { Registry } from '../core/registry';
import type { Rng } from '../core/rng';
import type { Run } from '../game/run';
import { SYSTEM_ORDER, type System } from '../game/system';
import { canAbsorb } from '../systems/absorb';
import { ignoresBunny, knockbackCm, pushBunnyOut } from './common';
import { dashHit, dropScrap, type DashHit, type HazardHealth } from './health';
import type { Debris } from '../entities/debris';
import { HAZARD_HEALTH, type WeakArc } from '../data/massHealth';
import { HazardStatus, isStunned, slowFactor, type StunCause } from './status';
import type { RoomType } from '../world/types';
import './events';

export type HazardShape =
  | { kind: 'circle'; radius: number }
  /** Axis-aligned box centred on the Hazard position. */
  | { kind: 'rect'; halfW: number; halfD: number };

export interface Hazard {
  readonly id: number;
  readonly def: HazardDef;
  x: number;
  z: number;
  /** Radius (cm) compared against the absorb rule. */
  size: number;
  /** Collision shape for Bunny contact. */
  shape: HazardShape;
  /** Visual; the manager parents it under run.entityRoot. */
  object3d?: Object3D;
  /** Set true to have the manager remove it. */
  dead?: boolean;
  update(dt: number, run: Run): void;
  /** Ranged Hazards (turrets, Leaf Blower) aim at Lint's Decoy but are never clogged by touching it. */
  readonly ranged?: boolean;
  /**
   * Not a body (the Expansion): never touches the Bunny or the Decoy (`HazardManager.touches` is
   * false), so it is never absorbed or contacted, and Abilities and Cactus Spine ignore it.
   */
  readonly intangible?: boolean;
  /** Seconds of Stun left: no movement or attacks. Written only by HazardStatus (./status.ts), like the timers below. */
  readonly stunnedFor?: number;
  /** Seconds of Clog left (the Decoy's or a Lint Trail streak's; Lint's Perks read it). */
  readonly cloggedFor?: number;
  /** Seconds a boss stays Grounded after a Discharge: it can't be Discharged again meanwhile. */
  readonly groundedFor?: number;
  /**
   * Seconds this Hazard ignores the Bunny (Lint's Unnoticed): no aiming at it (aimTarget), no
   * chasing it and no contact damage. Read through ignoresBunny.
   */
  readonly ignoresBunnyFor?: number;
  /** Seconds this Hazard stays slowed (Chewing Gum, the Sticky set), at `slowFactor` × its pace. */
  readonly slowedFor?: number;
  readonly slowFactor?: number;
  /**
   * Hazard health (src/hazards/health.ts): Broken by Dashes into the weak point, never absorbed by
   * size (unless `absorbable`). Without it the inherited absorb rule applies.
   */
  readonly health?: HazardHealth;
  /** Facing (radians about +Y; 0 faces +Z), for Hazards that have one (`BaseHazard`). */
  readonly yaw?: number;
  /**
   * Its weak point as arcs of its body off its facing `yaw` (src/data/massHealth.ts WEAK_POINTS:
   * the rear and sides, both ends, both sides, or the whole body): the Bunny's centre on one of
   * them is on it (`onWeakPoint`). Undefined: none. `BaseHazard` builds `inWeakPoint` and the
   * weak-point arcs on its floor ring from it.
   */
  readonly weakArcs?: readonly WeakArc[];
  /** An Elite (toughness 2: HAZARD_HEALTH.toughness.elite), raised by `makeElite`. */
  readonly elite?: boolean;
  /** Raises it to an Elite before it takes damage (a spawn table entry's `elite`); true if it is one now. */
  makeElite?(): boolean;
  /** True if the Bunny centred at (x, z) touches this Hazard's weak point, its arcs widened by `widen` radians each edge (Thumbtack; while stunned the whole body is one). */
  inWeakPoint?(x: number, z: number, widen?: number): boolean;
  /** A Dash into the weak point took `damage` health (not called for the Dash that breaks it). */
  onDamaged?(run: Run, damage: number): void;
  /** Its health ran out: Broken (scrap already dropped; removed at the end of the tick). */
  onBroken?(run: Run): void;
  /** Separates its body from the Bunny after a weak-point contact (default: pushes the Bunny out of its shape). */
  separate?(run: Run): void;
  /** Reaction to a stun HazardStatus just applied (a boss drops its charge); the stun itself is `stunnedFor`. */
  onStunned?(cause: StunCause, seconds: number): void;
  /** Bunny touches the Hazard and is too small to absorb it. */
  onContact?(run: Run): void;
  onAbsorbed?(run: Run): void;
  dispose?(): void;
}

/**
 * Disc (cm) a Hazard needs clear of walls and of furniture no higher than `height` to be placed
 * (`hazardFloorFree`). Every placement path reads it from the def: director spawns, boss arrivals,
 * boss summons and debug spawns. It may be a deliberate envelope rather than the model size
 * (the Broom reserves room for its sweep, bosses their full-size contact radius).
 */
export interface HazardFootprint {
  readonly radius: number;
  readonly height: number;
}

/** The usual footprint: the tuning's absorb `size` as radius and its `height`. */
export function tuningFootprint(cfg: { readonly size: number; readonly height: number }): HazardFootprint {
  return { radius: cfg.size, height: cfg.height };
}

/**
 * A registered Hazard: how to build it and where it fits. Which Hazards spawn when (budgets,
 * intervals, weights, caps, boss / summon exclusions) is not here: that is the per-Area Tier
 * tables in src/data/hazards.ts (AREA_DIRECTORS, AREA_BOSSES, DIRECTOR_EXCLUDE).
 */
export interface HazardDef {
  id: string;
  name: string;
  /**
   * What it is and where to hit it, in a line (the House's Hazards: HOMEBASE's smart-home devices,
   * docs/design.md "Weak points"). Not shown in play yet; optional for the Areas past the House.
   */
  description?: string;
  /** Placement footprint used by every spawn path. */
  footprint: HazardFootprint;
  /**
   * Zone types the director places it in (the River Barge: `river`), when the layout has any of
   * them; otherwise, and for debug spawns, anywhere it fits.
   */
  spawnZones?: readonly RoomType[];
  /** Growth multiplier when absorbed (like Debris mass). */
  mass: number;
  /** Model id for createModel() (procedural fallback + optional GLB). */
  modelId?: string;
  /** An area boss (HUD banner, boss music, `hazardAbsorbed.boss`). */
  boss?: boolean;
  create(run: Run, x: number, z: number, id: number, rng: Rng): Hazard;
}

export const hazardRegistry = new Registry<HazardDef>('hazard');

/** Pluggable spawn policy, called every tick before Hazards update. */
export type HazardDirector = (dt: number, run: Run, manager: HazardManager) => void;

/**
 * What damaged or broke a Hazard: a Dash into its weak point, or an Ability or Perk dealing damage
 * in Dash units (Discharge, Amass, Smother). 'other': broken by a test or debug call.
 */
export type DamageCause = 'dash' | 'discharge' | 'amass' | 'smother' | 'trinket' | 'other';

/** What `damageHazard` did. */
export interface HazardDamage extends DashHit {
  /** Its health ran out: Broken (scrap on the floor). */
  broken: boolean;
  /** The scrap it dropped when Broken (empty otherwise). */
  scrap: Debris[];
}

/** Ability contact handler (installed by src/abilities): true if it handled the contact, so onContact is skipped. */
export type ContactOverride = (run: Run, hazard: Hazard) => boolean;

export class HazardManager implements System {
  readonly id = 'hazards';
  readonly order = SYSTEM_ORDER.hazards;
  readonly hazards: Hazard[] = [];
  director: HazardDirector | null = null;
  /** Asked first on every non-absorbing contact (see file header). */
  contactOverride: ContactOverride | null = null;
  /** Status effects and the boss Hit ledger (./status.ts). */
  readonly status: HazardStatus;
  private nextId = 1;
  /** Hazards absorbed this tick (removed with hazardRemoved { absorbed: true }). */
  private readonly absorbedNow = new Set<Hazard>();

  constructor(
    private readonly run: Run,
    readonly rng: Rng,
  ) {
    this.status = new HazardStatus(run);
  }

  /** Spawns `defId` at (x, z); `elite`: raised to an Elite (`makeElite`) if it has health. */
  spawn(defId: string, x: number, z: number, opts: { elite?: boolean } = {}): Hazard {
    const def = hazardRegistry.require(defId);
    const h = def.create(this.run, x, z, this.nextId++, this.rng);
    if (opts.elite) h.makeElite?.();
    this.hazards.push(h);
    if (h.object3d) this.run.entityRoot.add(h.object3d);
    this.run.events.emit('hazardSpawned', { hazardId: h.id, defId });
    return h;
  }

  /** Placement footprint of a registered Hazard (throws for an unknown id). */
  static footprint(defId: string): HazardFootprint {
    return hazardRegistry.require(defId).footprint;
  }

  count(defId?: string): number {
    return defId ? this.hazards.filter((h) => h.def.id === defId && !h.dead).length : this.hazards.length;
  }

  /** Overlap between the Bunny and a Hazard shape (never for an intangible Hazard). */
  static touches(run: Run, h: Hazard): boolean {
    if (h.intangible) return false;
    const b = run.bunny;
    return h.shape.kind === 'circle'
      ? circleVsCircle(b.x, b.z, b.radius, h.x, h.z, h.shape.radius) !== null
      : circleVsRect(b.x, b.z, b.radius, { minX: h.x - h.shape.halfW, maxX: h.x + h.shape.halfW, minZ: h.z - h.shape.halfD, maxZ: h.z + h.shape.halfD }) !== null;
  }

  update(dt: number, run: Run): void {
    this.status.tick(this.hazards, dt);
    this.director?.(dt, run, this);
    const b = run.bunny;
    const absorbed = this.absorbedNow;
    absorbed.clear();
    for (const h of [...this.hazards]) {
      if (h.dead) continue;
      h.update(dt * slowFactor(h), run);
      if (h.dead || !HazardManager.touches(run, h)) continue;
      if ((!h.health || h.health.opts.absorbable) && canAbsorb(b.radius, b.stats.get('absorbRatio'), h.size)) {
        this.absorb(h);
        if (run.ended) break;
      } else if (this.contactOverride?.(run, h)) {
        // Handled (an Ability).
      } else if (h.health && this.weakPointContact(run, h)) {
        if (run.ended) break;
      } else {
        // A Hazard ignoring the Bunny still collides with it, but its hit lands nothing (no
        // damage, so no knockback, sticking or recoil either).
        b.harmless = ignoresBunny(h);
        try {
          h.onContact?.(run);
        } finally {
          b.harmless = false;
        }
        // A boss's last hit can end the Run (the last Area's boss).
        if (run.ended) break;
      }
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i]!;
      if (h.dead) this.removeHazard(h, absorbed.has(h));
    }
    absorbed.clear();
  }

  /**
   * Absorbs a Hazard into the Bunny now (growth via run.absorbMass, hazardAbsorbed, onAbsorbed);
   * it is removed at the end of this tick with hazardRemoved { absorbed: true }. The manager calls
   * it for Hazards the absorb rule allows; Amass calls it for the bigger ones it swallows, and a
   * boss calls it when its last hit breaks it.
   */
  absorb(h: Hazard): void {
    const run = this.run;
    const b = run.bunny;
    if (h.dead) return;
    run.hazardsAbsorbed++;
    run.absorbMass(h.size, h.def.mass, h.def.id, { x: h.x, y: 0, z: h.z }, 'hazard');
    h.dead = true;
    this.absorbedNow.add(h);
    run.events.emit('hazardAbsorbed', { hazardId: h.id, defId: h.def.id, size: h.size, radius: b.radius, boss: !!h.def.boss });
    h.onAbsorbed?.(run);
  }

  /**
   * The Bunny touches a Hazard with health: on its weak point (or anywhere while it is stunned) the
   * contact never hurts the Bunny, and a Dash deals damage once per Dash (`dashHit`; too small: it
   * bounces off). Returns false off the weak point (the caller runs onContact).
   */
  private weakPointContact(run: Run, h: Hazard): boolean {
    const b = run.bunny;
    const hp = h.health!;
    if (!isStunned(h) && !(h.inWeakPoint?.(b.x, b.z, b.weakPointWiden) ?? false)) return false;
    if (b.dashing && hp.lastDash !== b.dashCount && !h.dead) {
      hp.lastDash = b.dashCount;
      this.landDash(h, 'dash');
    }
    if (h.dead) return true;
    if (h.separate) h.separate(run);
    else pushBunnyOut(run, h.x, h.z, h.shape.kind === 'circle' ? h.shape.radius : Math.max(h.shape.halfW, h.shape.halfD));
    return true;
  }

  /**
   * A Dash lands on a Hazard's weak point (or what counts as one: Smother touching a clogged
   * Hazard): `dashHit` damage (`hazardDamaged`; nothing when too small), the Dash ends against its
   * body and the Bunny bounces back; then the Hazard is Broken if its health ran out, else
   * `onDamaged`. Needs `health`; the caller keeps the once-per-Dash bookkeeping.
   */
  landDash(h: Hazard, cause: 'dash' | 'smother'): DashHit {
    const run = this.run;
    const b = run.bunny;
    const hp = h.health!;
    const hit = dashHit(b.radius, hp.size, hp.toughness);
    hp.damage += hit.damage;
    // Emitted while the Bunny is still dashing: Cactus Spine stuns on it (src/trinkets/system.ts).
    run.events.emit('hazardDamaged', { hazardId: h.id, defId: h.def.id, damage: hit.damage, tooSmall: hit.tooSmall, health: hp.left, maxHealth: hp.max, boss: !!h.def.boss, cause });
    // Landed or not, the Dash ends against its body and the Bunny bounces back.
    b.dashTime = 0;
    knockbackCm(b, b.x - h.x, b.z - h.z, b.radius * HAZARD_HEALTH.dashBounceRadii);
    if (hp.broken) this.breakHazard(h, cause);
    else if (hit.damage > 0) h.onDamaged?.(run, hit.damage);
    return hit;
  }

  /**
   * An Ability deals `dashes` Dashes' worth of damage to a Hazard with health (docs/design.md,
   * "Abilities": the same unit and rule as a Dash): `dashes` × `dashHit` from the Bunny's mass, and
   * nothing while a Dash would be too small. No bounce and no `onDamaged` (a boss's stun is not cut
   * short). Emits hazardDamaged with `cause`; breaks the Hazard if its health ran out. A Hazard
   * without health, or already dead, takes nothing.
   */
  damageHazard(h: Hazard, dashes: number, cause: Exclude<DamageCause, 'dash' | 'smother' | 'other'>): HazardDamage {
    const run = this.run;
    const hp = h.health;
    if (!hp || h.dead || dashes <= 0) return { damage: 0, tooSmall: false, broken: false, scrap: [] };
    const one = dashHit(run.bunny.radius, hp.size, hp.toughness);
    const damage = one.damage * dashes;
    hp.damage += damage;
    run.events.emit('hazardDamaged', { hazardId: h.id, defId: h.def.id, damage, tooSmall: one.tooSmall, health: hp.left, maxHealth: hp.max, boss: !!h.def.boss, cause });
    const broken = hp.broken;
    return { damage, tooSmall: one.tooSmall, broken, scrap: broken ? this.breakHazard(h, cause) : [] };
  }

  /**
   * Breaks a Hazard now (its health ran out, or Amass swallowed it): drops its scrap (`dropScrap`),
   * emits hazardBroken and calls onBroken; it is removed at the end of this tick with
   * hazardRemoved { absorbed: false }. Returns the scrap that landed.
   */
  breakHazard(h: Hazard, cause: DamageCause = 'other'): Debris[] {
    if (h.dead) return [];
    const run = this.run;
    h.dead = true;
    const pieces = h.health?.opts.scrapPieces ?? HAZARD_HEALTH.scrapPieces.normal;
    const scrap = dropScrap(run, this.rng, h.x, h.z, h.health?.size ?? h.size, pieces);
    run.events.emit('hazardBroken', { hazardId: h.id, defId: h.def.id, size: h.size, boss: !!h.def.boss, cause, x: h.x, z: h.z });
    h.onBroken?.(run);
    return scrap;
  }

  private removeHazard(h: Hazard, absorbed: boolean): void {
    const i = this.hazards.indexOf(h);
    if (i < 0) return;
    this.hazards.splice(i, 1);
    h.object3d?.removeFromParent();
    h.dispose?.();
    this.run.events.emit('hazardRemoved', { hazardId: h.id, defId: h.def.id, absorbed });
  }

  /** Removes every Hazard without absorbing it (area change). */
  clear(): void {
    for (const h of [...this.hazards]) {
      h.dead = true;
      this.removeHazard(h, false);
    }
  }

  dispose(): void {
    for (const h of [...this.hazards]) {
      h.object3d?.removeFromParent();
      h.dispose?.();
    }
    this.hazards.length = 0;
  }
}
