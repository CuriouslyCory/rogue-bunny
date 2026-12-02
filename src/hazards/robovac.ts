/**
 * Area bosses. Robo-Vac 9000 (house, Tier 5): arrives with an intro, hunts the Bunny with mild
 * suction, telegraphs charges with a red lane on the floor, and summons mini Roombas. A charge
 * that ends in a wall stuns it: ramming it while stunned lands a hit (and knocks absorbable parts
 * loose); its last hit (`maxHits`, AREA_BOSSES.hits) breaks it and the Bunny absorbs it. A Bunny
 * that grows to size / absorbRatio absorbs it on contact instead. Either clears the house: the
 * front door opens and the Run continues in the neighborhood.
 *
 * Street Sweeper (neighborhood, Tier 7): the same state machine with STREET_SWEEPER tuning. Its
 * charges are stunned by houses, trees and the hedge, it summons mini mowers, and absorbing it
 * opens the road barrier to the city.
 *
 * Garbage Truck (city, Tier 9, GARBAGE_TRUCK): its compactor sucks the Bunny in while it hunts,
 * buildings and the concrete barrier stun its charges, and it summons mini scrubbers. Absorbing
 * it opens the highway on-ramp to the region.
 *
 * The Incinerator (region, Tier 11, INCINERATOR): rail-mounted waste plant. Its feed conveyor sucks
 * the Bunny in while it hunts, towns and the map edge stun its charges, it summons mini compactors,
 * and its chimney fires ash volleys (`BossTuning.ash`): an amber lane locks on the target, then a
 * burst of ash pellets flies along it; a hit deals damage and sheds mass (`shedMass`). The volley
 * aims through `aimTarget` (the Decoy pops it, `lure.shot`; nothing while the Bunny is hidden),
 * only starts on screen, and an Amassing Tumble takes 30% less (its damage filter).
 * Absorbing it opens the motorway west to the continent.
 *
 * The Ice Sheet (continent, Tier 13, ICE_SHEET) is a subclass in iceSheet.ts: only a charge into a
 * mountain range stuns it (`crashStuns`), it bulldozes instead of sucking, and it calves icebergs
 * (`summon`, `scatterParts`, `onCrashStun`) instead of summoning minis.
 *
 * The Orbital Sweeper (globe, Tier 15, ORBITAL_SWEEPER) is a subclass in orbitalSweeper.ts: only a
 * charge into the Moon stuns it (`chargeBlocked`, `crashStuns`), its capture net pulls at the front
 * instead of radial suction, its twin lasers are the `ash` volley in red, and it summons a Kessler
 * swarm of mini sweepers.
 *
 * The Sun (solar system, Tier 17, THE_SUN) is a subclass in theSun.ts: only a charge into a giant
 * planet the Bunny can't absorb yet stuns it (an eclipse), its solar wind pushes instead of
 * sucking, its flare volleys are the `ash` volley in orange, and its hits knock prominences loose.
 *
 * Sagittarius A* (galaxy, Tier 19, SAGITTARIUS_A) is a subclass in sagittariusA.ts: no crash stuns
 * it; its pull swallows Debris, and two star clusters swallowed within a few seconds stun it
 * (indigestion, `crashStun`). Its volley is a relativistic jet, its hits knock jets loose, and its pull
 * bends the camera.
 *
 * Every boss with onDefeat 'openExit' calls `run.clearArea()`: the exit opens, or in the last
 * Area (the Universe) the Run is won (bossDefeated → victory → runEnded 'victory').
 *
 * Abilities (src/abilities): bosses hunt and telegraph at Lint's Decoy while it is within
 * `chargeTrigger` (aimTarget) and their suction drags it in.
 *
 * Stuns: every stun (a wall crash, indigestion, Cactus Spine, an Ability) goes through
 * run.hazards.status (./status.ts), which owns the stun timer, the Hit ledger (one Hit per stun,
 * the cut to HIT_STUN after a Hit, the Ability limit) and `bossStunned`. `state` reads 'stunned'
 * while that timer runs; `onStunned` drops any telegraph or charge so the boss recovers after it.
 */
