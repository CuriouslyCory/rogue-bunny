/** The Bunny: simulation state only (rendering lives in BunnyView). */
import { Quaternion, Vector3 } from 'three';
import type { EventBus } from '../core/events';
import { CORE } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { StatBlock } from './stats';

/**
 * Damage filters run before damage is applied (Bubble Wrap, Slippery...). The amount is the share
 * of the Bunny's volume the hit would shed (mass is health). Return the (possibly reduced) share;
 * 0 cancels the hit.
 */
export type DamageFilter = (amount: number, source: string) => number;

/**
 * What the Bunny is made of, for its look (BunnyView): `dust` until it absorbs Sagittarius A*,
 * then `black_hole` (a dark core, an accretion disc of lint, a lensing shimmer; the eyes stay) for
 * the rest of the Run, whatever Area comes next.
 */
export type BunnyForm = 'dust' | 'black_hole';

const _axis = new Vector3();
const _q = new Quaternion();

export class Bunny {
  x: number;
  z: number;
  /** Previous simulation step position, for render interpolation. */
  prevX: number;
  prevZ: number;
  vx = 0;
  vz = 0;
  /** External velocity (knockback, suction); decays every step. */
  impulseX = 0;
  impulseZ = 0;
  /** Radius in world units (the current Area's unit, see `unit`). */
  radius: number;
  prevRadius: number;
  /** Centimetres per world unit in the current Area (1 up to the City; re-based by `rebase`). */
  unit = 1;
  /** Lateral squeeze while passing a doorway (wall collision radius / radius; 1 = none). */
  squeeze = 1;
  /**
   * The squeeze rule for pockets (src/systems/pocket.ts): while growth (or a throw) has cut the
   * Bunny off from the Room's main floor, the radius it collides with against walls and furniture,
   * held at the last radius that was still connected. Null: the real radius. Mass, absorbing, Hazard
   * contact, Debris and the Doors always use the real radius.
   */
  pocketRadius: number | null = null;
  /**
   * The squeeze rule for pockets, Debris side (src/systems/pocket.ts): set while Debris it can neither
   * absorb nor push cuts the Bunny off from the Room's main floor. It can then shove any Debris it
   * presses into, whatever its size (`pushDebris`), so it can get out.
   */
  shoveDebris = false;
  /** Set by the collision System when the Bunny pressed into Debris it could not absorb or push; the pocket System reads and clears it. */
  debrisBlocked = false;
  /** Largest radius this Run, in world units of the current Area (re-based with the radius). */
  maxRadius: number;
  /**
   * Mass is health: the Core, the real radius (cm) below which a hit ends the Run. The Run sets it
   * for its Floor (`coreRadius`: CORE.share × the starting radius); `CORE.offFloorRadius` off the Floor.
   */
  coreRealRadius: number = CORE.offFloorRadius;
  /** Set by a lethal hit (`damage`); the Run ends on `bunnyDied`. */
  dead = false;
  /** Dashes started this Run (movement); a Hazard takes one hit per Dash (src/hazards/health.ts). */
  dashCount = 0;
  /** Seconds of remaining invulnerability. */
  invulnerable = 0;
  /** Seconds the Bunny cannot move (Lint Roller stick). */
  rooted = 0;
  /** Remaining dash burst (s) and cooldown (s). */
  dashTime = 0;
  dashCooldownLeft = 0;
  dashDirX = 0;
  dashDirZ = 1;
  /** Facing (yaw, radians) used for eyes; 0 faces +Z. */
  heading = Math.PI;
  /** Accumulated rolling orientation of the fur ball. */
  readonly rollQuat = new Quaternion();
  readonly damageFilters: DamageFilter[] = [];

