/**
 * Lint · Decoy (tap). Sheds a still lint ball (radius × Bunny radius) for `duration` seconds; the
 * cooldown starts when it ends.
 *
 *   Cost: it is built from Lint's own lint, `cost` (3 %) of its volume (docs/design.md,
 *     "Characters and Abilities"). It can't be shed when that would take Lint below its Core. The
 *     Decoy holds that volume plus Reclaim's `reclaimBonus` × the volume at the moment it was shed
 *     (`Decoy.volume`). Lint gets it all back by rolling over the Decoy once it has moved off it
 *     (reason 'reclaimed'), or by absorbing its remains: when it pops (clogged, shot or expired) it
 *     leaves `remainsPieces` pieces worth exactly that volume, absorbable at any size, that stay
 *     until the Room changes (`dropVolume`). A Decoy left behind by a Room or Area change is lost.
 *
 *   Lure: while it is out it is the Run's Lure (hazards/common.ts setLure), so every Hazard that
 *     aims at the Bunny aims at it instead while it is inside that Hazard's aggro / trigger range
 *     (× lureRangeMul). Suction still pulls the Bunny by distance; vacuums also drag the Decoy in.
 *   Clog: a non-ranged Hazard whose body touches it pops it and is stunned for clogStun (bosses:
 *     bossClogStun via the boss limit, so a hit lands while the boss is clogged). An intangible
 *     Hazard (the Expansion) never touches it.
 *   Ranged Hazards (turrets, Leaf Blower) are never clogged; their spray or blast pops it (shot).
 */
import { circleVsCircle, circleVsRect } from '../core/math';
import type { InputState } from '../core/input';
import { activeLure, setLure, type Lure } from '../hazards/common';
import type { Hazard } from '../hazards';
import { dropVolume } from '../hazards/shed';
import type { AbilityEndReason } from './events';
import { AbilitySystem, isBoss, registerAbilityController, type AbilityController } from './system';
import { DecoyView } from './view';

export class Decoy implements Lure {
  x: number;
  z: number;
  readonly radius: number;
  rangeMul: number;
  wanderRange: number;
  age = 0;
  /** Set when a ranged attack reached it; the controller ends it on its next update. */
  shotBy: Hazard | null = null;
  /** Lint has moved off it since it was shed: rolling over it now takes it back. */
  armed = false;

  constructor(
    x: number,
    z: number,
    radius: number,
    rangeMul: number,
    wanderRange: number,
    /** Volume (r³, world units) Lint gets back from it or its remains: its cost plus Reclaim's bonus. */
    readonly volume = 0,
  ) {
    this.x = x;
    this.z = z;
    this.radius = radius;
    this.rangeMul = rangeMul;
    this.wanderRange = wanderRange;
  }

  shot(h: Hazard): void {
    this.shotBy ??= h;
  }
}

function touchesDecoy(h: Hazard, d: Decoy): boolean {
  return h.shape.kind === 'circle'
    ? circleVsCircle(d.x, d.z, d.radius, h.x, h.z, h.shape.radius) !== null
    : circleVsRect(d.x, d.z, d.radius, { minX: h.x - h.shape.halfW, maxX: h.x + h.shape.halfW, minZ: h.z - h.shape.halfD, maxZ: h.z + h.shape.halfD }) !== null;
}

/** Debris type the Decoy's remains use when the Run has it (else the shed type closest in size). */
const REMAINS_DEBRIS = 'lint_ball';

export class DecoyAbility implements AbilityController {
  readonly id = 'decoy';
  decoy: Decoy | null = null;
  cooldownLeft = 0;
  private view: DecoyView | null = null;
  private readonly popping: DecoyView[] = [];
  private time = 0;

  constructor(private readonly system: AbilitySystem) {}

  private get p() {
    return this.system.params.decoy;
  }

  get ready(): boolean {
    return !this.decoy && this.cooldownLeft <= 0;
  }

  /** True if a Decoy can be shed now: ready, alive, and its cost would not take Lint below its Core. */
  get canShed(): boolean {
    const b = this.system.run.bunny;
    return this.ready && b.alive && !b.wouldDie(this.p.cost);
  }