import type { Rng } from '../core/rng';
import { BOSS_UNSTICK, bossHits, bossPace, GARBAGE_TRUCK, HAZARD_RECOIL, INCINERATOR, ROBOVAC_9000, STREET_SWEEPER, type AshTuning, type BossTuning } from '../data/hazards';
import type { Run } from '../game/run';
import { onScreen } from '../systems/camera';
import { BaseHazard } from './base';
import { maxSpeedFor } from '../systems/movement';
import { absorbRadiusFor, activeLure, aimTarget, applySuction, bunnySheltered, hazardFloorFree, hitBunny, knockbackCm, moveCircle, pullLure, randomIn, separateFromBunny, suctionFalloff, suctionReachFor, turnTowards, yawOf } from './common';
import { DECAL_COLORS, laneDecal, ringDecal } from './decals';
import { HazardManager, hazardRegistry, type HazardDef } from './index';
import { projectileMaterial, Volley, type Projectile } from './projectiles';
import { scatterDebris } from './shed';
import type { BossWinPath } from './events';
import { hittable, stunCause, type AbilityStunCause, type StunCause } from './status';

/** The ash volley's phase: waiting, amber lane locked on the target, pellets leaving the chimney. */
export type AshState = 'idle' | 'telegraph' | 'firing';

export type BossState = 'intro' | 'hunt' | 'telegraph' | 'charge' | 'stunned' | 'recover';

/** What stunned the boss last (see StunCause in ./status.ts). */
export type BossStunCause = StunCause;
export type { AbilityStunCause };

/** The state machine's phase; 'stunned' is only ever read (the status module's stun timer). */
type BossPhase = Exclude<BossState, 'stunned'>;

/**
 * Seconds after a landed hit during which the boss deals no contact damage (it stays stunned 0.6 s,
 * then recovers next to a Bunny that is still bouncing off it).
 */
export const BOSS_HIT_GRACE = 1.6;

export class RoboVac9000 extends BaseHazard {
  private phase: BossPhase = 'intro';
  /** Seconds left of the current phase (frozen while stunned). */
  private timer: number;
  private chargeDirX = 0;
  private chargeDirZ = 1;
  private charged = 0;
  private summonTimer: number;
  /** Seconds it has hunted while pressing into an obstacle, and of its detour left (BOSS_UNSTICK). */
  private stuckFor = 0;
  private detour = 0;
  private detourYaw = 0;
  /** Hits landed so far; `maxHits` break it (AREA_BOSSES.hits). */
  hits = 0;
  readonly maxHits: number;
  /** Its last Hit landed (the inherited Hit ledger): the absorb that follows is the break path. */
  private brokenByHits = false;
  /** Seconds after a hit during which touching it does no damage (BOSS_HIT_GRACE). */
  hitGrace = 0;
  /**
   * Extra effect of the hit landed during the current stun (Amass sets it when a charge crashes
   * into its core): the stun lasts `hold` more seconds after the hit and `pieces` more parts fall
   * off. Cleared whenever a new stun starts.
   */
  hitBonus: { hold: number; pieces: number } | null = null;
  readonly minis = new Set<number>();
  private readonly lane;
  private readonly stunRing;
  /** Ash volley (bosses with `cfg.ash`): phase, timers, locked aim and pellets in flight. */
  ashState: AshState = 'idle';
  private ashTimer = 0;
  private ashLeft = 0;
  /** Locked volley direction (yaw) and launch point. */
  ashYaw = 0;
  private ashX = 0;
  private ashZ = 0;
  private readonly ashVolley: Volley | null = null;
  private readonly ashLane;

  constructor(
    id: number,
    def: HazardDef,
    x: number,
    z: number,
    protected readonly rng: Rng,
    readonly cfg: BossTuning = ROBOVAC_9000,
  ) {
    super(id, def, x, z, cfg.size, cfg.modelId);
    this.maxHits = bossHits(def.id);
    if (cfg.health) {
      // Gone Rogue health (the House's boss): replaces `hits` / `maxHits`; still absorbable at its absorb size.
      this.initHealth(cfg.health, true);
      this.recoilHeight = this.clearance;
    }
    // Full-size model scale; `body` carries any change of `size` on top of it (see sync).
    this.model.scale.setScalar(cfg.size / cfg.modelSize);
    this.timer = cfg.introTime;
    this.summonTimer = cfg.summonInterval * 0.6;
    this.shape = { kind: 'circle', radius: cfg.contactRadius };
    this.lane = this.addDecal(laneDecal(cfg.chargeDistance, cfg.contactRadius * 2, DECAL_COLORS.danger, 0.4));
    this.lane.visible = false;
    this.stunRing = this.addDecal(ringDecal(1, 1.18, DECAL_COLORS.warn, 0.7));
    this.stunRing.visible = false;
    const ash = cfg.ash;
    this.ashLane = this.addDecal(laneDecal(1, (ash?.radius ?? 1) * 4, ash?.laneColor ?? DECAL_COLORS.warn, 0.45));
    this.ashLane.visible = false;
    if (ash) {
      this.ashVolley = new Volley(this.object3d, projectileMaterial(ash.color ?? '#3a3836', ash.glow ?? '#ff6a1a', 1));
      this.ashTimer = ash.interval;
    }
  }