  // Roguelike hooks (Pickups/Perks set these; see docs/architecture.md "Roguelike hooks").
  /** Bubble Wrap charges; each blocks one hit (handled by the combat damage filter). */
  shield = 0;
  /** Dust Cloud: while true, Hazards must not target, chase, pull or damage the Bunny. */
  hiddenFromHazards = false;
  /**
   * While true, damage() lands nothing and runs no filters: set by the HazardManager around the
   * contact of a Hazard that ignores the Bunny (Unnoticed), so its body still pushes the Bunny out.
   */
  harmless = false;
  /** Second Wind charges; a lethal hit is blocked instead (combat damage filter). */
  revives = 0;
  /**
   * Thumbtack and Safety Pin (Trinkets, src/trinkets): radians added to each edge of every Hazard's
   * weak-point arcs (`widenArcs`, src/hazards/health.ts), for contact, the readout and the weak-point ring.
   */
  weakPointWiden = 0;
  /**
   * Paper Clip (a Trinket): the magnet System pulls Tufts and scrap (`anySize` Debris) from this many
   * radii beyond the Bunny's surface even when its `magnetRadius` is smaller (0: no extra pull).
   */
  scrapMagnet = 0;

  // Ability hooks (set by src/abilities; see docs/architecture.md "Hooks").
  /**
   * Amass (Tumble): channelling its gravity well. Slowed (a timed speed modifier), no Dash,
   * immune to knockback and pushes (Hazards it touches are moved instead), takes reduced damage
   * (combat filter, `amassGuard`); suction pulls harder (a timed suctionMultiplier modifier).
   */
  amassing = false;
  /** Fraction of Hazard damage taken off while `amassing` (set by Amass). */
  amassGuard = 0;
  /** Largest non-boss Hazard without health Amass swallows on contact right now (0 when not amassing; with health: its last pip). */
  amassSwallowSize = 0;
  /** Zap's Static meter, 0..1 (null for Characters without one). Drives Zap's glow. */
  staticCharge: number | null = null;
  /** Its look's form (set by the Run when the Galaxy is cleared; it never goes back). */
  form: BunnyForm = 'dust';

  constructor(
    private readonly events: EventBus,
    readonly stats: StatBlock,
    x: number,
    z: number,
  ) {
    this.x = this.prevX = x;
    this.z = this.prevZ = z;
    this.radius = this.prevRadius = this.maxRadius = stats.get('startRadius');
  }

  /** Moves the Bunny without interpolation and stops it (area change). */
  teleport(x: number, z: number): void {
    this.x = this.prevX = x;
    this.z = this.prevZ = z;
    this.vx = this.vz = this.impulseX = this.impulseZ = 0;
    this.dashTime = 0;
    this.rooted = 0;
    this.squeeze = 1;
    this.pocketRadius = null;
    this.shoveDebris = this.debrisBlocked = false;
  }

  /** Radius the Bunny collides with against walls and furniture: the real radius, or less while cut off in a pocket (`pocketRadius`). */
  get staticRadius(): number {
    return this.pocketRadius === null ? this.radius : Math.min(this.radius, this.pocketRadius);
  }

  /** Real radius in cm (Tiers, readouts and scores use this). */
  get realRadius(): number {
    return this.radius * this.unit;
  }

  /**
   * Switches to a world unit of `unit` cm (an Area change): radius, the Run's max radius and
   * speeds are converted so the real size is unchanged. Emits bunnyRebased, not bunnyGrew.
   */
  rebase(unit: number): void {
    if (unit === this.unit) return;
    const f = this.unit / unit;
    this.unit = unit;
    this.radius *= f;
    this.prevRadius *= f;
    this.maxRadius *= f;
    if (this.pocketRadius !== null) this.pocketRadius *= f;
    this.x *= f;
    this.z *= f;
    this.prevX *= f;
    this.prevZ *= f;
    this.vx *= f;
    this.vz *= f;
    this.impulseX *= f;
    this.impulseZ *= f;
    this.events.emit('bunnyRebased', { factor: f, unit });
  }

  /**
   * The size leap between Areas (`AREAS[area].arrivalRadius`): scales the Bunny up to `radius`
   * world units without growth (no bunnyGrew); radius, the interpolated radius and the Run's max
   * radius follow. Emits bunnyLeapt. No-op if the Bunny is already that big.
   */
  leapTo(radius: number): void {
    if (radius <= this.radius) return;
    const previousRadius = this.radius;
    this.radius = this.prevRadius = radius;
    this.maxRadius = Math.max(this.maxRadius, radius);
    this.events.emit('bunnyLeapt', { radius, previousRadius });
  }

  get alive(): boolean {
    return !this.dead;
  }

