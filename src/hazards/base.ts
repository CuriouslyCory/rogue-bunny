/**
 * BaseHazard: shared plumbing for the Hazard implementations.
 *
 * `object3d` is a Group at the world origin (the manager parents it under run.entityRoot);
 * `body` holds the model at (x, z) with yaw `yaw`; decals are added in world coordinates.
 * A green ring under the Hazard shows when it is small enough to absorb.
 *
 * Health (docs/design.md, "Health and damage"): a subclass whose tuning has a `HealthTuning` calls
 * `initHealth` in its constructor; the Hazard then has `health` and its weak point (`weakArcs`, one
 * or more arcs of its body off its facing `yaw`), is Broken rather than absorbed, and gets a floor
 * ring round its body ("Reading it at a glance"): the weak-point arcs in DECAL_COLORS.weakPoint (a
 * colour used for nothing else), brighter while the Bunny's Dash is lined up on them
 * (`dashLinedUp`), and the dangerous side in the danger red; while it is stunned the whole ring is
 * the weak-point colour. `makeElite` raises an ordinary Hazard to an Elite (toughness 2, more scrap).
 */
import { Group, type Object3D } from 'three';
import { DIRECTOR, rankedHealth, tierValue, type HealthTuning, type PerTier } from '../data/hazards';
import type { WeakArc } from '../data/massHealth';
import { tierProgress } from '../data/tiers';
import type { Run } from '../game/run';
import { createModel } from '../world/models';
import { bunnyCanAbsorb, moveCircle } from './common';
import { DECAL_COLORS, ringDecal, sectorDecal, type Decal } from './decals';
import { dangerArcs, HazardHealth, healthDashes, massSize, onWeakPoint, widenArcs } from './health';
import { playAbsorbFx } from './fx';
import type { Hazard, HazardDef, HazardShape } from './index';
import { HAZARD_MODEL_SIZES, type HazardModelId } from './models';
import { dashLinedUp } from './readout';
import { isStunned } from './status';

/** The weak-point ring: inner and outer radius (× the body radius), its opacities, and how much wider the arc grows when the Dash is lined up. */
const WEAK_RING = { inner: 1.04, outer: 1.2, weak: 0.3, linedUp: 1, danger: 0.3, stunned: 0.55, linedUpScale: 1.1 } as const;

/** A Hazard's floor ring: the weak-point arcs, the dangerous side and the whole ring (while stunned). */
interface WeakRing {
  readonly weak: readonly Decal[];
  readonly danger: readonly Decal[];
  readonly full: Decal;
}

export abstract class BaseHazard implements Hazard {
  readonly object3d = new Group();
  readonly body = new Group();
  readonly model: Object3D;
  shape: HazardShape;
  dead = false;
  /** Facing (radians about +Y); 0 faces +Z. */
  yaw = 0;
  /** Seconds alive. */
  time = 0;
  /** Status timers (s): written and counted down only by HazardStatus (run.hazards.status, ./status.ts). */
  readonly stunnedFor: number = 0;
  readonly cloggedFor: number = 0;
  readonly groundedFor: number = 0;
  readonly ignoresBunnyFor: number = 0;
  readonly slowedFor: number = 0;
  readonly slowFactor: number = 1;

  /** Seconds the Hazard backs off after landing a hit, so it can't pin the Bunny against a wall. */
  recoilFor = 0;
  /** Height used for collision while backing off (furniture it can drive under). */
  protected recoilHeight = 20;

  get stunned(): boolean {
    return isStunned(this);
  }

  /** Keep calling tick() while stunned (bosses run their own stunned phase); others freeze. */
  protected get ticksWhileStunned(): boolean {
    return false;
  }

  /** Height this Hazard collides at when pushed back (by an Amassing Tumble, or while recoiling). */
  get collisionHeight(): number {
    return this.recoilHeight;
  }

  /** Shake amplitude (world units) while Amass strains at it without moving it (0 = still). */
  tension = 0;

  protected readonly decals: Decal[] = [];
  private readonly absorbMarker: Decal;
  /** Built on the first sync once the subclass has set its health and weak point (null: none); rebuilt when the Bunny's `weakPointWiden` changes. */
  private weakRing: WeakRing | null | undefined;
  private weakRingWiden = 0;

  /** Gone Rogue health (`initHealth`); none: the inherited absorb rule. */
  health?: HazardHealth;
  /** Raised to an Elite (`makeElite`). */
  elite = false;
  private healthTuning?: HealthTuning;

  /** Its weak point (`Hazard.weakArcs`): the arcs of its body off its facing a Dash damages; undefined without health. */
  get weakArcs(): readonly WeakArc[] | undefined {
    return this.health ? this.healthTuning?.weakArcs : undefined;
  }