  /** Ash pellets in flight (empty for bosses without `cfg.ash`). */
  get ash(): readonly Projectile[] {
    return this.ashVolley?.items ?? [];
  }

  /** Movement and volley speeds also scale with the Bunny's size below the boss's `paceTier` (bossPace). */
  protected override speed(run: Run, cmPerSec: number): number {
    return super.speed(run, cmPerSec) * bossPace(this.def.id, run.bunny.realRadius);
  }

  /** Visual + contact scale relative to full size. */
  get scale(): number {
    return this.size / this.cfg.size;
  }

  /** The state machine's phase, or 'stunned' while the stun timer runs. */
  get state(): BossState {
    return this.stunned ? 'stunned' : this.phase;
  }

  /** Sets the phase (tests, debug); a running stun still reads 'stunned' until it ends. */
  set state(phase: BossPhase) {
    this.phase = phase;
  }

  /** Cause of the current / last stun. */
  get stunCause(): BossStunCause | null {
    return stunCause(this);
  }

  protected override get ticksWhileStunned(): boolean {
    return true;
  }

  absorbRadius(run: Run): number {
    return absorbRadiusFor(this.size, run.bunny.stats.get('absorbRatio'));
  }

  protected tick(dt: number, run: Run): void {
    const c = this.cfg;
    const b = run.bunny;
    const radius = c.contactRadius * this.scale;
    const dx = b.x - this.x;
    const dz = b.z - this.z;
    const dist = Math.hypot(dx, dz);
    this.hitGrace = Math.max(0, this.hitGrace - dt);
    this.spin('brush_l', dt * c.brushSpin);
    this.spin('brush_r', -dt * c.brushSpin);

    // Stunned: it wobbles in place; its phase (set by onStunned) waits for the stun to end.
    if (this.stunned) this.yaw += Math.sin(this.time * 40) * 0.02;
    else this.timer -= dt;
    switch (this.stunned ? null : this.phase) {
      case 'intro': {
        const t = aimTarget(run, this.x, this.z, c.chargeTrigger);
        if (t) this.yaw = turnTowards(this.yaw, yawOf(t.x - this.x, t.z - this.z), c.turnRate * dt);
        if (this.timer <= 0) {
          // First summon comes sooner than the rest (the constructor has no Run for the Difficulty).
          this.summonTimer = this.attackTime(run, c.summonInterval * 0.6);
          this.enter('hunt', randomIn(this.rng, c.huntTime));
        }
        break;
      }
      case 'hunt': {
        // Aim at the Decoy when it is close, else the Bunny; hidden Bunny (Dust Cloud): wander.
        const t = aimTarget(run, this.x, this.z, c.chargeTrigger);
        if (this.detour > 0) {
          this.detour -= dt;
          this.yaw = turnTowards(this.yaw, this.detourYaw, c.turnRate * 2 * dt);
        } else if (t) this.yaw = turnTowards(this.yaw, yawOf(t.x - this.x, t.z - this.z), c.turnRate * dt);
        else this.yaw += Math.sin(this.time * 0.7) * dt;
        this.unstick(run, dt, this.speed(run, c.huntSpeed) * dt, radius);
        if (!bunnySheltered(run, c.height)) {
          const reach = radius + suctionReachFor(c.suctionReach, b.stats.get('suctionMultiplier'));
          applySuction(run, this.x, this.z, c.suctionStrength, suctionFalloff(dist - b.radius, radius, reach), dt, this.size);
        }
        const lure = activeLure(run);
        if (lure) {
          // The intake drags the Decoy in too (touching it clogs the boss).
          const ld = Math.hypot(lure.x - this.x, lure.z - this.z) - lure.radius;
          const falloff = suctionFalloff(ld, radius, radius + c.suctionReach);
          if (falloff > 0) pullLure(run, this.x, this.z, maxSpeedFor(b) * c.suctionStrength * falloff, dt);
        }
        this.summonTimer -= dt;
        if (this.summonTimer <= 0) {
          this.summonTimer = this.attackTime(run, c.summonInterval);
          this.summon(run);
        }
        if (this.timer <= 0 && t && Math.hypot(t.x - this.x, t.z - this.z) < c.chargeTrigger && onScreen(run, this.x, this.z)) {
          this.enter('telegraph', this.attackTime(run, c.telegraph));
          this.yaw = yawOf(t.x - this.x, t.z - this.z);
          this.chargeDirX = Math.sin(this.yaw);
          this.chargeDirZ = Math.cos(this.yaw);
          this.lane.visible = true;
          this.emitTelegraph(run, 'charge', this.timer);
        }
        break;
      }
      case 'telegraph':
        this.lane.place(this.x, this.z, this.yaw);
        this.lane.root.scale.set(this.scale, 1, 1);
        this.lane.pulse(this.time, 1 - this.timer / this.attackTime(run, c.telegraph));
        if (this.timer <= 0) {
          this.enter('charge', 99);
          this.charged = 0;
        }
        break;
      case 'charge': {
        const step = this.speed(run, c.chargeSpeed) * dt;
        const m = this.drive(run, step, radius, this.chargeDirX, this.chargeDirZ);
        this.charged += step;
        this.lane.setOpacity(0.25);
        // Something that isn't map geometry may also end the charge (the Orbital Sweeper's Moon).
        if (!m.hit && this.chargeBlocked(run, radius)) m.hit = true;
        if (m.hit && this.crashStuns(run, radius)) {
          this.crashStun(run, 'wall');
        } else if (m.hit || this.charged >= c.chargeDistance) {
          // Ran out of charge, or crashed into something that doesn't stun it: it just stops.
          this.lane.visible = false;
          this.enter('recover', c.recover);
        }
        break;
      }
      case 'recover':
        if (this.timer <= 0) this.enter('hunt', randomIn(this.rng, c.huntTime));
        break;
    }

    if (c.ash) this.updateAsh(dt, run, c.ash);

    this.stunRing.visible = this.state === 'stunned';
    if (this.stunRing.visible) {
      this.stunRing.place(this.x, this.z);
      this.stunRing.root.scale.set(radius * 1.1, 1, radius * 1.1);
      this.stunRing.pulse(this.time, 0.5);
    }
  }

