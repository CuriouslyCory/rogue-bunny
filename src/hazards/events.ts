/** Hazard-related events, added to GameEvents by augmentation (see src/core/events.ts). */
import type { DamageCause } from './index';
import type { StunCause } from './status';

/** How a boss was beaten (docs/design.md, "Bosses"): break it, or outgrow it. */
export type BossWinPath = 'broken' | 'absorbed';

declare module '../core/events' {
  interface GameEvents {
    /** A Hazard small enough was absorbed (emitted before hazardRemoved). */
    hazardAbsorbed: { hazardId: number; defId: string; size: number; radius: number; boss: boolean };
    /**
     * A Hazard with health took damage (src/hazards/health.ts): a Dash on its weak point (`cause`
     * 'dash'), Smother, or an Ability in Dash units ('discharge', 'amass'). `damage` health taken (0
     * and `tooSmall` when a Dash would be too small), `health` left of `maxHealth`.
     */
    hazardDamaged: { hazardId: number; defId: string; damage: number; tooSmall: boolean; health: number; maxHealth: number; boss: boolean; cause: DamageCause };
    /**
     * A Hazard's health ran out: Broken at (x, z) by `cause` (its scrap is on the floor; emitted
     * before hazardRemoved). Thunderstruck and Recharge Snack act on cause 'discharge'.
     */
    hazardBroken: { hazardId: number; defId: string; size: number; boss: boolean; cause: DamageCause; x: number; z: number };
    /** A Hazard started telegraphing an attack (floor decal shown). */
    hazardTelegraph: { hazardId: number; defId: string; attack: string; duration: number };
    /** The Bunny lost volume to a Hazard; `pieces` Debris were scattered on the floor. */
    bunnyShed: { volume: number; pieces: number; source: string; radius: number };
    /** An area boss arrived. `absorbRadius` = Bunny radius needed to absorb it. */
    bossSpawned: { hazardId: number; absorbRadius: number; name: string };
    /**
     * The boss is stunned for `seconds` and can be rammed (emitted by HazardStatus.stun): it crashed
     * into a wall (`cause` 'wall'), Sagittarius A* swallowed star clusters too fast ('indigestion'),
     * Cactus Spine ('spiky'), or an Ability stunned it ('decoy' clog, 'amass': a charge into an
     * Amassing Tumble or a Collapse, 'discharge').
     */
    bossStunned: { hazardId: number; cause: StunCause; seconds: number };
    /** A clog ran out on a live Hazard (HazardStatus; not for one that died or left first). */
    hazardUnclogged: { hazardId: number; defId: string };
    /**
     * Sagittarius A* swallowed a star cluster (Debris `typeId`): its `fullness` (meals of the last
     * few seconds) out of the `threshold` that stuns it.
     */
    bossSwallowed: { hazardId: number; typeId: string; fullness: number; threshold: number };
    /**
     * The Expansion's tug-of-war, about 4 times a second while it is alive: `gravity` in [0, 1]
     * (1: it collapses; 0: the Big Rip), `pending` gravity still flowing in, the expansion's
     * `drain` on it (per s) and the Hubble rate `hubble` (outward speed per unit of distance, 1/s).
     */
    bossTug: { hazardId: number; gravity: number; pending: number; drain: number; hubble: number };
    /** The Big Rip: the bar reached the expansion end. `damaged`: the hit landed (not blocked); `volume` shed. */
    bossRip: { hazardId: number; damaged: boolean; volume: number };
    /** The bar reached the gravity end: the Expansion collapses, `debris` pieces rush into the Bunny; `bossDefeated` follows after `duration` s. */
    bossCollapse: { hazardId: number; debris: number; duration: number };
    /**
     * The Bunny rammed the stunned boss and landed hit `hits` of `maxHits` (the last one breaks it;
     * the Expansion: gravity passed its `hits`-th notch).
     */
    bossHit: { hazardId: number; hits: number; maxHits: number };
    /**
     * An area boss was beaten (`defId` says which; the house boss opens the front door), by one of
     * its two win paths (docs/design.md, "Bosses"): `how` 'broken' (its health or its Hits ran out)
     * or 'absorbed' (outgrown: absorbed at its absorb size; the Expansion's collapse counts as this).
     */
    bossDefeated: { hazardId: number; defId: string; timeSec: number; how: BossWinPath };
    /**
     * HOMEBASE's hub is unplugged: the House boss (the Robo-Vac 9000, HOMEBASE's body) was beaten by
     * either path (`how`). Emitted right after `bossDefeated`, before the front door opens.
     */
    hubUnplugged: { hazardId: number; how: BossWinPath; timeSec: number };
    /** The Run is won (emitted right before runEnded with reason 'victory'). */
    victory: { timeSec: number; radius: number };
  }
}