  constructor(
    readonly id: number,
    readonly def: HazardDef,
    public x: number,
    public z: number,
    public size: number,
    modelId: HazardModelId,
  ) {
    this.shape = { kind: 'circle', radius: size };
    this.model = createModel(modelId, { ...HAZARD_MODEL_SIZES[modelId] });
    this.body.add(this.model);
    this.object3d.add(this.body);
    this.absorbMarker = this.addDecal(ringDecal(1, 1.12, DECAL_COLORS.absorbable, 0.8));
    this.absorbMarker.visible = false;
  }

  /**
   * Gives the Hazard health from its tuning (none: the inherited absorb rule), set from `size`
   * (default: its absorb size). `absorbable`: still absorbed at its absorb size (a boss's outgrow path).
   */
  protected initHealth(cfg: HealthTuning | undefined, absorbable = false, size = this.size): void {
    if (!cfg) return;
    this.healthTuning = cfg;
    // Health follows the body's mass (`bulk`: a flat Roomba's is less than a ball its size).
    this.health = new HazardHealth(massSize(size, cfg.bulk), { toughness: cfg.toughness, maxHits: cfg.maxHits, absorbable, scrapPieces: cfg.scrapPieces });
  }

  /**
   * Raises an ordinary Hazard with health to an Elite (docs/design.md: toughness 2, 12 scrap
   * pieces), before it has taken damage. Bosses and Hazards without health stay as they are.
   * Returns true if it is now an Elite.
   */
  makeElite(): boolean {
    const cfg = this.healthTuning;
    if (!cfg || !this.health || this.def.boss || this.health.damage > 0) return this.elite;
    this.healthTuning = rankedHealth(cfg.weakArcs, 'elite', cfg.bulk);
    this.health = new HazardHealth(this.health.size, { ...this.health.opts, toughness: this.healthTuning.toughness, maxHits: this.healthTuning.maxHits, scrapPieces: this.healthTuning.scrapPieces });
    this.elite = true;
    return true;
  }

  /** Per-tick behaviour. */
  protected abstract tick(dt: number, run: Run): void;

  update(dt: number, run: Run): void {
    this.time += dt;
    if (this.recoilFor > 0) {
      this.recoilFor -= dt;
      this.backOff(dt, run);
    } else if (!this.stunned || this.ticksWhileStunned) this.tick(dt, run);
    this.sync(run);
  }

  /** Drives straight away from the Bunny (used while recoiling after a hit). */
  protected backOff(dt: number, run: Run): void {
    const b = run.bunny;
    const dx = this.x - b.x;
    const dz = this.z - b.z;
    const d = Math.hypot(dx, dz) || 1;
    // At least 30 cm/s (in the Area's unit), else two Hazard sizes per second.
    const step = Math.max(30 / run.unit, this.size * 2) * dt;
    const m = moveCircle(run.house, this.x, this.z, this.size, this.recoilHeight, (dx / d) * step, (dz / d) * step);
    this.x = m.x;
    this.z = m.z;
  }

  /** True if the Bunny centred at (x, z) is on its weak point (`weakArcs` off its facing); the HazardManager also treats a stunned Hazard's whole body as one. */
  inWeakPoint(x: number, z: number, widen = 0): boolean {
    const arcs = this.weakArcs;
    return arcs !== undefined && onWeakPoint(this.x, this.z, this.yaw, arcs, x, z, widen);
  }

  /** Called after tick: syncs the model transform and the absorbable marker. */
  protected sync(run: Run): void {
    const t = this.tension;
    this.body.position.set(this.x + (t > 0 ? t * Math.sin(this.time * 53 + this.id) : 0), 0, this.z + (t > 0 ? t * Math.cos(this.time * 61 + this.id) : 0));
    this.body.rotation.y = this.yaw;
    this.body.rotation.z = this.stunned ? Math.sin(this.time * 30) * 0.08 : 0;
    // Green ring: absorbable (never a Hazard with health, bar a boss's outgrow path), or one an
    // Amass in progress swallows on contact (with health: down to its last pip; without: small enough).
    const hp = this.health;
    const b = run.bunny;
    const swallow = !this.def.boss && b.amassing && (hp ? healthDashes(b.radius, hp) === 1 : this.size <= b.amassSwallowSize);
    const absorbable = ((!hp || hp.opts.absorbable) && bunnyCanAbsorb(run, this.size)) || swallow;
    this.absorbMarker.visible = absorbable;
    if (absorbable) {
      const r = this.markerRadius();
      this.absorbMarker.root.scale.set(r, 1, r);
      this.absorbMarker.place(this.x, this.z);
      this.absorbMarker.pulse(this.time, 0.2);
    }
    this.syncWeakRing(run);
  }