  /** Chimney position on the floor plane (`originOffset` × size along the facing). */
  private ashOrigin(a: AshTuning): { x: number; z: number } {
    const o = this.size * a.originOffset;
    return { x: this.x + Math.sin(this.yaw) * o, z: this.z + Math.cos(this.yaw) * o };
  }

  /**
   * Ash volley: every `interval` s while hunting or recovering on screen it locks a lane from the
   * chimney at its aim target, then fires `count` pellets along it. Pellets in the air keep flying.
   */
  private updateAsh(dt: number, run: Run, a: AshTuning): void {
    // A stun, or losing sight of the Bunny (Dust Cloud), cancels a volley that hasn't fired yet.
    if (this.ashState === 'telegraph' && (this.state === 'stunned' || !aimTarget(run, this.x, this.z, a.range))) {
      this.ashState = 'idle';
      this.ashTimer = this.attackTime(run, a.interval) * 0.5;
    }
    this.ashTimer -= dt;
    if (this.ashState === 'idle') {
      if (this.ashTimer <= 0 && (this.state === 'hunt' || this.state === 'recover')) {
        const o = this.ashOrigin(a);
        const t = aimTarget(run, o.x, o.z, a.range);
        if (t && Math.hypot(t.x - o.x, t.z - o.z) < a.range + t.radius && onScreen(run, this.x, this.z)) {
          this.ashState = 'telegraph';
          this.ashTimer = this.attackTime(run, a.telegraph);
          this.ashYaw = yawOf(t.x - o.x, t.z - o.z);
          this.emitTelegraph(run, 'ash', this.ashTimer);
        } else {
          this.ashTimer = 0.5;
        }
      }
    } else if (this.ashState === 'telegraph') {
      if (this.ashTimer <= 0) {
        this.ashState = 'firing';
        this.ashLeft = a.count;
        this.ashTimer = 0;
      }
    } else if (this.ashTimer <= 0) {
      const o = this.ashOrigin(a);
      const yaw = this.ashYaw + this.rng.range(-a.spread, a.spread);
      this.ashVolley!.fire(o.x, o.z, yaw, this.speed(run, a.speed), a.range, a.radius);
      this.ashLeft--;
      this.ashTimer = a.gap;
      if (this.ashLeft <= 0) {
        this.ashState = 'idle';
        this.ashTimer = this.attackTime(run, a.interval);
      }
    }
    if (this.ashState !== 'idle') {
      // The lane stays locked where the volley was aimed; the launch point follows the chimney.
      const o = this.ashOrigin(a);
      this.ashX = o.x;
      this.ashZ = o.z;
    }
    this.ashLane.visible = this.ashState === 'telegraph';
    if (this.ashLane.visible) {
      this.ashLane.place(this.ashX, this.ashZ, this.ashYaw);
      this.ashLane.root.scale.set(1, 1, a.range);
      this.ashLane.pulse(this.time, 1 - this.ashTimer / this.attackTime(run, a.telegraph));
    }
    this.ashVolley!.update(dt, run, this, { radius: a.radius, height: this.cfg.height * this.scale, blockHeight: this.cfg.height }, (p) => {
      // Mass is health: the hit itself sheds (hitBunny).
      hitBunny(run, p.x, p.z, { size: this.size, damage: a.damage, source: this.def.id, knockbackCm: a.knockbackCm, knockbackRadii: a.knockbackRadii, dirX: p.vx, dirZ: p.vz });
    });
  }