  update(dt: number, input: InputState): void {
    this.time += dt;
    for (let i = this.popping.length - 1; i >= 0; i--) {
      const v = this.popping[i]!;
      if (!v.pop(dt)) {
        v.dispose();
        this.popping.splice(i, 1);
      }
    }
    const d = this.decoy;
    if (d) {
      d.age += dt;
      if (d.shotBy) this.end('shot');
      else if (this.clogCheck(d)) {
        // Popped by a clog.
      } else if (this.reclaimCheck(d)) {
        // Taken back.
      } else if (d.age >= this.p.duration) this.end('expired');
      this.view?.update(this.time, d.x, d.z, d.radius, Math.min(1, d.age / this.p.duration));
    } else {
      this.cooldownLeft = Math.max(0, this.cooldownLeft - dt);
    }
    if (input.ability && this.canShed) this.shed();
  }

  /** Sheds a Decoy at the Bunny's position, paying its cost in volume (see file header). */
  shed(): void {
    const run = this.system.run;
    const b = run.bunny;
    const before = b.radius ** 3;
    b.addVolume(-before * this.p.cost);
    const spent = before - b.radius ** 3;
    const d = new Decoy(b.x, b.z, this.p.radius * Math.cbrt(before), this.p.lureRangeMul, this.p.wandererLureRange * b.radius, spent + before * this.p.reclaimBonus);
    this.decoy = d;
    setLure(run, d);
    this.view = new DecoyView(this.system.rng);
    run.entityRoot.add(this.view.root);
    this.view.update(this.time, d.x, d.z, d.radius, 0);
    run.events.emit('abilityUsed', { ability: 'decoy', x: b.x, z: b.z });
  }

  /** The first non-ranged Hazard touching the Decoy clogs on it. Returns true if it popped. */
  private clogCheck(d: Decoy): boolean {
    const run = this.system.run;
    for (const h of run.hazards.hazards) {
      if (h.dead || h.ranged || h.intangible || !touchesDecoy(h, d)) continue;
      // A boss inside its Ability-stun limit pops the Decoy without a clog (seconds 0).
      let seconds = isBoss(h) ? this.p.bossClogStun : this.p.clogStun;
      if (run.hazards.status.stun(h, seconds, 'decoy')) run.hazards.status.clog(h, seconds);
      else seconds = 0;
      run.events.emit('hazardClogged', { hazardId: h.id, defId: h.def.id, boss: !!h.def.boss, seconds });
      this.end('clogged');
      return true;
    }
    return false;
  }

  /** Lint rolls back over its Decoy (after moving off it once): it takes the volume back. True if it did. */
  private reclaimCheck(d: Decoy): boolean {
    const b = this.system.run.bunny;
    const touching = b.alive && circleVsCircle(b.x, b.z, b.radius, d.x, d.z, d.radius) !== null;
    if (!d.armed) {
      d.armed = !touching;
      return false;
    }
    if (!touching) return false;
    b.addVolume(d.volume);
    this.end('reclaimed');
    return true;
  }

  end(reason: AbilityEndReason): void {
    const d = this.decoy;
    if (!d) return;
    const run = this.system.run;
    this.decoy = null;
    if (activeLure(run) === d) setLure(run, null);
    // Popped: its remains give the volume back. Taken back already, or left behind with the Room: nothing.
    if (reason !== 'reclaimed' && reason !== 'area' && d.volume > 0) {
      const type = run.debris.types.find((t) => t.id === REMAINS_DEBRIS);
      dropVolume(run, this.system.rng, d.volume, d.x, d.z, this.p.remainsPieces, d.radius * 0.3, d.radius * 1.5, type);
    }
    if (this.view) {
      if (reason === 'area') this.view.dispose();
      else this.popping.push(this.view);
      this.view = null;
    }
    this.cooldownLeft = this.p.cooldown;
    run.events.emit('abilityEnded', { ability: 'decoy', reason, x: d.x, z: d.z, heldFor: d.age, cooldown: this.cooldownLeft });
    this.system.hooks.decoyEnded?.(run, reason, d.x, d.z);
  }

  hud() {
    const d = this.decoy;
    if (d) return { ready: false, active: true, ring: Math.max(0, 1 - d.age / this.p.duration), label: null };
    const cd = this.p.cooldown;
    return { ready: this.canShed, active: false, ring: cd > 0 ? 1 - this.cooldownLeft / cd : 1, label: this.cooldownLeft > 0 ? String(Math.ceil(this.cooldownLeft)) : null };
  }

  areaChanged(): void {
    this.end('area');
  }

  dispose(): void {
    const run = this.system.run;
    if (this.decoy && activeLure(run) === this.decoy) setLure(run, null);
    this.decoy = null;
    this.view?.dispose();
    this.view = null;
    for (const v of this.popping) v.dispose();
    this.popping.length = 0;
  }
}

registerAbilityController('decoy', (system) => new DecoyAbility(system));