  /** The weak-point ring (see the file header): built once, placed and lit every sync. */
  private syncWeakRing(run: Run): void {
    const widen = run.bunny.weakPointWiden;
    if (this.weakRing && widen !== this.weakRingWiden) {
      // Thumbtack taken: the arcs on the ring widen with the rule.
      const old = [...this.weakRing.weak, ...this.weakRing.danger, this.weakRing.full];
      for (const d of old) d.dispose();
      this.decals.splice(0, this.decals.length, ...this.decals.filter((d) => !old.includes(d)));
      this.weakRing = undefined;
    }
    if (this.weakRing === undefined) {
      const arcs = this.weakArcs;
      this.weakRingWiden = widen;
      this.weakRing = arcs === undefined ? null : this.buildWeakRing(widenArcs(arcs, widen));
    }
    const ring = this.weakRing;
    if (!ring) return;
    const r = this.markerRadius() / 1.15;
    const stunned = this.stunned;
    ring.full.visible = stunned;
    for (const d of ring.weak) d.visible = !stunned;
    for (const d of ring.danger) d.visible = !stunned;
    const lit = dashLinedUp(run, this);
    // Lined up: the arcs go fully opaque and a little wider.
    const litR = lit ? r * WEAK_RING.linedUpScale : r;
    if (stunned) {
      this.placeRing(ring.full, litR);
      ring.full.setOpacity(lit ? WEAK_RING.linedUp : WEAK_RING.stunned);
    } else {
      for (const d of ring.weak) {
        this.placeRing(d, litR);
        d.setOpacity(lit ? WEAK_RING.linedUp : WEAK_RING.weak);
      }
      for (const d of ring.danger) this.placeRing(d, r);
    }
  }

  private placeRing(d: Decal, r: number): void {
    d.root.scale.set(r, 1, r);
    d.place(this.x, this.z, this.yaw);
  }

  private buildWeakRing(arcs: readonly WeakArc[]): WeakRing {
    const { inner, outer } = WEAK_RING;
    // Each arc is a sector centred on local +Z, turned to its centre off the facing.
    const sector = (arc: WeakArc, color: string, opacity: number): Decal => {
      const d = this.addDecal(sectorDecal(inner, outer, Math.min(Math.PI * 2, arc.half * 2), color, opacity));
      d.mesh.rotation.y = arc.centre;
      return d;
    };
    const weak = arcs.filter((a) => a.half > 0).map((a) => sector(a, DECAL_COLORS.weakPoint, WEAK_RING.weak));
    const danger = dangerArcs(arcs).map((a) => sector(a, DECAL_COLORS.danger, WEAK_RING.danger));
    const full = this.addDecal(ringDecal(inner, outer, DECAL_COLORS.weakPoint, WEAK_RING.stunned, 48));
    full.visible = false;
    return { weak, danger, full };
  }

  protected markerRadius(): number {
    return this.shape.kind === 'circle' ? this.shape.radius * 1.15 : Math.max(this.shape.halfW, this.shape.halfD) * 1.15;
  }

  protected addDecal<T extends Decal>(d: T): T {
    this.decals.push(d);
    this.object3d.add(d.root);
    return d;
  }

  /** Spins a named model node (GLB or procedural) about a local axis (Y by default). */
  protected spin(name: string, radians: number, axis: 'x' | 'y' | 'z' = 'y'): void {
    const node = this.model.getObjectByName(name);
    if (node) node.rotation[axis] += radians;
  }

  /** Speed for the current Tier, ramped up within the Tier and scaled by the Difficulty. */
  protected tierSpeed(run: Run, speeds: PerTier): number {
    const [a, b] = DIRECTOR.speedRamp;
    return this.speed(run, tierValue(speeds, run.tier) * (a + (b - a) * tierProgress(run.bunny.realRadius)));
  }

  /** A movement speed (world units/s: cm/s up to the City) scaled by the Run's Difficulty (faster on Arcade and Hardcore). */
  protected speed(run: Run, cmPerSec: number): number {
    return cmPerSec * run.difficulty.hazardSpeed;
  }

  /** An attack wind-up or cooldown (s) scaled by the Run's Difficulty (shorter on Arcade and Hardcore). */
  protected attackTime(run: Run, seconds: number): number {
    return seconds * run.difficulty.attackTiming;
  }

  protected emitTelegraph(run: Run, attack: string, duration: number): void {
    run.events.emit('hazardTelegraph', { hazardId: this.id, defId: this.def.id, attack, duration });
  }

  onAbsorbed(run: Run): void {
    playAbsorbFx(run, this.body);
  }

  dispose(): void {
    for (const d of this.decals) d.dispose();
    this.decals.length = 0;
  }
}