  /** Stuns it for `stunTime` as a crash does (a charge into a wall, or Sagittarius A*'s indigestion). */
  protected crashStun(run: Run, cause: 'wall' | 'indigestion'): void {
    // The crash's own effects come first, so `bossStunned` listeners see them.
    if (cause === 'wall') this.onCrashStun(run);
    run.hazards.status.stun(this, this.cfg.stunTime, cause);
  }

  /** An Ability stun (shorthand for run.hazards.status.stun, which applies the Ability limit). */
  abilityStun(run: Run, seconds: number, cause: AbilityStunCause): boolean {
    return run.hazards.status.stun(this, seconds, cause);
  }

  /**
   * Any stun (HazardStatus.stun): drops a telegraph or charge and clears the last Hit's bonus;
   * the boss recovers once the stun ends.
   */
  onStunned(_cause: StunCause, _seconds: number): void {
    this.lane.visible = false;
    this.hitBonus = null;
    this.enter('recover', this.cfg.recover);
  }

  /** True while ramming it lands a hit: stunned, and no hit landed in this stun yet. */
  get hittable(): boolean {
    return hittable(this);
  }

  /** True mid-charge: running into an Amassing Tumble then stuns it like a wall. */
  get charging(): boolean {
    return this.state === 'charge';
  }

  /**
   * A charge just crashed into something (walls, furniture, the map edge): does it stun? Every
   * obstacle does by default; the Ice Sheet only yields to mountain ranges.
   */
  protected crashStuns(_run: Run, _radius: number): boolean {
    return true;
  }

  /**
   * Checked every charge step that didn't hit map geometry: true ends the charge as a crash (then
   * `crashStuns` decides about the stun). Nothing by default; the Orbital Sweeper runs into the Moon.
   */
  protected chargeBlocked(_run: Run, _radius: number): boolean {
    return false;
  }

  /** Called right after a crash stun (the Ice Sheet calves icebergs). */
  protected onCrashStun(_run: Run): void {}

  /** Scatters the absorbable parts a hit knocks loose (the closest-sized Debris valid at the Bunny's Tier). */
  protected scatterParts(run: Run, count: number, size: number, inner: number, outer: number): void {
    scatterDebris(run, this.rng, this.x, this.z, count, size, inner, outer);
  }

  private enter(phase: BossPhase, time: number): void {
    this.phase = phase;
    this.timer = time;
  }