  /**
   * True if a hit shedding `share` of the volume would leave the Bunny below the Core
   * (`coreRealRadius`). A hit that leaves it exactly at the Core (Second Wind, `shareToCore`) does not.
   */
  wouldDie(share: number): boolean {
    return Math.cbrt(Math.max(0, 1 - share)) * this.realRadius < this.coreRealRadius * (1 - 1e-9);
  }

  /** The share of the volume a hit would have to shed to leave the Bunny exactly at the Core (0 if it is not above it). */
  shareToCore(): number {
    const r = this.realRadius;
    return r > this.coreRealRadius ? 1 - (this.coreRealRadius / r) ** 3 : 0;
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  get dashing(): boolean {
    return this.dashTime > 0;
  }

  snapshot(): void {
    this.prevX = this.x;
    this.prevZ = this.z;
    this.prevRadius = this.radius;
  }

  setRadius(r: number): void {
    const next = Math.max(TUNING.minRadius, r);
    if (next === this.radius) return;
    const previousRadius = this.radius;
    this.radius = next;
    this.maxRadius = Math.max(this.maxRadius, next);
    this.events.emit('bunnyGrew', { radius: next, previousRadius });
  }

  /** Adds (or removes, if negative) volume in cm³-equivalent units (r³). */
  addVolume(dv: number): void {
    this.setRadius(Math.cbrt(Math.max(TUNING.minRadius ** 3, this.radius ** 3 + dv)));
  }

  /**
   * A hit that sheds `share` (0..1) of the Bunny's volume (mass is health; src/hazards/health.ts
   * `hitShare` works it out). Filters run first and may reduce or cancel it. A hit that would leave
   * the Bunny below the Core (`coreRealRadius`) kills it (`bunnyDied`) instead of shedding. Returns
   * true if the hit landed. Grants at least TUNING.invulnerability seconds of i-frames (more if a
   * filter set more: Second Wind).
   */
  damage(share: number, source: string): boolean {
    if (!this.alive || this.harmless || this.invulnerable > 0 || share <= 0) return false;
    for (const f of this.damageFilters) {
      share = f(share, source);
      if (share <= 0) return false;
    }
    share = Math.min(1, share);
    this.invulnerable = Math.max(this.invulnerable, TUNING.invulnerability);
    const previousRadius = this.radius;
    if (this.wouldDie(share)) {
      this.dead = true;
      this.events.emit('bunnyDamaged', { amount: share, source, volume: 0, radius: previousRadius, previousRadius, lethal: true });
      this.events.emit('bunnyDied', { source });
      return true;
    }
    this.setRadius(Math.cbrt(previousRadius ** 3 * (1 - share)));
    // setRadius stops at TUNING.minRadius: report only the volume actually lost.
    const volume = previousRadius ** 3 - this.radius ** 3;
    this.events.emit('bunnyDamaged', { amount: volume / previousRadius ** 3, source, volume, radius: this.radius, previousRadius, lethal: false });
    return true;
  }

  /**
   * Restores `share` of the current volume, never past `cap` (world units; default the largest
   * size reached this Run, `maxRadius`). Emits bunnyHealed if it restored anything.
   */
  heal(share: number, cap = this.maxRadius): void {
    if (!this.alive || share <= 0) return;
    const before = this.radius;
    const next = Math.min(cap, Math.cbrt(before ** 3 * (1 + share)));
    if (next <= before) return;
    this.setRadius(next);
    this.events.emit('bunnyHealed', { amount: (next ** 3 - before ** 3) / before ** 3, radius: next });
  }

  /** Knockback away from a point/direction; `strength` is in Bunny radii per second. */
  knockback(dirX: number, dirZ: number, strength: number): void {
    if (this.amassing) return;
    const d = Math.hypot(dirX, dirZ) || 1;
    const k = strength * this.radius * (1 - this.stats.get('knockbackResistance'));
    this.impulseX += (dirX / d) * k;
    this.impulseZ += (dirZ / d) * k;
  }

  /** Rolls the fur ball for a planar displacement. */
  roll(dx: number, dz: number): void {
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return;
    _axis.set(dz / dist, 0, -dx / dist);
    _q.setFromAxisAngle(_axis, dist / this.radius);
    this.rollQuat.premultiply(_q).normalize();
  }
}