  /** Hunting drive that backs off after pressing into an obstacle for a while (BOSS_UNSTICK). */
  private unstick(run: Run, dt: number, step: number, radius: number): void {
    const x0 = this.x;
    const z0 = this.z;
    const m = this.drive(run, step, radius);
    const u = BOSS_UNSTICK;
    if (this.detour <= 0 && m.hit && Math.hypot(this.x - x0, this.z - z0) < step * u.progress) this.stuckFor += dt;
    else this.stuckFor = Math.max(0, this.stuckFor - dt);
    if (this.stuckFor < u.afterSeconds) return;
    this.stuckFor = 0;
    this.detour = randomIn(this.rng, u.detourSeconds);
    this.detourYaw = this.yaw + Math.PI + this.rng.range(-Math.PI / 4, Math.PI / 4);
    // No charge from the middle of a detour.
    this.timer = Math.max(this.timer, this.detour);
  }

  /**
   * Height it collides with furniture at in every move (driving, backing off, being pushed apart
   * from the Bunny): `driveClearance` if set, so nothing moves it under furniture it would not
   * drive under, else its body height.
   */
  private get clearance(): number {
    return this.cfg.driveClearance ?? this.cfg.height;
  }

  private drive(run: Run, step: number, radius: number, dirX = Math.sin(this.yaw), dirZ = Math.cos(this.yaw)) {
    const m = moveCircle(run.house, this.x, this.z, radius, this.clearance, dirX * step, dirZ * step);
    this.x = m.x;
    this.z = m.z;
    return m;
  }

  /** Summons `summonCount` minis (up to `maxMinis` alive) around the boss; nothing without a `miniId`. */
  protected summon(run: Run): void {
    const c = this.cfg;
    const miniId = c.miniId;
    if (!miniId) return;
    for (const id of [...this.minis]) if (!run.hazards.hazards.some((h) => h.id === id && !h.dead)) this.minis.delete(id);
    const fp = HazardManager.footprint(miniId);
    for (let n = 0; n < c.summonCount && this.minis.size < c.maxMinis; n++) {
      for (let tries = 0; tries < 8; tries++) {
        const a = this.rng.range(0, Math.PI * 2);
        const d = c.contactRadius * this.scale + fp.radius + 9 / run.unit;
        const x = this.x + Math.cos(a) * d;
        const z = this.z + Math.sin(a) * d;
        if (!hazardFloorFree(run.house, x, z, fp.radius, fp.height)) continue;
        this.minis.add(run.hazards.spawn(miniId, x, z).id);
        break;
      }
    }
  }

  protected override sync(run: Run): void {
    this.shape = { kind: 'circle', radius: this.cfg.contactRadius * this.scale };
    this.body.scale.setScalar(this.scale);
    super.sync(run);
  }

  separate(run: Run): void {
    separateFromBunny(run, this, this.cfg.contactRadius * this.scale, this.clearance);
  }

  /** A Dash into its weak point landed: a stun is cut short (one Hit per stun, as before) and the Bunny gets away. */
  onDamaged(run: Run, _damage: number): void {
    const bonus = this.hitBonus;
    run.hazards.status.landHit(this, bonus?.hold ?? 0);
    this.hitGrace = BOSS_HIT_GRACE + (bonus?.hold ?? 0);
  }

  /** Its health ran out: Broken (the HazardManager dropped its scrap). */
  onBroken(run: Run): void {
    this.defeated(run, 'broken');
  }

  onContact(run: Run): void {
    const c = this.cfg;
    const b = run.bunny;
    if (bunnySheltered(run, c.height)) return;
    const radius = c.contactRadius * this.scale;
    if (this.stunned && this.health) {
      separateFromBunny(run, this, radius, this.clearance);
      return;
    }
    if (this.stunned) {
      const bonus = this.hitBonus;
      // A Hit lands once per stun; the stun is then cut to HIT_STUN (+ the bonus hold).
      if (run.hazards.status.landHit(this, bonus?.hold ?? 0)) {
        this.hits++;
        // Parts knocked loose: absorbable Debris around the boss.
        this.scatterParts(run, c.hitPieces + (bonus?.pieces ?? 0), b.radius * 0.45, radius + b.radius, radius + b.radius * 4);
        run.events.emit('bossHit', { hazardId: this.id, hits: this.hits, maxHits: this.maxHits });
        if (this.hits >= this.maxHits) {
          // Broken: the Bunny absorbs what is left of it, whatever its size.
          this.brokenByHits = true;
          run.hazards.absorb(this);
          return;
        }
        // The Bunny that landed it gets away: no contact damage while it recovers.
        this.hitGrace = BOSS_HIT_GRACE + (bonus?.hold ?? 0);
      }
      knockbackCm(b, b.x - this.x, b.z - this.z, b.radius * 2);
      separateFromBunny(run, this, radius, this.clearance);
      return;
    }
    if (this.hitGrace > 0) {
      separateFromBunny(run, this, radius, this.clearance);
      return;
    }
    const knock = this.state === 'charge' ? 1.5 : 1;
    // Mass is health: the hit itself sheds (hitBunny). Hearts no longer end a pin against a wall,
    // so after a landed hit the boss backs off for a moment (as the Roomba does).
    if (hitBunny(run, this.x, this.z, { size: this.size, damage: c.damage, source: this.def.id, knockbackCm: c.knockbackCm * knock, knockbackRadii: c.knockbackRadii * knock }) && this.health) this.recoilFor = c.hitRecoil ?? HAZARD_RECOIL;
    separateFromBunny(run, this, radius, this.clearance);
  }

  override dispose(): void {
    this.ashVolley?.clear();
    super.dispose();
  }

  override onAbsorbed(run: Run): void {
    super.onAbsorbed(run);
    // The inherited Hit ledger's last hit absorbs what is left of it: that is the break path.
    this.defeated(run, this.brokenByHits ? 'broken' : 'absorbed');
  }

  /**
   * Absorbed or Broken (`how`): its minis go, `bossDefeated` (and, for HOMEBASE's body,
   * `hubUnplugged`), then the Area is cleared (or the Run won).
   */
  private defeated(run: Run, how: BossWinPath): void {
    for (const h of run.hazards.hazards) if (this.minis.has(h.id)) h.dead = true;
    run.events.emit('bossDefeated', { hazardId: this.id, defId: this.def.id, timeSec: run.time, how });
    if (this.cfg.unplugsHub) run.events.emit('hubUnplugged', { hazardId: this.id, how, timeSec: run.time });
    if (this.cfg.onDefeat === 'victory') {
      run.events.emit('victory', { timeSec: run.time, radius: run.bunny.realRadius });
      run.end('victory');
    } else {
      // The area is cleared: its exit opens onto the next area, or the last built Area wins the Run.
      run.clearArea();
    }
  }
}

export const robovacDef = hazardRegistry.register({
  id: 'robovac_9000',
  name: 'Robo-Vac 9000',
  description: 'HOMEBASE\'s body. Its front, intake and charges hurt; Dash into its rear dust bin, or anywhere while it is dazed.',
  boss: true,
  // Full-size contact radius.
  footprint: { radius: ROBOVAC_9000.contactRadius, height: ROBOVAC_9000.driveClearance ?? ROBOVAC_9000.height },
  mass: ROBOVAC_9000.mass,
  modelId: 'robovac_9000',
  create(_run, x, z, id, rng: Rng) {
    return new RoboVac9000(id, this, x, z, rng, ROBOVAC_9000);
  },
});

export const streetSweeperDef = hazardRegistry.register({
  id: 'street_sweeper',
  name: 'Street Sweeper',
  boss: true,
  // Full-size contact radius.
  footprint: { radius: STREET_SWEEPER.contactRadius, height: STREET_SWEEPER.height },
  mass: STREET_SWEEPER.mass,
  modelId: STREET_SWEEPER.modelId,
  create(_run, x, z, id, rng: Rng) {
    return new RoboVac9000(id, this, x, z, rng, STREET_SWEEPER);
  },
});

export const garbageTruckDef = hazardRegistry.register({
  id: 'garbage_truck',
  name: 'Garbage Truck',
  boss: true,
  // Full-size contact radius.
  footprint: { radius: GARBAGE_TRUCK.contactRadius, height: GARBAGE_TRUCK.height },
  mass: GARBAGE_TRUCK.mass,
  modelId: GARBAGE_TRUCK.modelId,
  create(_run, x, z, id, rng: Rng) {
    return new RoboVac9000(id, this, x, z, rng, GARBAGE_TRUCK);
  },
});

export const incineratorDef = hazardRegistry.register({
  id: 'incinerator',
  name: 'Incinerator',
  boss: true,
  // Full-size contact radius.
  footprint: { radius: INCINERATOR.contactRadius, height: INCINERATOR.height },
  mass: INCINERATOR.mass,
  modelId: INCINERATOR.modelId,
  create(_run, x, z, id, rng: Rng) {
    return new RoboVac9000(id, this, x, z, rng, INCINERATOR);
  },
});

