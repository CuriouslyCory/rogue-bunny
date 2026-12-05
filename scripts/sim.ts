/**
 * Headless balance bot. Plays Runs like a competent player: it plans paths on a coarse
 * occupancy grid (walls, furniture it cannot roll under, Obstacle Debris), heads for the best
 * absorbable Debris it can see, sidesteps Hazard telegraphs, picks Perks and Trinkets by the route
 * policy's scores (scripts/routePolicy.ts), grabs Pickups it passes and fights the boss by dodging charges and ramming it
 * while stunned (against Sagittarius A* it leaves star clusters for the boss to choke on, and
 * against a Pulsar it backs out of reach of the lit beams; it steps off a Gamma-ray burst's locked
 * lane). Against the Expansion (no body: nothing to dodge or ram) it keeps eating the best Debris
 * in view, chasing absorbable Hazards and Pickups only close by, and the log shows its bar every
 * 15 s, Big Rips and, per Character, the fight's length (spawn → collapse). Prints when each Tier
 * is reached, plus how the Run ended, and boss stuns by cause.
 *
 * House Runs play the seeded Floor (src/world/floorGraph.ts, plan in src/data/floor.ts) by the
 * route policy (scripts/routePolicy.ts, see its header): in every Room but the Boss Room the bot
 * eats (and in an Ambush dodges or breaks the waves) until the doorway is open (the Room goal met
 * and the Bunny big enough) and the Bunny is near its Doors' maximum, or past it holding the Lint it
 * banks for a Trader ahead (--bank=N Perks' worth, default BANK_PERKS; 0 never banks) or out of food,
 * then goes through the Door the policy scores best (by fit and Room type against the Run's state)
 * without walking to it or opening the Floor map; in the Boss Room it breaks the boss by Dashing into it while it is stunned (or outgrows
 * it), then leaves through the front door, which wins the Run; while its Dash is too small to hurt
 * the boss it feeds, preferring Tufts and scrap. It Dashes into Roombas' weak points
 * (rear and sides) once their hit pips (`healthDashes`, as the HUD shows them) are at most
 * CHASE_MAX_DASHES, and puts a stunned boss its Dash would hurt before any nearer target. Every
 * Floor Run prints a summary (with --quiet too): its end and time against the 8–12 minute House
 * target, the map row and Room type of a death, the route (Room type and seconds per row), Lint
 * earned (from surplus), spent and left with what it bought, and the Perks, Trinkets and set bonuses
 * it took. The summary prints per Character: Floors cleared and the clear rate against the
 * Difficulty's band, deaths (by Room type and map row), timeouts, the Bunny's radius ÷ the Room's
 * Core when hits landed (mean by map row), the map rows reached, the median time per row, Room types
 * entered and Ambush waves survived / broken, the median clear time against the target, Lint per Run
 * and the share of it spent, Trader purchases by item and payment, time per Room by type, set
 * bonuses reached and how many builds differ. At a Lint Trader the bot buys what the policy wants
 * with Lint on entering its Room, and on leaving it one Perk or Trinket at a time with mass while that
 * keeps the Bunny at the Doors' minimum, eating back up between purchases. The sim exits non-zero when any Character's Floor Run times out (a stall)
 * or its clear rate falls below the Difficulty's band (FLOOR_CLEAR_BANDS: Casual 80 %); deaths are
 * part of the design and do not fail it on their own (not with --no-hazards, which has no boss to clear).
 *
 * When an area boss falls (Robo-Vac 9000, Street Sweeper, Garbage Truck, Incinerator, Ice Sheet, Orbital Sweeper, the Sun, Sagittarius A*) the bot does not walk to
 * the exit: the Run moves straight to the next area (logged), so outdoor, city, region, continent, globe, solar system, galaxy and universe pacing
 * are measured too. The summary prints each Area's median time from entry to its clear (the Act).
 * With --no-hazards a Run stops at each Area's boss Tier (no boss to clear), but keeps rolling in
 * the last Area until --minutes so growth towards the boss size is measured.
 *
 * Abilities: the Decoy costs 3 % of Lint's volume (slice 8), so Lint sheds one only against the
 * threats it diverts: a boss charge lane crossing it, a hunting boss about to reach it (it runs into
 * the Decoy and clogs, a stunned boss to Dash), or a Broom sweep aimed at it; never when the cost
 * would cross the Core. Two seconds after shedding it rolls back over the Decoy when it is near,
 * taking the volume back, and eats its remains like any any-size Debris. --decoy=defend also
 * sheds when a spray lane or Broom is about to hit (the pre-cost default, which beat the
 * boss-only policy 27 → 20 wins over 60 seeds while the Decoy was free; with the cost it loses).
 * Tumble Amasses while a boss charge lane crosses it (for the crash stun and its Dash of damage),
 * when a Hazard it can swallow (down to its last pip) is close, or when enough absorbable Debris
 * lies around it (--amass=boss: boss lanes
 * only); it lets go early when a vacuum cone is about to catch it (suction pulls harder while
 * channelling). Zap discharges at the nearest Hazard in range once the Static meter is full (2 Dashes of damage and a stun; a boss is only stunned). --no-ability plays without Abilities (for comparison).
 * The summary also counts boss fights and boss kills per Character. --boss plays only the house
 * boss fight: the Run starts just past the Robo-Vac's arrival size (fresh Bunny, with the rewards
 * of the Rooms walked through on the way, picked by the route policy) and stops when the Robo-Vac 9000 is beaten, so `wins` there is the boss win rate.
 *
 * Boss parity gate (docs/design.md, "Bosses"; BOSS_PARITY in src/data/floor.ts): --parity
 * (`pnpm sim:parity`) plays, per Character and seed (s1 … s60 unless seeds are given), the House
 * boss fight twice from the Boss Room's arrival size (as --boss), once with a break-only bot (it eats
 * only until a Dash hurts the boss, then only any-size Debris; the boss cannot be absorbed) and once
 * with a grow-only bot (it eats until it can absorb the boss, keeps a narrower berth, heads away
 * along the floor when the boss closes in, never Dashes it, and uses an Ability on it only when that
 * deals no damage: the Decoy and Discharge yes, Amass in its charge lane no; damage a dodge deals is
 * undone and counted as stray hits). It runs a Casual pass (time ratio and win rates) and a
 * Hardcore pass (win rates; time printed), or only the pass --difficulty names, and exits non-zero
 * when the full sample fails either (see the gate below). --policy=break|grow gives the main bot
 * one of these policies (with --boss, to read a single fight's log).
 *
 * Keepsakes: --loadout=<type>:<rarity>,<type>:<rarity> tucks those Keepsakes in for the Character
 * they belong to (the other Characters play without); --loadout=max gives every Character its
 * MAX_LOADOUTS pair at mythic (the strongest legal pair: any boss can drop mythic, see MAX_LOADOUTS).
 * Rarities can be given as 1–5 or by id (--loadout=arc:epic). Shared Keepsakes (--loadout=magnetism:rare)
 * go to every Character.
 *
 * Leaderboards: --validate builds the Run board and Area board submissions every Run would post
 * (submissionFromRun / areaSubmission) and checks them with validateSubmission /
 * validateAreaSubmission, printing each rejection and, per Character, the closest a Run came to
 * the growth limits (radius reached ÷ radius allowed for the time; 100% = rejected). Runs that
 * start at Tier 5 (--boss) or in a later area (--area) are unranked and not checked.
 *
 * Usage: pnpm sim [seed ...] [--seeds=N] [--minutes=15] [--chars=lint,tumble,zap] [--no-hazards] [--no-ability]
 *                 [--eat=near] [--sight=S]   head for the nearest absorbable Debris instead of the best, seen within S × the view radius (a casual player)
 *                 [--amass=feed|boss] [--decoy=defend|boss] [--boss] [--no-boss [--shares=0.8,0.85]] [--quiet] [--stalls] [--god] [--perks=id,id] [--trinkets=id,id] [--upgrades=id:level,...] [--unlocks=all|id,id]
 *                 [--area=neighborhood|city|region|continent|globe|solar_system|galaxy|universe]   start in a later area (as after its previous boss)
 *                 [--radius=R]   start the Bunny at radius R in the start Area's units (unranked)
 *                 [--difficulty=casual|arcade|hardcore]
 *                 [--loadout=type:rarity,type:rarity | --loadout=max] [--validate]
 *                 [--parity] [--policy=break|grow] [--bank=N]
 *   --seeds=N plays seeds s1 … sN when no seed is given (default: alpha … echo).
 */
import { getAbilitySystem, type AmassAbility, type DecoyAbility, type DischargeAbility } from '../src/abilities';
import { amassSwallows } from '../src/abilities/amass';
import { EventBus } from '../src/core/events';
import type { InputSource, InputState } from '../src/core/input';
import { Rng } from '../src/core/rng';
import { AREAS } from '../src/data/areas';
import { BOSS_PARITY, FLOOR_CLEAR_BANDS, roomTitle, type RoomKind } from '../src/data/floor';
import { TIERS } from '../src/data/tiers';
import { formatLength } from '../src/data/units';
import { AREA_ORDER, nextArea, type AreaId } from '../src/world/types';
import { TUNING } from '../src/data/tuning';
import type { Debris } from '../src/entities/debris';
import { createRun } from '../src/game/assembly';
import type { Run } from '../src/game/run';
import { itemKey } from '../src/game/trader';
import { BANK_PERKS, nextPurchase, RoutePolicy } from './routePolicy';
import type { Hazard } from '../src/hazards';
import type { BossWinPath } from '../src/hazards/events';
import { RoboVac9000 } from '../src/hazards/robovac';
import { GammaRayBurst, inBurst } from '../src/hazards/gammaRayBurst';
import { TheExpansion } from '../src/hazards/theExpansion';
import { SprayBottle as SprayBottleClass, type SprayBottle } from '../src/hazards/sprayBottle';
import { inCone, UprightVacuum as UprightVacuumClass, type UprightVacuum } from '../src/hazards/uprightVacuum';
import { Broom as BroomClass, type Broom } from '../src/hazards/broom';
import { inBeam, Pulsar } from '../src/hazards/pulsar';
import { SagittariusA } from '../src/hazards/sagittariusA';
import { getDifficulty, type DifficultyId } from '../src/data/difficulty';
import { AREA_BOSSES, bossAbsorbRadius, bossArrivalRadius, BROOM, tierValue } from '../src/data/hazards';
import { getHazardDirector } from '../src/game/assembly';
import { getKeepsakeType, isLoadoutFor, MAX_RARITY, rarityFromId, type KeepsakeRef, type KeepsakeTypeId, type Loadout } from '../src/data/keepsakes';
import { areaSubmission, submissionFromRun } from '../src/net/leaderboard';
import { areaRadiusAllowed, runRadiusAllowed, validateAreaSubmission, validateSubmission } from '../src/shared/leaderboard';
import { progressRadius } from '../src/shared/score';
import { fluffForRun } from '../src/meta/fluff';
import { upgradeModifiers } from '../src/meta/upgrades';
import { UNLOCKS } from '../src/data/unlocks';
import { canAbsorb, canAbsorbDebris, debrisLocked } from '../src/systems/absorb';
import { healthDashes } from '../src/hazards/health';
import { bodyRadius, weakPointBearing } from '../src/hazards/readout';
import { isStunned } from '../src/hazards/status';
import { viewRadiusFor } from '../src/systems/camera';
import { passesUnder } from '../src/systems/collision';
import { NO_MAIN_FLOOR, mainFloor, reachableBy } from '../src/systems/spawner';
import { wrapWidth } from '../src/world/wrap';

/**
 * The planner's flood from the Bunny reaching fewer cells than this means it is boxed in on the grid
 * (pressed into a wall or a corner, its start cell blocked): it then heads straight for its target.
 * It was 8 until a boss's wide berth started pinning a feeding bot to the Boss Room's walls (21 cells).
 */
const BOXED_IN_CELLS = 64;

/** The bot leaves Debris in pockets a Bunny this many times its size could not leave (Bot.inPocket). */
const POCKET_GROWTH = 1.2;

/** Policy 'grow': the berth (Bunny radii past the boss's body) the bot keeps while it feeds for the whole fight. */
const GROW_BERTH_RADII = 4;

/** While feeding, the berth (Bunny radii past the body) the bot keeps round a stunned boss (it does no contact damage). */
const STUNNED_BERTH_RADII = 0.5;

/**
 * Stuck (it moved less than half its radius in 0.8 s): for this long the bot keeps only off a
 * boss's body, as round a stunned one. A boss wedged behind furniture and the berth round it held
 * a feeding bot against a wall for minutes.
 */
const BOSS_UNPIN_SECONDS = 3;

/** Policy 'grow': within this many Bunny radii of the boss's body, the bot heads away along the floor before it eats on. */
const ESCAPE_RADII = 2;

/** While feeding near a boss, the bot leaves Debris within this many of its radii of the boss's body, or past it. */
const BOSS_SHY_RADII = 3;

/** Distance from (px, pz) to the segment (ax, az)–(bx, bz). */
function segmentGap(ax: number, az: number, bx: number, bz: number, px: number, pz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const l2 = vx * vx + vz * vz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l2)) : 0;
  return Math.hypot(ax + vx * t - px, az + vz * t - pz);
}

/** Seconds the bot heads for one Pickup (or its Decoy) before leaving it (for 3 × as long): one past a Hazard it keeps away from stalled it. */
const DETOUR_GIVE_UP = 6;
/** The bot goes after a Hazard (not a boss) only while its hit pips show at most this many Dashes. */
const CHASE_MAX_DASHES = 3;

const args = process.argv.slice(2);
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const minutes = Number(opt('minutes') ?? 15);
const chars = (opt('chars') ?? 'lint,tumble,zap').split(',');
const withHazards = !args.includes('--no-hazards');
const withAbility = !args.includes('--no-ability');
/** Tumble's Amass policy: 'feed' (default: boss lanes, swallowable Hazards and Debris-rich spots) or 'boss' (boss lanes only). */
const amassPolicy = opt('amass') === 'boss' ? 'boss' : 'feed';
/** 'feed' Amasses when at least this many absorbable Debris lie within AMASS_FEED_RANGE r. */
const AMASS_FEED_COUNT = 14;
const AMASS_FEED_RANGE = 8;
/** 'feed' Amasses when a swallowable Hazard's edge is within this many r. */
const AMASS_SWALLOW_RANGE = 3;
/** Seconds a Decoy is left to lure before the bot rolls back over it to take its volume back. */
const DECOY_LURE_TIME = 2;
/** A hunting boss within this many Bunny radii of Lint's surface gets a Decoy in its way. */
const DECOY_HUNT_GAP = 2;
/** Lint's Decoy policy: 'boss' (default: boss charge lanes, a hunting boss about to reach Lint, and Broom sweeps) or 'defend' (also a spray lane or Broom about to hit). */
const decoyPolicy = opt('decoy') === 'defend' ? 'defend' : 'boss';
const ALL_HITS: ReadonlySet<'vacuum' | 'spray' | 'broom'> = new Set(['vacuum', 'spray', 'broom']);
const VACUUM_HITS: ReadonlySet<'vacuum' | 'spray' | 'broom'> = new Set(['vacuum']);
const LURED_HITS: ReadonlySet<'vacuum' | 'spray' | 'broom'> = new Set(['spray', 'broom']);
/** Boss fight only: start the house at Tier 5 (the Robo-Vac 9000 arrives 3 s later) and stop when it falls. */
const bossOnly = args.includes('--boss');
/**
 * --no-boss: bosses never arrive (Hazards and Pickups still do); an Area is cleared once the Bunny
 * could absorb its boss, and the summary shows how long growing to that radius took from each
 * share of it (for tuning `AreaBoss.lead`).
 */
const noBoss = args.includes('--no-boss');
/** Shares of the absorb radius timed by --no-boss (--shares=0.8,0.85,… to override; 1 is always added). */
const GROWTH_SHARES: readonly number[] = [...(opt('shares')?.split(',').map(Number) ?? [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9]), 1];
const quiet = args.includes('--quiet');
const stalls = args.includes('--stalls');
/** --eat=near: head for the nearest absorbable Debris, whatever its size (a casual player), instead of the best. */
const eatNear = opt('eat') === 'near';

/** --sight=S: the bot only looks for Debris within S × the view radius (default 1; a casual player watches round the Bunny). */
const sight = Number(opt('sight') ?? 1);
/** Hazards hit as usual (knockback, shedding) but can't kill: measures pacing, not survival. */
const god = args.includes('--god');
/** The House Run's target length in minutes (docs/design.md, phase 1 plan), which the summary compares the median clear time to. */
const HOUSE_TARGET_MIN = 8;
const HOUSE_TARGET_MAX = 12;
/** --bank=N: Perks' worth of Lint the route policy banks for a Trader ahead (default BANK_PERKS; 0 never banks). */
const bankPerks = opt('bank') === undefined ? BANK_PERKS : Number(opt('bank'));
const traceAt = opt('trace') === undefined ? undefined : Number(opt('trace'));
const fixedPerks = opt('perks')?.split(',');
const fixedTrinkets = opt('trinkets')?.split(',');
// Unlocks in force (src/data/unlocks.ts): none by default (a fresh save's Trinket pool), `all` for every one.
const unlocks = opt('unlocks') === 'all' ? UNLOCKS.map((u) => u.id) : (opt('unlocks') ?? '').split(',').filter(Boolean);
const upgrades = Object.fromEntries((opt('upgrades') ?? '').split(',').filter(Boolean).map((s) => [s.split(':')[0]!, Number(s.split(':')[1] ?? 1)]));
const startArea = AREA_ORDER.includes(opt('area') as AreaId) && opt('area') !== 'house' ? (opt('area') as AreaId) : undefined;
const difficulty = getDifficulty(opt('difficulty')).id;
/** --radius=R: the Bunny starts at radius R (the start Area's units), e.g. --area=globe --radius=3.05 starts at Tier 15 for the boss fight. */
const startRadius = opt('radius') === undefined ? undefined : Number(opt('radius'));
const seeds = args.filter((a) => !a.startsWith('--'));
const seedCount = Number(opt('seeds') ?? 0);
if (seeds.length === 0 && seedCount > 0) for (let i = 1; i <= seedCount; i++) seeds.push(`s${i}`);
if (seeds.length === 0) seeds.push('alpha', 'bravo', 'charlie', 'delta', 'echo');
const validate = args.includes('--validate') && !bossOnly && !startArea;
/** --policy=break|grow: how the bot fights a boss with a health pool (BossPolicy; default 'mixed'), e.g. with --boss to read single fights. */
const mainPolicy: BossPolicy = opt('policy') === 'break' || opt('policy') === 'grow' ? (opt('policy') as BossPolicy) : 'mixed';
/**
 * --parity: the boss parity gate instead of Floor Runs (BOSS_PARITY: s1 … s60 unless seeds are
 * given), with the House's boss and nothing that changes the fight's start or its stakes.
 */
const parityOnly = args.includes('--parity');
// A flag that changes the fight's start or its stakes would make the gate meaningless: refuse it rather than run nothing.
const parityConflicts = [
  !withHazards && '--no-hazards',
  bossOnly && '--boss',
  noBoss && '--no-boss',
  god && '--god',
  startArea && '--area',
  startRadius !== undefined && '--radius',
].filter((f): f is string => !!f);
if (parityOnly && parityConflicts.length) {
  console.error(`--parity fights the House boss from the Boss Room's arrival size; it cannot be combined with ${parityConflicts.join(', ')}.`);
  process.exit(2);
}
const parity = parityOnly;
const paritySeeds = args.some((a) => !a.startsWith('--')) || seedCount > 0 ? seeds : Array.from({ length: BOSS_PARITY.seeds }, (_, i) => `s${i + 1}`);

/**
 * --loadout=max: the strongest legal pair per Character, at mythic. Chosen by playing every pair
 * of that Character's types (duplicates included, 15 per Character) at grade 4 of the old 1–10 scale (rare) over seeds s1–s30
 * (--minutes=25, default bot policies) and taking the most wins, then the fastest median win:
 * Lint Quick Shed + Reclaim (18/30 wins, base 12/30), Tumble (see below), Zap
 * Static Cling + Grounding (26/30 in 14:02, base 21/30 in 14:57). Re-run that search when
 * Keepsake values or the bot change (docs/legacy/design.md "Keepsake effects").
 */
const MAX_LOADOUTS: Record<string, readonly [KeepsakeTypeId, KeepsakeTypeId]> = {
  lint: ['quick_shed', 'reclaim'],
  tumble: ['feast', 'dense_core'],
  zap: ['static_cling', 'grounding'],
};

/** The Loadout --loadout gives a Character ([] without the flag or when no listed type is its own). */
function loadoutFor(characterId: string): Loadout {
  const spec = opt('loadout');
  if (!spec) return [];
  if (spec === 'max') return (MAX_LOADOUTS[characterId] ?? []).map((type) => ({ type, rarity: MAX_RARITY }));
  const refs: KeepsakeRef[] = spec.split(',').filter(Boolean).map((s) => {
    const [type, g] = s.split(':');
    if (!type || !getKeepsakeType(type)) throw new Error(`--loadout: unknown Keepsake type "${type}"`);
    return { type: type as KeepsakeTypeId, rarity: g === undefined ? MAX_RARITY : (rarityFromId(g) ?? Number(g)) };
  });
  const own = refs.filter((k) => [characterId, null].includes(getKeepsakeType(k.type)!.characterId));
  if (!isLoadoutFor(characterId, own)) throw new Error(`--loadout: not a legal Loadout for ${characterId}: ${spec}`);
  return own;
}

/**
 * Occupancy grid for a Bunny of a given radius, with BFS path distances from the Bunny. On a map
 * that wraps east–west (the Globe) the grid is one lap centred on the Bunny when it was built
 * (`originX`), columns wrap, and only the poles are a rim.
 */
class Planner {
  cell = 4;
  private originX = 0;
  private lapW = 0;
  private builtLayout: unknown = null;
  cols = 0;
  rows = 0;
  private blocked = new Uint8Array(0);
  private dist = new Int32Array(0);
  private parent = new Int32Array(0);
  private builtFor = -1;
  /** The held radius it was built for (`bunny.pocketRadius`: non-null while the Bunny is cut off in a pocket, src/systems/pocket.ts). */
  private builtPocket: number | null = null;
  private builtAt = -1;
  /** Cells the last flood reached (1: the Bunny is boxed in on the grid, e.g. shrunk among Debris now too big to roll over). */
  reached = 0;

  constructor(private readonly run: Run) {}

  /** Rebuilds occupancy when the Bunny has grown noticeably (or every few seconds for Debris). True if it rebuilt (the grid then needs a flood). */
  ensure(): boolean {
    const r = this.run.bunny.radius;
    // Walls and furniture block a Bunny of its static-collision radius (the game's squeeze rule for pockets).
    const sr = this.run.bunny.staticRadius;
    const house = this.run.house;
    // Ordinary growth keeps the 8 % tolerance; the pocket cap taking hold, changing or letting go rebuilds at once.
    const pocket = this.run.bunny.pocketRadius;
    if (this.builtLayout === house && this.builtFor > 0 && r < this.builtFor * 1.08 && r > this.builtFor * 0.92 && pocket === this.builtPocket && this.run.time - this.builtAt < 4) return false;
    this.builtFor = r;
    this.builtPocket = pocket;
    this.builtAt = this.run.time;
    this.builtLayout = house;
    const bd = house.bounds;
    // World units: cm up to the City; Areas seen from altitude (the Region's 10 m, the Continent's
    // 10 km) re-base the Bunny to house size again, so they share the Region's grid.
    const altitude = AREAS[house.area].unit > 1;
    const cap = altitude ? 4 : { house: 8, neighborhood: 60, city: 200 }[house.area as 'house' | 'neighborhood' | 'city'];
    this.cell = Math.min(cap, Math.max(altitude ? 0.5 : 2, r * 0.6));
    this.lapW = wrapWidth(house);
    this.originX = this.lapW ? this.run.bunny.x - this.lapW / 2 : 0;
    if (this.lapW) this.cell = this.lapW / Math.ceil(this.lapW / this.cell);
    this.cols = Math.round((bd.maxX - bd.minX) / this.cell);
    this.rows = Math.ceil((bd.maxZ - bd.minZ) / this.cell);
    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n);
    this.dist = new Int32Array(n);
    this.parent = new Int32Array(n);
    let pad = r * 0.95;
    const mark = (minX: number, minZ: number, maxX: number, maxZ: number) => {
      const r0 = Math.max(0, Math.floor((minZ - pad) / this.cell));
      const r1 = Math.min(this.rows - 1, Math.floor((maxZ + pad) / this.cell));
      if (this.lapW) {
        const c0 = Math.floor((this.localX(minX) - pad) / this.cell);
        const n = Math.min(this.cols, Math.floor((maxX - minX + 2 * pad) / this.cell) + 1);
        for (let row = r0; row <= r1; row++) for (let k = 0; k < n; k++) this.blocked[row * this.cols + (((c0 + k) % this.cols) + this.cols) % this.cols] = 1;
        return;
      }
      const c0 = Math.max(0, Math.floor((minX - pad) / this.cell));
      const c1 = Math.min(this.cols - 1, Math.floor((maxX + pad) / this.cell));
      for (let row = r0; row <= r1; row++) for (let c = c0; c <= c1; c++) this.blocked[row * this.cols + c] = 1;
    };
    for (const o of house.obstacles) {
      if (passesUnder(sr, o)) continue;
      // A big Bunny squeezes through doorways (see wallRadiusAt).
      pad = o.kind === 'wall' ? Math.min(sr * 0.95, 36) : sr * 0.95;
      mark(o.rect.minX, o.rect.minZ, o.rect.maxX, o.rect.maxZ);
    }
    pad = r * 0.95;
    const ratio = this.run.bunny.stats.get('absorbRatio');
    this.run.debris.forEach((d) => {
      // Locked Debris (Jupiter before Dust Star) is an Obstacle whatever its size.
      if (!debrisLocked(this.run.bunny, d) && (canAbsorb(r, ratio, d.size) || d.size <= r * TUNING.push.ratio)) return;
      const s = d.size * 0.6;
      mark(d.x - s, d.z - s, d.x + s, d.z + s);
    });
    // Keep the outer rim blocked (bounds clamp).
    const rim = Math.ceil(sr / this.cell);
    const side = this.lapW ? -1 : rim;
    for (let row = 0; row < this.rows; row++) for (let c = 0; c < this.cols; c++) if (row < rim || c < side || row >= this.rows - rim || c >= this.cols - side) this.blocked[row * this.cols + c] = 1;
    return true;
  }

  /** x in the grid's frame: [0, lap) on a wrapping map (any lap), plain x otherwise. */
  private localX(x: number): number {
    if (!this.lapW) return x;
    return (((x - this.originX) % this.lapW) + this.lapW) % this.lapW;
  }

  /** World x of a grid column's centre, on the copy nearest the Bunny. */
  private worldX(c: number): number {
    const x = this.originX + (c + 0.5) * this.cell;
    return this.lapW ? x + Math.round((this.run.bunny.x - x) / this.lapW) * this.lapW : x;
  }

  debugStart(): string {
    const i = this.index(this.run.bunny.x, this.run.bunny.z);
    let n = 0;
    for (let k = 0; k < this.dist.length; k++) if (this.dist[k]! >= 0) n++;
    return `${!this.blocked[i]} flooded=${n}/${this.dist.length}`;
  }

  index(x: number, z: number): number {
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(this.localX(x) / this.cell)));
    const row = Math.min(this.rows - 1, Math.max(0, Math.floor(z / this.cell)));
    return row * this.cols + c;
  }

  /** BFS from the Bunny (8-neighbour, unit steps); unreachable cells get -1. */
  flood(maxCells = 1e9): void {
    const { bunny } = this.run;
    this.dist.fill(-1);
    let start = this.index(bunny.x, bunny.z);
    // The Bunny's own cell may be marked (padding); search outwards for a free one.
    if (this.blocked[start]) {
      const sc = start % this.cols;
      const sr = Math.floor(start / this.cols);
      let found = -1;
      for (let k = 1; k < 6 && found < 0; k++) {
        for (let dr = -k; dr <= k && found < 0; dr++) {
          for (let dc = -k; dc <= k && found < 0; dc++) {
            const rr = sr + dr;
            const cc = sc + dc;
            if (rr >= 0 && cc >= 0 && rr < this.rows && cc < this.cols && !this.blocked[rr * this.cols + cc]) found = rr * this.cols + cc;
          }
        }
      }
      if (found >= 0) start = found;
    }
    const q = new Int32Array(this.cols * this.rows);
    let head = 0;
    let tail = 0;
    q[tail++] = start;
    this.dist[start] = 0;
    this.parent[start] = -1;
    while (head < tail && head < maxCells) {
      const i = q[head++]!;
      const c = i % this.cols;
      const row = (i - c) / this.cols;
      const d = this.dist[i]! + 1;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const rr = row + dr;
          const cc = this.lapW ? (c + dc + this.cols) % this.cols : c + dc;
          if (rr < 0 || cc < 0 || rr >= this.rows || cc >= this.cols) continue;
          const j = rr * this.cols + cc;
          if (this.blocked[j] || this.dist[j]! >= 0) continue;
          // No corner cutting.
          if (dr && dc && (this.blocked[row * this.cols + cc] || this.blocked[rr * this.cols + c])) continue;
          this.dist[j] = d;
          this.parent[j] = i;
          q[tail++] = j;
        }
      }
    }
    this.reached = tail;
  }

  /** Path length (cm) to (x, z), or -1 if unreachable. Checks a few cells around the point. */
  pathTo(x: number, z: number, slack: number): number {
    const i = this.nearestReached(x, z, slack);
    return i < 0 ? -1 : this.dist[i]! * this.cell;
  }

  private nearestReached(x: number, z: number, slack: number): number {
    const k = Math.ceil(slack / this.cell);
    const ci = this.index(x, z);
    const sc = ci % this.cols;
    const sr = Math.floor(ci / this.cols);
    let best = -1;
    for (let dr = -k; dr <= k; dr++) {
      for (let dc = -k; dc <= k; dc++) {
        const rr = sr + dr;
        const cc = this.lapW ? (sc + dc + this.cols) % this.cols : sc + dc;
        if (rr < 0 || cc < 0 || rr >= this.rows || cc >= this.cols) continue;
        const j = rr * this.cols + cc;
        if (this.dist[j]! >= 0 && (best < 0 || this.dist[j]! < this.dist[best]!)) best = j;
      }
    }
    return best;
  }

  /** Point a few cells along the path towards (x, z). */
  steerTo(x: number, z: number, slack: number): { x: number; z: number } | null {
    let i = this.nearestReached(x, z, slack);
    if (i < 0) return null;
    const path: number[] = [];
    while (i >= 0 && path.length < 100000) {
      path.push(i);
      i = this.parent[i]!;
      if (this.dist[i] === 0) break;
    }
    const pick = path[Math.max(0, path.length - 3)] ?? path[0]!;
    const c = pick % this.cols;
    const row = (pick - c) / this.cols;
    if (path.length <= 2) return { x, z };
    return { x: this.worldX(c), z: (row + 0.5) * this.cell };
  }
}

/**
 * How the bot fights a boss with a health pool (the Robo-Vac 9000; docs/design.md "Bosses"):
 * 'mixed' (the default: Dash it while stunned, eat whatever is best meanwhile, absorb it if it grows
 * that big), 'break' (break it only: eat until a Dash hurts it, then only any-size Debris, Tufts and
 * scrap, and never absorb it) or 'grow' (outgrow it only: eat until it can be absorbed, never Dash
 * it, and use an Ability on it only when that deals it no damage: Lint's Decoy and Zap's Discharge
 * (stun only, `bossDashes` 0) yes, Tumble's Amass in its charge lane no, since the crash deals a Dash).
 */
type BossPolicy = 'mixed' | 'break' | 'grow';

class Bot implements InputSource {
  private target: Debris | null = null;
  private replan = 0;
  private dashTimer = 0;
  private lastPos = { x: 0, z: 0 };
  private stuckTimer = 0;
  private wander = 0;
  private wanderDir = { x: 1, z: 0 };
  private blacklist = new Map<number, number>();
  private readonly planner: Planner;
  private readonly rng: Rng;
  private steer: { x: number; z: number } | null = null;
  /** Seconds with nothing reachable to absorb in view. */
  starved = 0;
  private chaseTime = 0;
  private readonly nearDanger: Array<{ x: number; z: number }> = [];
  private readonly chaseGiveUp = new Map<number, number>();
  /** Policy 'grow': heading away from the boss along the floor (`escape`), so the Hazards' push is eased off. */
  private escaping = false;
  /** `mainFloor` for a Bunny POCKET_GROWTH × its size (rebuilt as it grows or the layout changes). */
  private pocketTest: { layout: unknown; radius: number; test: ReturnType<typeof mainFloor> } | null = null;
  /** Until this Run time the bot keeps only off a boss's body (BOSS_UNPIN_SECONDS after it got stuck). */
  private unpinUntil = -1;
  /** The Pickup or Decoy being headed for, since when, and the ones given up on (until a Run time). */
  private detour: object | null = null;
  private detourSince = 0;
  private readonly detourGiveUp = new Map<object, number>();

  constructor(
    private readonly run: Run,
    private readonly policy: BossPolicy = 'mixed',
  ) {
    this.rng = new Rng(`${run.config.seed}:bot`);
    this.planner = new Planner(run);
  }

  /** Repulsion from Hazards the Bunny cannot absorb; a chase target for ones it can. */
  private hazardSteer(): { x: number; z: number; urgent: boolean; chase: Hazard | null; near: Array<{ x: number; z: number }> } {
    const { bunny, hazards } = this.run;
    const r = bunny.radius;
    const ratio = bunny.stats.get('absorbRatio');
    let x = 0;
    let z = 0;
    let urgent = false;
    let chase: Hazard | null = null;
    let chaseD = Infinity;
    this.nearDanger.length = 0;
    // Against the Expansion every second counts: only chase absorbable Hazards close by, else eat Debris.
    const chaseRange = viewRadiusFor(r, this.run.tier) * (hazards.hazards.some((h) => h instanceof TheExpansion && !h.dead) ? 0.3 : 1);
    // Feeding while a boss with health is about: too small for a Dash to hurt it, or growing it out (policy 'grow').
    const bossFeeding = hazards.hazards.some((h) => h.def.boss && !h.dead && h.health && (healthDashes(r, h.health) === null || (this.policy === 'grow' && !canAbsorb(r, ratio, h.size))));
    for (const h of hazards.hazards) {
      // The Expansion is no body: nothing to dodge or ram (the bot just keeps absorbing).
      if (h.dead || h.intangible) continue;
      const dx = bunny.x - h.x;
      const dz = bunny.z - h.z;
      const d = Math.hypot(dx, dz) || 1;
      const boss = h instanceof RoboVac9000 ? h : null;
      const hp = h.health;
      const feeding = !!(h.def.boss && hp) && bossFeeding;
      const reach = (h.shape.kind === 'circle' ? h.shape.radius : Math.max(h.shape.halfW, h.shape.halfD)) + r;
      // A stunned boss takes one hit per stun: once it has landed, back off before it recovers.
      // A Hazard with health is chased while a Dash would hurt it: a stunned boss, a Roomba's rear.
      // A pure policy goes for the boss by its own path only (break: never absorb it; grow: never Dash it).
      const absorbable = (!h.health || h.health.opts.absorbable) && canAbsorb(r, ratio, h.size) && !(h.def.boss && this.policy === 'break');
      if (absorbable || (boss?.hittable && !boss.health) || (this.breakable(h) && !(h.def.boss && this.policy === 'grow'))) {
        // A stunned boss a Dash would hurt is worth crossing the Room for (the stun is short), and
        // comes before anything nearer (its minis).
        const key = h.def.boss && h.health ? -1 : d;
        if (key < chaseD && (d < chaseRange || (h.def.boss && h.health)) && (h.def.boss || !this.pastBoss(h.x, h.z, bossFeeding))) {
          chase = h;
          chaseD = key;
        }
        continue;
      }
      const spray = h.def.id === 'spray_bottle' || h.def.id === 'pressure_washer' || h.def.id === 'crop_duster' || h.def.id === 'volcano' || h.def.id === 'sunspot' ? (h as SprayBottle) : null;
      const sprayReach = spray && spray.def.id !== 'spray_bottle' ? tierValue(spray.cfg.range, this.run.tier) + r : 300;
      if (spray && d < sprayReach && (spray.state === 'telegraph' || spray.state === 'firing' || spray.droplets.length > 0)) {
        // Sidestep the aim lane (a player sees the red lane).
        const fx = Math.sin(spray.yaw);
        const fz = Math.cos(spray.yaw);
        const side = fx * dz - fz * dx >= 0 ? 1 : -1;
        x += -fz * side * 2;
        z += fx * side * 2;
      }
      if (h instanceof Pulsar && (h.state === 'telegraph' || h.state === 'firing')) {
        // Leave the lit beams' reach (a player sees the red lanes and the amber wedges they will sweep).
        const range = tierValue(h.cfg.range, this.run.tier);
        if (d < range + r * 2) {
          x += (dx / d) * 4;
          z += (dz / d) * 4;
          if (inBeam(dx, dz, r * 2, h.beamYaw, range, h.cfg.beamWidth) || h.state === 'firing') urgent = true;
        }
      }
      if (h instanceof GammaRayBurst && (h.state === 'telegraph' || h.state === 'firing')) {
        // Step off the locked lane (a player sees the violet lane blinking).
        const range = h.cfg.muzzle + tierValue(h.cfg.range, this.run.tier);
        if (inBurst(dx, dz, r * 1.6, h.aimYaw, h.cfg.muzzle, range, h.cfg.beamWidth)) {
          const fx = Math.sin(h.aimYaw);
          const fz = Math.cos(h.aimYaw);
          const side = fx * dz - fz * dx >= 0 ? 1 : -1;
          x += -fz * side * 4;
          z += fx * side * 4;
          urgent = true;
        }
      }
      const vac = h.def.id === 'upright_vacuum' || h.def.id === 'litter_vacuum' ? (h as UprightVacuum) : null;
      if (vac && vac.state !== 'off') {
        // Step out of the (telegraphed) suction cone sideways and back.
        const c = vac.cfg;
        const it = { x: vac.x + Math.sin(vac.yaw) * vac.size * c.nozzleOffset, z: vac.z + Math.cos(vac.yaw) * vac.size * c.nozzleOffset };
        if (inCone(it.x, it.z, vac.yaw, c.coneHalfAngle + 0.25, c.coneRange * 1.3, bunny.x, bunny.z, r)) {
          const fx = Math.sin(vac.yaw);
          const fz = Math.cos(vac.yaw);
          const side = fx * dz - fz * dx >= 0 ? 1 : -1;
          x += (-fz * side * 2.5 + (dx / d) * 1.5) * 4;
          z += (fx * side * 2.5 + (dz / d) * 1.5) * 4;
          urgent = vac.state === 'on';
        }
      }
      const broom = h.def.id === 'broom' ? (h as Broom) : null;
      if (broom && broom.state !== 'idle') {
        const bx = bunny.x - broom.pivotX;
        const bz = bunny.z - broom.pivotZ;
        const bd = Math.hypot(bx, bz) || 1;
        const reachB = BROOM.sweepRadius + BROOM.headRadius + r + 10;
        if (bd < reachB) {
          x += (bx / bd) * 3;
          z += (bz / bd) * 3;
          urgent = true;
        }
      }
      if (boss && (boss.ashState !== 'idle' || boss.ash.length > 0) && this.inAshLane(boss, 2)) {
        // Sidestep the Incinerator's ash lane (a player sees the amber lane).
        const fx = Math.sin(boss.ashYaw);
        const fz = Math.cos(boss.ashYaw);
        const side = fx * dz - fz * dx >= 0 ? 1 : -1;
        x += -fz * side * 2;
        z += fx * side * 2;
      }
      if (h instanceof SagittariusA && d > 30 && h.state !== 'intro') {
        // Stay in the fight (a player keeps it on screen): drift back towards it, outside its pull.
        x -= (dx / d) * 1.2;
        z -= (dz / d) * 1.2;
      }
      if (boss && (boss.state === 'telegraph' || boss.state === 'charge')) {
        const fx = Math.sin(boss.yaw);
        const fz = Math.cos(boss.yaw);
        const side = fx * dz - fz * dx >= 0 ? 1 : -1;
        x += -fz * side * 3;
        z += fx * side * 3;
        urgent = boss.state === 'charge' || d < 200 / this.run.unit;
        continue;
      }
      // Real cm floors (30 cm) are divided by the Area's unit (10 m per unit in the Region). A boss
      // the Bunny is too small to hurt is given a wide berth while it feeds (a narrower one while it
      // grows the boss out: it feeds for the whole fight, and the wide one pinned it to the walls).
      // While feeding, the bot only keeps off the body of a stunned boss (it does no contact damage;
      // a wide berth round one stunned beside a corner pinned the bot there, stun after stun), and of
      // any boss for a few seconds after it got stuck (BOSS_UNPIN_SECONDS), so it can slip away.
      const calm = !!h.def.boss && (isStunned(h) || this.run.time < this.unpinUntil);
      const berth = feeding ? (calm ? STUNNED_BERTH_RADII : this.policy === 'grow' ? GROW_BERTH_RADII : 8) : 3;
      const danger = reach + Math.max(30 / this.run.unit, r * berth);
      if (d < danger) this.nearDanger.push({ x: -dx / d, z: -dz / d });
      if (d < danger) {
        const w = (danger - d) / (danger - reach * 0.9);
        x += (dx / d) * w * 4;
        z += (dz / d) * w * 4;
        if (d < reach + r) urgent = true;
        if (boss && feeding && this.policy === 'grow') {
          // Kite round it towards the middle of the house rather than straight back into a wall.
          const bd = this.run.house.bounds;
          const cx = (bd.minX + bd.maxX) / 2 - bunny.x;
          const cz = (bd.minZ + bd.maxZ) / 2 - bunny.z;
          const side = -dz * cx + dx * cz >= 0 ? 1 : -1;
          x += (-dz / d) * side * w * 3;
          z += (dx / d) * side * w * 3;
          if (d < reach + r * 2.5) urgent = true;
        }
      }
    }
    return { x, z, urgent, chase, near: this.nearDanger };
  }

  /**
   * Policy 'grow', with the boss within ESCAPE_RADII of it: steer for open floor (on the planner's
   * grid, so round walls and furniture rather than into them) that gets furthest from the boss for
   * the path it takes. False when the boss is further off or no point is reachable.
   */
  private escape(boss: Hazard): boolean {
    const b = this.run.bunny;
    const r = b.radius;
    const gap = Math.hypot(boss.x - b.x, boss.z - b.z) - bodyRadius(boss) - r;
    if (gap > r * ESCAPE_RADII) return false;
    let best: { x: number; z: number } | null = null;
    let bestScore = -Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = b.x + Math.cos(a) * r * 5;
      const z = b.z + Math.sin(a) * r * 5;
      const path = this.planner.pathTo(x, z, r * 0.5);
      if (path < 0) continue;
      const score = Math.hypot(x - boss.x, z - boss.z) - path * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    const steer = best && this.planner.steerTo(best.x, best.z, r * 0.5);
    if (!steer) return false;
    this.steer = steer;
    this.target = null;
    this.escaping = true;
    return true;
  }

  /**
   * While it feeds (`feeding`) with a boss about that is not stunned, (x, z) lies beside the boss
   * (within BOSS_SHY_RADII Bunny radii of its body) or past it: left alone, since the bot keeps the
   * boss at a distance (hazardSteer) and would stall between the two.
   */
  private pastBoss(x: number, z: number, feeding: boolean): boolean {
    if (!feeding || this.run.time < this.unpinUntil) return false;
    const b = this.run.bunny;
    const boss = this.run.hazards.hazards.find((h) => h.def.boss && !h.dead && h.health && !isStunned(h));
    return !!boss && segmentGap(b.x, b.z, x, z, boss.x, boss.z) < bodyRadius(boss) + b.radius * BOSS_SHY_RADII;
  }

  /**
   * Worth Dashing into `h` now (`healthDashes`, the HUD's hit pips): it has health, the Dash is
   * ready, and it is a stunned boss a Dash would hurt, or another Hazard that breaks in at most
   * CHASE_MAX_DASHES (a bigger one is kept away from, as a player reading its pips would).
   */
  private breakable(h: Hazard): boolean {
    const hp = h.health;
    const b = this.run.bunny;
    if (!hp || b.dashCooldownLeft > 0.3) return false;
    const dashes = healthDashes(b.radius, hp);
    if (dashes === null) return false;
    return h.def.boss ? isStunned(h) : dashes <= CHASE_MAX_DASHES;
  }

  /**
   * (x, z) is in a pocket: no floor that a Bunny POCKET_GROWTH × its size fits on and that joins the
   * rest of the layout lies within `reach`. A bot that fed in a pocket (between a bed, a desk and the
   * walls) grew too big for its way out and stayed there for minutes.
   */
  private inPocket(x: number, z: number, reach: number): boolean {
    const r = this.run.bunny.radius;
    const p = this.pocketTest;
    if (!p || p.layout !== this.run.house || r > p.radius * 1.08 || r < p.radius * 0.92) {
      this.pocketTest = { layout: this.run.house, radius: r, test: mainFloor(this.run.house, r * 1.05 * POCKET_GROWTH) };
    }
    const test = this.pocketTest!.test;
    // No grid, or no floor that size fits on anywhere: nothing counts as a pocket.
    return !!test && test !== NO_MAIN_FLOOR && !test(x, z, reach);
  }

  private pickTarget(): void {
    const { bunny, debris, house } = this.run;
    const r = bunny.radius;
    const ratio = bunny.stats.get('absorbRatio');
    this.planner.ensure();
    this.planner.flood();
    // Too small for a Dash to hurt the boss: feed, looking further and putting Tufts and scrap first
    // (they don't last). Growing it out (policy 'grow'): feed until it can be absorbed. Breaking it
    // (policy 'break'): once a Dash hurts it, only any-size Debris (Tufts, scrap, its parts).
    const healthBoss = this.run.hazards.hazards.find((h) => h.def.boss && !h.dead && h.health);
    const feed = !!healthBoss && (this.policy === 'grow' ? !canAbsorb(r, ratio, healthBoss.size) : healthDashes(r, healthBoss.health!) === null);
    const anySizeOnly = !!healthBoss && this.policy === 'break' && !feed;
    const pastBoss = (x: number, z: number) => this.pastBoss(x, z, feed);
    // Growing it out with the boss closing in: get away along the floor first.
    this.escaping = false;
    if (feed && this.policy === 'grow' && healthBoss && !isStunned(healthBoss) && this.run.time >= this.unpinUntil && this.escape(healthBoss)) return;
    const near = debris.query(bunny.x, bunny.z, viewRadiusFor(r, this.run.tier) * sight * (feed ? 1.5 : 1));
    // Against Sagittarius A*, leave star clusters for it to choke on (two quickly stun it).
    const sgr = this.run.hazards.hazards.find((h): h is SagittariusA => h instanceof SagittariusA && !h.dead && !canAbsorb(r, ratio, h.size));
    let best: Debris | null = null;
    let bestScore = 0;
    for (const d of near) {
      if (!canAbsorbDebris(bunny, d) || (anySizeOnly && !d.anySize) || (sgr && sgr.sgr.clusters.meals[d.type.id] !== undefined) || (this.blacklist.get(d.id) ?? 0) > this.run.time || !reachableBy(house, d.x, d.z, d.size, r) || pastBoss(d.x, d.z)) continue;
      if (this.inPocket(d.x, d.z, r + d.size)) continue;
      const crow = Math.hypot(d.x - bunny.x, d.z - bunny.z);
      const worth = (eatNear ? 1 : (d.size / r) ** 3 * d.type.mass) * (feed && d.anySize ? 3 : 1);
      const quick = worth / (crow + r);
      if (quick <= bestScore) continue; // path length >= straight line, so it can't win
      const path = this.planner.pathTo(d.x, d.z, r + d.size);
      if (path < 0) continue;
      const score = worth / (path + r);
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    // Pickups are worth a detour (a short one while the Expansion drains the bar).
    const detour = this.run.hazards.hazards.some((h) => h instanceof TheExpansion && !h.dead) ? 0.2 : 0.6;
    // Lint's Decoy holds 3 % of its volume: once it has had DECOY_LURE_TIME s to draw the threat, roll back over it.
    const decoy = (getAbilitySystem(this.run)?.controller as DecoyAbility | undefined)?.decoy;
    const detours: Array<{ key: object; x: number; z: number; radius: number }> = [];
    if (decoy && decoy.armed && decoy.age >= DECOY_LURE_TIME) detours.push({ key: decoy, x: decoy.x, z: decoy.z, radius: decoy.radius });
    for (const p of this.run.pickups.floor) detours.push({ key: p, x: p.x, z: p.z, radius: p.radius });
    for (const p of detours) {
      if (pastBoss(p.x, p.z)) continue;
      // One it has headed for a while without getting there (past a Hazard it keeps away from, like a
      // Decoy a boss is clogged on): leave it for a bit.
      if ((this.detourGiveUp.get(p.key) ?? 0) > this.run.time) continue;
      const path = this.planner.pathTo(p.x, p.z, r + p.radius);
      if (path >= 0 && path < viewRadiusFor(r, this.run.tier) * detour) {
        if (this.detour !== p.key) {
          this.detour = p.key;
          this.detourSince = this.run.time;
        } else if (this.run.time - this.detourSince > DETOUR_GIVE_UP) {
          this.detourGiveUp.set(p.key, this.run.time + DETOUR_GIVE_UP * 3);
          continue;
        }
        this.steer = this.planner.steerTo(p.x, p.z, r + p.radius);
        this.target = null;
        return;
      }
    }
    this.detour = null;
    if (traceAt !== undefined && this.run.time > traceAt && this.run.time < traceAt + 1) {
      const ab = near.filter((d) => canAbsorb(r, ratio, d.size) && !debrisLocked(bunny, d));
      const reach = ab.filter((d) => reachableBy(house, d.x, d.z, d.size, r));
      const path = reach.filter((d) => this.planner.pathTo(d.x, d.z, r + d.size) >= 0);
      console.log(`  pick t=${this.run.time.toFixed(1)} r=${r.toFixed(1)} pos=(${bunny.x.toFixed(0)},${bunny.z.toFixed(0)}) near=${near.length} absorbable=${ab.length} reachable=${reach.length} pathable=${path.length} best=${best?.type.id} cell=${this.planner.cell.toFixed(1)} startFree=${this.planner.debugStart()}`);
      for (const d of reach.slice(0, 5)) console.log(`    ${d.type.id} s=${d.size.toFixed(1)} (${d.x.toFixed(0)},${d.z.toFixed(0)})`);
    }
    // Boxed in on the grid (the flood reached next to nothing): head straight for the best Debris in view.
    if (!best && this.planner.reached < BOXED_IN_CELLS) {
      for (const d of near) {
        if (!canAbsorbDebris(bunny, d) || (anySizeOnly && !d.anySize) || (sgr && sgr.sgr.clusters.meals[d.type.id] !== undefined) || (this.blacklist.get(d.id) ?? 0) > this.run.time || pastBoss(d.x, d.z)) continue;
        const worth = (d.size / r) ** 3 * d.type.mass * (feed && d.anySize ? 3 : 1);
        const score = worth / (Math.hypot(d.x - bunny.x, d.z - bunny.z) + r);
        if (score > bestScore) {
          bestScore = score;
          best = d;
        }
      }
      if (best) {
        this.target = best;
        this.steer = { x: best.x, z: best.z };
        return;
      }
    }
    this.target = best;
    this.steer = best ? this.planner.steerTo(best.x, best.z, r + best.size) : null;
    if (!best) {
      // Nothing in view: head for the farthest reachable floor in a random direction.
      const a = this.rng.range(0, Math.PI * 2);
      const tx = bunny.x + Math.cos(a) * viewRadiusFor(r, this.run.tier) * 1.2;
      const tz = bunny.z + Math.sin(a) * viewRadiusFor(r, this.run.tier) * 1.2;
      this.steer = this.planner.steerTo(tx, tz, viewRadiusFor(r, this.run.tier));
    }
  }

  /** True if the boss's telegraphed (or running) charge lane covers the Bunny. */
  private laneCrosses(boss: RoboVac9000, pad = 1): boolean {
    const b = this.run.bunny;
    const fx = Math.sin(boss.yaw);
    const fz = Math.cos(boss.yaw);
    const dx = b.x - boss.x;
    const dz = b.z - boss.z;
    const along = dx * fx + dz * fz;
    const side = Math.abs(dx * fz - dz * fx);
    return along > -b.radius && along < boss.cfg.chargeDistance + b.radius && side < (boss.cfg.contactRadius * boss.scale + b.radius) * pad;
  }

  /** True if the boss's locked ash lane (from its centre, `pad` × the pellet + Bunny width) covers the Bunny. */
  private inAshLane(boss: RoboVac9000, pad = 1): boolean {
    const a = boss.cfg.ash;
    if (!a) return false;
    const b = this.run.bunny;
    const dx = b.x - boss.x;
    const dz = b.z - boss.z;
    const along = dx * Math.sin(boss.ashYaw) + dz * Math.cos(boss.ashYaw);
    const side = Math.abs(dx * Math.cos(boss.ashYaw) - dz * Math.sin(boss.ashYaw));
    return along > -b.radius && along < a.range + b.radius && side < (a.radius + b.radius) * pad + along * a.spread;
  }

  /** A non-boss Hazard that an Amass would swallow on contact (`amassSwallows`: its last pip) has its edge within AMASS_SWALLOW_RANGE r. */
  private swallowNear(): boolean {
    const { bunny, hazards } = this.run;
    const r = bunny.radius;
    const ratio = bunny.stats.get('absorbRatio');
    const absorbRatio = getAbilitySystem(this.run)?.params.amass.absorbRatio ?? 0;
    // In a boss fight Amass is for the boss's charge lane: swallowing its minions held the channel and stalled the fight.
    if (hazards.hazards.some((h) => !h.dead && h instanceof RoboVac9000)) return false;
    return hazards.hazards.some((h) => {
      if (!amassSwallows(r, h, absorbRatio)) return false;
      // Same rule as HazardManager: a Hazard with health is absorbed by size only when its health options allow it.
      if ((!h.health || h.health.opts.absorbable) && canAbsorb(r, ratio, h.size)) return false;
      const hr = h.shape.kind === 'circle' ? h.shape.radius : Math.max(h.shape.halfW, h.shape.halfD);
      return Math.hypot(h.x - bunny.x, h.z - bunny.z) - r - hr < AMASS_SWALLOW_RANGE * r;
    });
  }

  /** At least AMASS_FEED_COUNT absorbable Debris lie within AMASS_FEED_RANGE r: worth a gravity well. */
  private debrisRich(): boolean {
    const { bunny, debris } = this.run;
    const r = bunny.radius;
    const ratio = bunny.stats.get('absorbRatio');
    let n = 0;
    for (const d of debris.query(bunny.x, bunny.z, AMASS_FEED_RANGE * r)) {
      if (canAbsorb(r, ratio, d.size) && !debrisLocked(bunny, d) && ++n >= AMASS_FEED_COUNT) return true;
    }
    return false;
  }

  /** A Broom sweep, vacuum / blower cone or spray lane (of the given kinds) is about to hit the Bunny. */
  private imminentHit(kinds: ReadonlySet<'vacuum' | 'spray' | 'broom'> = ALL_HITS): boolean {
    const { bunny, hazards } = this.run;
    const r = bunny.radius;
    for (const h of hazards.hazards) {
      if (h.dead || h.intangible || canAbsorb(r, bunny.stats.get('absorbRatio'), h.size) || h.stunnedFor) continue;
      if (h instanceof UprightVacuumClass && h.state !== 'off' && kinds.has('vacuum')) {
        const c = h.cfg;
        const it = { x: h.x + Math.sin(h.yaw) * h.size * c.nozzleOffset, z: h.z + Math.cos(h.yaw) * h.size * c.nozzleOffset };
        if (inCone(it.x, it.z, h.yaw, c.coneHalfAngle, c.coneRange * 1.1, bunny.x, bunny.z, r)) return true;
      } else if (h instanceof SprayBottleClass && (h.state === 'telegraph' || h.state === 'firing') && kinds.has('spray')) {
        const range = tierValue(h.cfg.range, this.run.tier);
        const dx = bunny.x - h.x;
        const dz = bunny.z - h.z;
        const along = dx * Math.sin(h.yaw) + dz * Math.cos(h.yaw);
        const side = Math.abs(dx * Math.cos(h.yaw) - dz * Math.sin(h.yaw));
        if (along > 0 && along < range + r && side < r + h.cfg.dropletRadius * 3) return true;
      } else if (h instanceof RoboVac9000 && kinds.has('spray') && h.ashState !== 'idle' && this.inAshLane(h)) {
        return true;
      } else if (h instanceof BroomClass && h.state !== 'idle' && kinds.has('broom')) {
        if (Math.hypot(bunny.x - h.pivotX, bunny.z - h.pivotZ) < BROOM.sweepRadius + BROOM.headRadius + r) return true;
      }
    }
    return false;
  }

  /** Ability policy (see file header): the `ability` edge and `abilityHeld` for this tick. */
  private abilityInput(): { ability: boolean; abilityHeld: boolean } {
    const sys = getAbilitySystem(this.run);
    if (!sys) return { ability: false, abilityHeld: false };
    const { bunny, hazards } = this.run;
    const bosses = hazards.hazards.filter((h): h is RoboVac9000 => !h.dead && h instanceof RoboVac9000);
    if (sys.data.id === 'decoy') {
      const ctl = sys.controller as DecoyAbility;
      // canShed: off cooldown, and its 3 % cost would not take Lint below the Core.
      if (!ctl.canShed) return { ability: false, abilityHeld: false };
      // A boss charge lane crossing Lint (the charge goes for the Decoy), or a hunting boss about to
      // reach Lint (it runs into the Decoy and clogs: a stunned boss to Dash).
      const bossAim = bosses.some((b) => (b.state === 'telegraph' && this.laneCrosses(b)) || (b.state === 'hunt' && Math.hypot(b.x - bunny.x, b.z - bunny.z) - b.cfg.contactRadius * b.scale - bunny.radius < bunny.radius * DECOY_HUNT_GAP));
      const broomAim = hazards.hazards.some((h) => {
        if (h.dead || h.def.id !== 'broom') return false;
        const br = h as Broom;
        return br.state === 'telegraph' && Math.hypot(bunny.x - br.pivotX, bunny.z - br.pivotZ) < BROOM.aggroRange + bunny.radius;
      });
      return { ability: bossAim || broomAim || (decoyPolicy === 'defend' && this.imminentHit(LURED_HITS)), abilityHeld: false };
    }
    if (sys.data.id === 'amass') {
      const ctl = sys.controller as AmassAbility;
      const crossed = bosses.some((b) => (b.state === 'telegraph' || b.state === 'charge') && this.laneCrosses(b));
      // Outgrowing the boss: no Amass in its charge lane while the crash deals damage (bossCrashDashes,
      // 1 Dash), and let go if one crosses. A pure policy may use what deals the boss no damage.
      const crashHurts = sys.params.amass.bossCrashDashes > 0;
      const lane = crossed && (this.policy !== 'grow' || !crashHurts);
      const dodge = this.policy === 'grow' && crossed && crashHurts;
      // Breaking the boss: once a Dash hurts it, no gravity wells for Debris (growth is the other path).
      const breakOnly = this.policy === 'break' && bosses.some((b) => b.health && healthDashes(bunny.radius, b.health) !== null);
      const feed = amassPolicy === 'feed' && !dodge && !breakOnly && (this.swallowNear() || this.debrisRich());
      // Suction pulls harder while channelling: let go (or don't start) when a vacuum cone is about to catch us.
      const vacuum = this.imminentHit(VACUUM_HITS);
      if (ctl.active) {
        // Hold through a boss charge; when feeding, hold to the end unless a vacuum threatens.
        const keep = lane || (amassPolicy === 'feed' && !vacuum && !dodge && !breakOnly);
        return { ability: false, abilityHeld: keep };
      }
      const go = (lane || (feed && !vacuum)) && ctl.canStart;
      return { ability: go, abilityHeld: go };
    }
    const ctl = sys.controller as DischargeAbility;
    // Outgrowing the boss: no Discharge at it while it deals damage (bossDashes). At 0 it only stuns
    // a boss, a defensive tool the grow-only bot uses like the break-only one.
    const hurtsBoss = sys.params.discharge.bossDashes > 0;
    return { ability: ctl.ready && ctl.target !== null && !(this.policy === 'grow' && ctl.target.def.boss && hurtsBoss), abilityHeld: false };
  }

  sample(): InputState {
    const s = this.move();
    return withHazards ? { ...s, ...this.abilityInput() } : s;
  }

  private move(): InputState {
    const dt = 1 / 60;
    const { bunny } = this.run;
    this.replan -= dt;
    this.dashTimer -= dt;
    this.stuckTimer += dt;
    const avoid: ReturnType<Bot['hazardSteer']> = withHazards ? this.hazardSteer() : { x: 0, z: 0, urgent: false, chase: null, near: [] };
    let chaseSteer: { x: number; z: number } | null = null;
    if (avoid.chase && (this.chaseGiveUp.get(avoid.chase.id) ?? 0) <= this.run.time) {
      // A rebuilt grid has no flood yet (its dist/parent are zeros): flood it before steering on it.
      if (this.planner.ensure() || this.replan <= 0) {
        this.replan = 0.3;
        this.planner.flood();
      }
      const c = avoid.chase;
      // Come at a Hazard's weak point (its rear and sides, the ends of a Lint Roller, a Broom head's
      // sides: `weakPointBearing`), unless it is stunned or its whole body is one.
      // A boss it can absorb is simply touched: head for its middle, not round to its rear.
      const swallow = !!c.def.boss && (!c.health || c.health.opts.absorbable) && canAbsorb(bunny.radius, bunny.stats.get('absorbRatio'), c.size);
      const weak = swallow ? null : weakPointBearing(c, bunny.x, bunny.z, bunny.weakPointWiden);
      const off = bodyRadius(c) + bunny.radius * 1.2;
      const tx = weak === null ? c.x : c.x + Math.sin(weak) * off;
      const tz = weak === null ? c.z : c.z + Math.cos(weak) * off;
      chaseSteer = this.planner.steerTo(tx, tz, weak === null ? bunny.radius + bodyRadius(c) : bunny.radius);
      // Boxed in on the grid (see pickTarget): head straight for it.
      if (!chaseSteer && this.planner.reached < BOXED_IN_CELLS) chaseSteer = { x: tx, z: tz };
      this.chaseTime += dt;
      if (!chaseSteer || this.chaseTime > 12) {
        this.chaseGiveUp.set(avoid.chase.id, this.run.time + 8);
        this.chaseTime = 0;
        chaseSteer = null;
      }
    } else this.chaseTime = 0;
    if (avoid.chase && chaseSteer) {
      const dx = chaseSteer.x - bunny.x;
      const dz = chaseSteer.z - bunny.z;
      const d = Math.hypot(dx, dz) || 1;
      // Don't chase through a Hazard that hurts.
      if (!(avoid.near ?? []).some((n) => (dx / d) * n.x + (dz / d) * n.z > 0.3)) {
        const c = avoid.chase;
        // A Hazard with health: Dash once the Bunny is close and on its weak point (or it is stunned).
        const gap = Math.hypot(c.x - bunny.x, c.z - bunny.z) - bodyRadius(c) - bunny.radius;
        const strike = !!c.health && !(c.def.boss && this.policy === 'grow') && gap < bunny.radius * 2.5 && (isStunned(c) || (c.inWeakPoint?.(bunny.x, bunny.z, bunny.weakPointWiden) ?? false));
        if (strike) {
          const sx = c.x - bunny.x;
          const sz = c.z - bunny.z;
          const sd = Math.hypot(sx, sz) || 1;
          return { moveX: sx / sd, moveZ: sz / sd, dash: bunny.dashCooldownLeft <= 0 };
        }
        const dash = this.dashTimer <= 0 && d > bunny.radius * 3 && !c.health;
        if (dash) this.dashTimer = 1;
        return { moveX: dx / d, moveZ: dz / d, dash };
      }
    }
    if (this.stuckTimer > 0.8) {
      const moved = Math.hypot(bunny.x - this.lastPos.x, bunny.z - this.lastPos.z);
      if (moved < bunny.radius * 0.5) {
        const a = this.rng.range(0, Math.PI * 2);
        this.wanderDir = { x: Math.cos(a), z: Math.sin(a) };
        this.wander = 0.4;
        if (this.target) this.blacklist.set(this.target.id, this.run.time + 10);
        this.target = null;
        this.replan = 0;
        this.unpinUntil = this.run.time + BOSS_UNPIN_SECONDS;
      }
      this.lastPos = { x: bunny.x, z: bunny.z };
      this.stuckTimer = 0;
    }
    let mx = 0;
    let mz = 0;
    if (this.wander > 0) {
      this.wander -= dt;
      mx = this.wanderDir.x;
      mz = this.wanderDir.z;
    } else {
      if (this.replan <= 0 || (this.target && !this.target.alive)) {
        this.replan = 0.3;
        this.pickTarget();
      }
      if (!this.target) this.starved += dt;
      if (this.steer) {
        const dx = this.steer.x - bunny.x;
        const dz = this.steer.z - bunny.z;
        const d = Math.hypot(dx, dz) || 1;
        mx = dx / d;
        mz = dz / d;
      }
    }
    // Never steer towards a Hazard we're close to.
    for (const n of avoid.near ?? []) {
      const dot = mx * n.x + mz * n.z;
      if (dot > 0) {
        mx -= dot * n.x;
        mz -= dot * n.z;
      }
    }
    // Escaping along the planner's path: the Hazards' push only nudges (it pressed the bot into walls).
    const push = this.escaping ? 0.5 : 1;
    mx += avoid.x * push;
    mz += avoid.z * push;
    // A Room's open Door: keep off it until the bot means to go through (it skips the walk then).
    const f = this.run.floor;
    const exit = this.run.house.exit;
    if (f && !f.isBossRoom && exit?.open) {
      const ex = (exit.rect.minX + exit.rect.maxX) / 2 - bunny.x;
      const ez = (exit.rect.minZ + exit.rect.maxZ) / 2 - bunny.z;
      const ed = Math.hypot(ex, ez) || 1;
      if (ed < bunny.radius * 4 + 60) {
        mx -= (ex / ed) * 3;
        mz -= (ez / ed) * 3;
      }
    }
    const m = Math.hypot(mx, mz) || 1;
    // No dodge Dash that would land it in a pocket (one flung a Bunny through a gap it then grew too big to leave).
    const pocketAhead = () => [1, 2, 3, 4, 5].some((k) => this.inPocket(bunny.x + (mx / m) * bunny.radius * k, bunny.z + (mz / m) * bunny.radius * k, bunny.radius * 0.5));
    const dash = avoid.urgent && this.dashTimer <= 0 && !pocketAhead();
    if (dash) this.dashTimer = 1;
    return { moveX: mx / m, moveZ: mz / m, dash };
  }
}

const fmt = (s: number | undefined) => (s === undefined ? '  -  ' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
interface Validation {
  /** Submissions checked / rejected. */
  checked: number;
  rejected: string[];
  /** Highest radius reached ÷ radius allowed for the time: Run board, and per Area board. */
  runHeadroom: number;
  areaHeadroom: Record<string, number>;
}
const summary: Record<
  string,
  { tiers: number[][]; ends: number[]; fluff: number[]; wins: number; deaths: number; n: number; floor: { runs: number; cleared: number[]; died: number; timeout: number; reached: number[]; roomTimes: number[][]; bossTimes: number[]; rows: number[]; kinds: Record<string, number>; deathKinds: Record<string, number>; deathRows: Record<string, number>; hitCore: Record<string, number[]>; waves: { survived: number; broken: number }; perks: number[]; trinkets: number[]; lintEarned: number[]; lintSpent: number[]; lintLeft: number[]; lintSurplus: number[]; bought: Record<string, number>; kindTimes: Record<string, number[]>; setBonuses: number[]; builds: string[] }; fights: Record<string, number>; kills: Record<string, number>; abilityUses: number; stuns: Record<string, number>; loadout: Loadout; v: Validation; acts: Record<string, number[]>; expansion: number[]; rips: number; expansionDeaths: number; growth: Record<string, number[][]> }
> = {};
const BOSS_IDS = AREA_ORDER.map((a) => AREA_BOSSES[a].id);
const modifiers = upgradeModifiers(upgrades);

/** Validates the submissions a finished Run would post (--validate). */
function validateRun(run: Run, v: Validation, label: string): void {
  const stats = run.getStats();
  const reason = run.endReason ?? 'quit';
  const sub = submissionFromRun(stats, reason, 'Sim Bot', 'sim-bot-run');
  const res = validateSubmission(sub);
  v.checked++;
  if (!res.ok) v.rejected.push(`${label} run board: ${res.field}: ${res.message} (r=${sub.maxRadius} t=${(sub.durationMs / 1000).toFixed(0)}s)`);
  v.runHeadroom = Math.max(v.runHeadroom, progressRadius(sub.maxRadius) / runRadiusAllowed(sub.durationMs / 1000));
  for (const a of stats.areas ?? []) {
    if (!a.cleared) continue;
    const as = areaSubmission(a, stats.characterId, stats.difficulty, 'Sim Bot', 'sim-bot-run', stats.loadout);
    const ar = validateAreaSubmission(as);
    v.checked++;
    if (!ar.ok) v.rejected.push(`${label} ${a.area} board: ${ar.field}: ${ar.message} (in=${as.radiusIn} max=${as.maxRadius} t=${(as.durationMs / 1000).toFixed(0)}s)`);
    v.areaHeadroom[a.area] = Math.max(v.areaHeadroom[a.area] ?? 0, as.maxRadius / areaRadiusAllowed(a.area, as.radiusIn, as.durationMs / 1000));
  }
}

/** --boss and the boss parity check: a House Run straight into the Boss Room, at the size its Doors would let through with a maximum (they have none). */
function enterBossRoom(run: Run): void {
  if (!run.floor) {
    run.bunny.setRadius(bossArrivalRadius('house', run.bunny.stats.get('absorbRatio')) * 1.02);
    return;
  }
  while (run.floor && !run.floor.isBossRoom) {
    run.floor.goalProgress = run.floor.goalTarget;
    run.bunny.setRadius(run.floor.window.min);
    run.openDoor();
    run.passDoor();
  }
  const into = run.floor.graph.windows[run.floor.row]!;
  run.bunny.setRadius(into.min * run.floor.graph.plan.windowWidth * 0.95);
}

for (const characterId of parityOnly ? [] : chars) {
  const loadout = loadoutFor(characterId);
  const sum = (summary[characterId] = {
    tiers: TIERS.map((): number[] => []),
    ends: [] as number[],
    fluff: [] as number[],
    wins: 0,
    deaths: 0,
    n: 0,
    /** Floor Runs (House starts): clear times, deaths, timeouts, map rows reached (count per row), seconds per row and in the Boss Room (clears), rows per Floor, Rooms entered by type, deaths by Room type and by map row ("row/rows"), the Bunny's radius ÷ the Room's Core when each hit landed (by map row), Ambush waves survived / broken, Perks picked per Run. */
    floor: { runs: 0, cleared: [] as number[], died: 0, timeout: 0, reached: [] as number[], roomTimes: [] as number[][], bossTimes: [] as number[], rows: [] as number[], kinds: {} as Record<string, number>, deathKinds: {} as Record<string, number>, deathRows: {} as Record<string, number>, hitCore: {} as Record<string, number[]>, waves: { survived: 0, broken: 0 }, perks: [] as number[], trinkets: [] as number[], lintEarned: [] as number[], lintSpent: [] as number[], lintLeft: [] as number[], lintSurplus: [] as number[], bought: {} as Record<string, number>, kindTimes: {} as Record<string, number[]>, setBonuses: [] as number[], builds: [] as string[] },
    fights: {} as Record<string, number>,
    kills: {} as Record<string, number>,
    abilityUses: 0,
    /** Boss stuns by cause (wall crashes, Sagittarius A*'s indigestion, Abilities). */
    stuns: {} as Record<string, number>,
    loadout,
    v: { checked: 0, rejected: [], runHeadroom: 0, areaHeadroom: {} },
    acts: {} as Record<string, number[]>,
    /** The Expansion: fight lengths (spawn → collapse), Big Rips, deaths while it was alive. */
    expansion: [] as number[],
    rips: 0,
    expansionDeaths: 0,
    /** --no-boss: per Area, per GROWTH_SHARES entry, seconds from that share of the boss's absorb radius to all of it. */
    growth: {} as Record<string, number[][]>,
  });
  for (const seed of seeds) {
    const events = new EventBus();
    // --no-hazards: pure growth, so neither Hazards nor Pickups spawn.
    const run = createRun(events, { seed, characterId, difficulty, modifiers, unlocks, perks: fixedPerks, trinkets: fixedTrinkets, area: startArea, loadout }, { hazards: withHazards, pickups: withHazards, abilities: withAbility });
    if (startRadius !== undefined) run.bunny.setRadius(startRadius);
    events.on('hazardSpawned', (e) => {
      if (BOSS_IDS.includes(e.defId)) sum.fights[e.defId] = (sum.fights[e.defId] ?? 0) + 1;
    });
    events.on('bossDefeated', (e) => (sum.kills[e.defId] = (sum.kills[e.defId] ?? 0) + 1));
    events.on('abilityUsed', () => sum.abilityUses++);
    events.on('bossStunned', (e) => (sum.stuns[e.cause ?? 'other'] = (sum.stuns[e.cause ?? 'other'] ?? 0) + 1));
    /** Area whose exit just opened (the bot skips the walk to it), or null. */
    let leaveArea: string | null = null;
    const log: string[] = [];
    events.on('exitOpened', (e) => {
      log.push(`${fmt(run.time)} ${e.area} cleared r=${run.bunny.radius.toFixed(1)} → ${run.floor ? 'front door' : 'next area'}`);
      leaveArea = e.area;
    });
    // The Floor: when each Room was entered, its doorway opened and passed (times and reach by map row).
    const onFloor = !!run.floor;
    let roomAt = 0;
    let doorAt = -1;
    let maxRow = 0;
    const roomTimes: number[] = [];
    /** Seconds in each Room entered, by Room type (the last Room's added at the end of the Run). */
    const kindTimes: Array<[RoomKind, number]> = [];
    events.on('doorOpened', (e) => {
      doorAt = run.time;
      log.push(`${fmt(run.time)} ${e.roomId} door open r=${run.bunny.radius.toFixed(1)} goal ${Math.round((run.floor?.goalFraction ?? 0) * 100)}%`);
    });
    events.on('doorPassed', (e) => {
      roomTimes[run.floor?.graph.nodes[e.room]?.row ?? 0] = run.time - roomAt;
      const kind = run.floor?.graph.nodes[e.room]?.room.kind;
      if (kind) kindTimes.push([kind, run.time - roomAt]);
      log.push(`${fmt(run.time)} through ${e.roomId}'s door ${e.door + 1} r=${run.bunny.radius.toFixed(1)}${e.surplus > 0 ? ` (surplus ${Math.round(e.surplus)} → ${e.currency} Lint)` : ''}`);
    });
    let minLogged = false;
    /** Room types entered this Run, in order (the start Room first), for the route and the summary. */
    const route: RoomKind[] = onFloor ? [run.floor!.room.kind] : [];
    /** Perks taken this Run (drafts and the Trader), in order, Lint from Doors' surplus, set bonuses gained. */
    const perksTaken: string[] = [];
    events.on('perkApplied', (e) => perksTaken.push(e.perkId));
    let lintSurplus = 0;
    events.on('currencyChanged', (e) => {
      if (e.source === 'surplus') lintSurplus += e.amount;
    });
    let setBonuses = 0;
    events.on('setBonusGained', () => setBonuses++);
    events.on('roomEntered', (e) => {
      minLogged = false;
      roomAt = run.time;
      doorAt = -1;
      maxRow = Math.max(maxRow, e.row);
      route.push(e.kind);
      log.push(`${fmt(run.time)} entered ${e.roomId} ${run.floor ? roomTitle(run.floor.room) : ''} (row ${e.row + 1}) r=${run.bunny.radius.toFixed(1)} core=${(run.bunny.coreRealRadius / run.bunny.unit).toFixed(1)}`);
    });
    // How close to the Core each hit lands (radius before the hit ÷ the Room's Core), by map row.
    events.on('bunnyDamaged', (e) => {
      const f = run.floor;
      if (!f || bossOnly) return;
      const key = `${f.row + 1}/${f.rowCount}`;
      (sum.floor.hitCore[key] ??= []).push((e.previousRadius * run.bunny.unit) / run.bunny.coreRealRadius);
    });
    events.on('roomRewarded', (e) => log.push(`${fmt(run.time)} ${e.roomId} reward ${e.reward}${e.drafts ? ` (${e.drafts} Perk draft${e.drafts > 1 ? 's' : ''})` : ''}${e.trinketPicks ? ` (${e.trinketPicks} Trinket pick${e.trinketPicks > 1 ? 's' : ''})` : ''}${e.currency ? ` +${e.currency} Lint` : ''}`));
    events.on('trinketTaken', (e) => log.push(`${fmt(run.time)} trinket ${e.trinketId} (${e.source})`));
    events.on('setBonusGained', (e) => log.push(`${fmt(run.time)} set bonus ${e.tag}`));
    // The route policy (scripts/routePolicy.ts): Doors, when to leave a Room, Perk and Trinket picks, the Lint Trader.
    const policy = new RoutePolicy(run, bankPerks);
    // The Stash's Trinket pick: the best-scoring Trinket offered.
    events.on('roomRewarded', () => {
      while (run.trinketPick.active) {
        const id = policy.pickTrinket();
        if (!id || !run.trinketPick.choose(id)) break;
      }
    });
    // The Lint Trader: buy what the policy wants with Lint on entering its Room (and, with mass, on
    // leaving it: see the Room loop below). `bought` counts purchases by item kind and payment.
    const bought: Record<string, number> = {};
    /** Buys the policy's next item; false when it wants nothing more (or can't pay). */
    const buyOne = (withMass: boolean) => {
      const want = nextPurchase(run, withMass);
      const r = want ? run.buy(want.index, want.pay) : null;
      if (!want || !r?.ok) return false;
      const key = `${r.offer.item.kind}${want.pay === 'mass' ? ' (mass)' : ''}`;
      bought[key] = (bought[key] ?? 0) + 1;
      log.push(`${fmt(run.time)} bought ${itemKey(r.offer.item)} for ${r.offer.price} Lint${want.pay === 'mass' ? ' in mass' : ''} (${run.currency} left, r=${run.bunny.radius.toFixed(1)})`);
      return true;
    };
    events.on('roomRewarded', (e) => {
      if (e.reward === 'shop') while (buyOne(false));
    });
    events.on('ambushWave', (e) => log.push(`${fmt(run.time)} ambush wave ${e.wave + 1}/${e.waves} (${e.seconds} s) r=${run.bunny.radius.toFixed(1)}`));
    events.on('ambushWaveEnded', (e) => {
      if (e.broken) sum.floor.waves.broken++;
      else sum.floor.waves.survived++;
      log.push(`${fmt(run.time)} ambush wave ${e.wave + 1} ${e.broken ? 'broken' : 'survived'} r=${run.bunny.radius.toFixed(1)}`);
    });
    events.on('hazardBroken', (e) => log.push(`${fmt(run.time)} broke ${e.defId} (size ${e.size.toFixed(0)}) r=${run.bunny.radius.toFixed(1)}`));
    events.on('areaEntered', (e) => log.push(`${fmt(run.time)} entered ${e.area} r=${run.bunny.radius.toFixed(1)}`));
    events.on('bossDefeated', (e) => log.push(`${fmt(run.time)} ${e.defId} ${e.defId === 'the_expansion' ? 'collapsed' : 'defeated'} r=${run.bunny.radius.toFixed(1)}`));
    events.on('hazardDamaged', (e) => {
      if (e.boss) log.push(`${fmt(run.time)} boss ${e.tooSmall ? 'too small to hurt' : `hit, ${Math.ceil((e.health / e.maxHealth) * 100)}% left`} (r=${run.bunny.radius.toFixed(1)})`);
    });
    let expansionAt = -1;
    events.on('bossSpawned', (e) => {
      if (run.hazards.hazards.some((h) => h.id === e.hazardId && h instanceof TheExpansion)) expansionAt = run.time;
    });
    events.on('bossDefeated', (e) => {
      if (e.defId === 'the_expansion' && expansionAt >= 0) sum.expansion.push(run.time - expansionAt);
      expansionAt = -1;
    });
    let tugLogged = -1;
    events.on('bossTug', (e) => {
      if (run.time - tugLogged < 15) return;
      tugLogged = run.time;
      const boss = run.hazards.hazards.find((h): h is TheExpansion => h instanceof TheExpansion);
      log.push(`${fmt(run.time)} tug gravity=${e.gravity.toFixed(2)} drain=${e.drain.toFixed(3)} H=${e.hubble.toFixed(3)} r=${run.bunny.radius.toFixed(1)} strands=${boss?.strandsSent ?? 0} starved=${bot.starved.toFixed(0)}s at (${run.bunny.x.toFixed(0)},${run.bunny.z.toFixed(0)})`);
    });
    events.on('bossRip', (e) => {
      sum.rips++;
      log.push(`${fmt(run.time)} Big Rip (${e.damaged ? 'hit' : 'blocked'}) r=${run.bunny.radius.toFixed(1)}`);
    });
    events.on('bunnyDied', () => {
      if (expansionAt >= 0) sum.expansionDeaths++;
    });
    const bot = new Bot(run, mainPolicy);
    run.input = bot;
    let bossWon = false;
    if (bossOnly) {
      events.on('bossDefeated', () => (bossWon = true));
      // As in the parity check: a break-only bot's boss cannot be absorbed.
      if (mainPolicy === 'break') events.on('bossSpawned', (e) => {
        const h = run.hazards.hazards.find((x) => x.id === e.hazardId);
        if (h?.health) (h.health.opts as { absorbable?: boolean }).absorbable = false;
      });
      enterBossRoom(run);
    }
    let hits = 0;
    if (withHazards) {
      if (god) {
        // Mass is health: a hit that would end the Run lands nothing.
        run.bunny.damageFilters.push((share) => (run.bunny.wouldDie(share) ? 0 : share));
      }
      // Picks immediately (the Run is never paused), the policy's best: every draft queued, by a Room reward
      // on a Floor (roomRewarded) or a Tier-up off one.
      const pickPerks = () => {
        while (run.perkDraft.active) {
          const pick = policy.pickPerk();
          if (!pick || !run.perkDraft.choose(pick)) break;
          log.push(`${fmt(run.time)} T${run.tier} perk ${pick}`);
        }
      };
      events.on('tierUp', pickPerks);
      events.on('roomRewarded', pickPerks);
      events.on('bunnyDamaged', (e) => {
        hits++;
        const boss = run.hazards.hazards.find((h): h is RoboVac9000 => h instanceof RoboVac9000 && h.def.id === e.source);
        log.push(`${fmt(run.time)} T${run.tier} r=${run.bunny.radius.toFixed(1)} hit by ${e.source}${boss ? ` (${boss.state}${boss.ashState !== 'idle' ? `, ${boss.ashState}` : ''})` : ''} -${Math.round(e.amount * 100)}%${e.lethal ? ' (lethal)' : ''}`);
      });
      events.on('bossSpawned', (e) => log.push(`${fmt(run.time)} boss spawned, ${Number.isFinite(e.absorbRadius) ? `absorb at r=${e.absorbRadius.toFixed(1)}` : 'not absorbable by size'} (r=${run.bunny.radius.toFixed(1)})`));
      events.on('bossHit', (e) => log.push(`${fmt(run.time)} boss hit ${e.hits}/${e.maxHits} (r=${run.bunny.radius.toFixed(1)})`));
      events.on('bossStunned', (e) => log.push(`${fmt(run.time)} boss stunned (${e.cause ?? 'spiky'})`));
      events.on('bossSwallowed', (e) => log.push(`${fmt(run.time)} boss swallowed ${e.typeId} (${e.fullness}/${e.threshold})`));
      events.on('pickupCollected', (e) => log.push(`${fmt(run.time)} pickup ${e.defId}`));
    }
    const supply: string[] = [];
    let nextSample = 60;
    let lastR = 0;
    const dt = 1 / 60;
    const steps = minutes * 60 * 60;
    const t0 = performance.now();
    /** --no-boss: when the Bunny first reached each share of the current Area's boss absorb radius. */
    let crossed: (number | undefined)[] = [];
    let crossedArea: AreaId | null = null;
    const arrivalOf = (r: Run) => bossArrivalRadius(r.area, r.bunny.stats.get('absorbRatio'));
    for (let i = 0; i < steps && !run.ended && !bossWon && (withHazards || nextArea(run.area) === null || run.bunny.radius < arrivalOf(run)); i++) {
      run.update(dt);
      if (noBoss && !run.ended) {
        const director = getHazardDirector(run);
        if (director) director.bossSpawned = true;
        if (crossedArea !== run.area) {
          crossedArea = run.area;
          crossed = [];
        }
        const need = bossAbsorbRadius(run.area, run.bunny.stats.get('absorbRatio'));
        GROWTH_SHARES.forEach((f, k) => {
          if (crossed[k] === undefined && run.bunny.radius >= f * need) crossed[k] = run.time;
        });
        if (Number.isFinite(need) && run.bunny.radius >= need && !run.isAreaCleared(run.area)) {
          const done = run.time;
          const rows = (sum.growth[run.area] ??= GROWTH_SHARES.map((): number[] => []));
          GROWTH_SHARES.forEach((_, k) => {
            if (crossed[k] !== undefined) rows[k]!.push(done - crossed[k]!);
          });
          log.push(`${fmt(run.time)} ${run.area}: could absorb its boss at r=${run.bunny.radius.toFixed(2)}`);
          run.clearArea();
        }
      }
      // Skip the walk, unless the Bunny already rolled through the exit this tick.
      if (leaveArea) {
        if (run.floor) run.leaveArea();
        else if (run.area === leaveArea) run.enterNextArea();
        leaveArea = null;
      }
      // A Room: once the route policy is done with it (near the Doors' maximum, or past it with the
      // Lint it banked for a Trader ahead; in a Trader's Room, nothing more it wants to buy with
      // mass), go through the Door the policy scores best (scripts/routePolicy.ts).
      const f = run.floor;
      policy.observe();
      if (f && !f.isBossRoom && !minLogged && run.bunny.realRadius >= f.window.min) {
        minLogged = true;
        log.push(`${fmt(run.time)} big enough for ${f.room.id}'s doors r=${run.bunny.radius.toFixed(1)} goal ${Math.round(f.goalFraction * 100)}%`);
      }
      if (f && policy.wantsToLeave(doorAt < 0 ? 0 : run.time - doorAt)) {
        // At the Trader: Lint first, then one item in mass (eat back up before the next).
        let boughtNow = false;
        if (f.trader) {
          while (buyOne(false)) boughtNow = true;
          if (buyOne(true)) boughtNow = true;
        }
        if (boughtNow) policy.ate();
        else {
          const door = policy.chooseDoor(route);
          if (door >= 0) {
            log.push(`${fmt(run.time)} doors ${policy.doorScores(route).map((v, k) => `${k + 1}:${f.graph.nodes[f.doors[k]!.to]!.room.kind} ${Number.isFinite(v) ? v.toFixed(2) : '-'}`).join(', ')} → ${door + 1}`);
            run.passDoor(door);
          }
        }
      }
      if (traceAt !== undefined && run.time > traceAt && run.time < traceAt + 6 && i % 15 === 0) {
        const b = run.bunny;
        const hz = run.hazards.hazards.map((h) => `${h.def.id}${'state' in h ? `:${(h as { state: string }).state}` : ''}@(${h.x.toFixed(0)},${h.z.toFixed(0)}) d=${Math.hypot(h.x - b.x, h.z - b.z).toFixed(0)}`);
        console.log(`  t=${run.time.toFixed(2)} b=(${b.x.toFixed(0)},${b.z.toFixed(0)}) r=${b.radius.toFixed(1)} inv=${b.invulnerable.toFixed(2)} v=(${b.vx.toFixed(0)},${b.vz.toFixed(0)}) ${hz.join(' ')}`);
      }
      if (run.time >= nextSample) {
        nextSample += 60;
        const b = run.bunny;
        const r = b.radius;
        const ratio = b.stats.get('absorbRatio');
        const near = run.debris.query(b.x, b.z, viewRadiusFor(r, run.tier)).filter((d) => canAbsorb(r, ratio, d.size) && !debrisLocked(b, d) && d.size >= r * 0.12 && reachableBy(run.house, d.x, d.z, d.size, r));
        supply.push(`${Math.round(run.time / 60)}m:r${r.toFixed(0)}/${near.length}`);
        if (stalls && r < lastR * 1.02) log.push(`${fmt(run.time)} STALL r=${r.toFixed(1)} at (${b.x.toFixed(0)},${b.z.toFixed(0)}) absorbable in view=${near.length}`);
        lastR = r;
      }
    }
    const ms = performance.now() - t0;
    for (const t of TIERS) if (run.tierTimes[t.index] !== undefined) sum.tiers[t.index - 1]!.push(run.tierTimes[t.index]!);
    sum.n++;
    const fluff = fluffForRun(run.endReason ?? 'quit', run.getStats());
    sum.fluff.push(fluff);
    if (run.endReason === 'victory' || bossWon) {
      sum.wins++;
      sum.ends.push(run.time);
    }
    if (run.endReason === 'died') sum.deaths++;
    // The map row a death happened in ("row/rows"; the last row is the Boss Room's): the design's check that deaths come late in the Floor.
    const deathRow = run.endReason === 'died' && run.floor ? `${run.floor.row + 1}/${run.floor.rowCount}` : undefined;
    let floorLine = '';
    if (onFloor && !bossOnly) {
      const fl = sum.floor;
      fl.runs++;
      if (run.endReason === 'victory') fl.cleared.push(run.time);
      else if (run.endReason === 'died') {
        fl.died++;
        const k = route[route.length - 1]!;
        fl.deathKinds[k] = (fl.deathKinds[k] ?? 0) + 1;
        if (deathRow) fl.deathRows[deathRow] = (fl.deathRows[deathRow] ?? 0) + 1;
      } else fl.timeout++;
      for (const k of route) fl.kinds[k] = (fl.kinds[k] ?? 0) + 1;
      fl.perks.push(perksTaken.length);
      fl.trinkets.push(run.trinkets.length);
      fl.lintEarned.push(run.currencyEarned);
      fl.lintSpent.push(run.currencySpent);
      fl.lintLeft.push(run.currency);
      fl.lintSurplus.push(lintSurplus);
      for (const [k, n] of Object.entries(bought)) fl.bought[k] = (fl.bought[k] ?? 0) + n;
      fl.setBonuses.push(setBonuses);
      // The build: every Perk held, starting Perks (`--perks=`) included; perksTaken counts only drafts and the Trader.
      const perksHeld = run.getStats().perks;
      fl.builds.push([[...perksHeld].sort().join(','), [...run.trinkets].sort().join(',')].join(' | '));
      for (let k = 0; k <= maxRow; k++) fl.reached[k] = (fl.reached[k] ?? 0) + 1;
      // The Room the Run ended in (the Boss Room on a clear; where it died or timed out otherwise).
      if (run.floor) {
        if (run.endReason === 'victory') fl.bossTimes.push(run.time - roomAt);
        kindTimes.push([run.floor.room.kind, run.time - roomAt]);
      }
      for (const [k, t] of kindTimes) (fl.kindTimes[k] ??= []).push(t);
      fl.rows.push(run.floor?.rowCount ?? 0);
      roomTimes.forEach((t, k) => (fl.roomTimes[k] ??= []).push(t));
      // The per-Run summary (printed with --quiet too): route by map row, Lint, build, where a death happened, time against the target.
      const vsTarget = run.time < HOUSE_TARGET_MIN * 60 ? `${fmt(HOUSE_TARGET_MIN * 60 - run.time)} under` : run.time > HOUSE_TARGET_MAX * 60 ? `${fmt(run.time - HOUSE_TARGET_MAX * 60)} over` : 'within';
      const buys = Object.entries(bought).map(([k, n]) => `${n} ${k}`).join(', ');
      const perkList = [...new Set(perksHeld)].map((id) => { const n = perksHeld.filter((x) => x === id).length; return n > 1 ? `${id}×${n}` : id; }).join(', ');
      floorLine = [
        `${characterId} seed=${seed} ${run.endReason ?? 'timeout'} at ${fmt(run.time)} (${vsTarget} the ${HOUSE_TARGET_MIN}–${HOUSE_TARGET_MAX} min target)${deathRow ? `, died in row ${deathRow} (${route[route.length - 1]})` : ''}`,
        `    route ${route.map((k, i) => `${i + 1}:${k}${kindTimes[i] ? ` ${fmt(kindTimes[i]![1])}` : ''}`).join(' > ')}`,
        `    Lint earned ${run.currencyEarned} (${lintSurplus} surplus), spent ${run.currencySpent}, left ${run.currency}${buys ? ` · bought ${buys}` : ''}`,
        `    Perks ${perkList || 'none'} · Trinkets ${run.trinkets.join(', ') || 'none'}${setBonuses ? ` · ${setBonuses} set bonus${setBonuses > 1 ? 'es' : ''}` : ''}`,
      ].join('\n');
    }
    for (const a of run.getStats().areas ?? []) if (a.cleared) (sum.acts[a.area] ??= []).push(a.timeSec);
    if (validate) validateRun(run, sum.v, `${characterId} seed=${seed}`);
    if (floorLine) console.log(floorLine);
    if (quiet) continue;
    const tiers = TIERS.map((t) => `${t.name} ${fmt(run.tierTimes[t.index])}`).join(' | ');
    console.log(
      `${characterId} seed=${seed} end=${run.endReason ?? 'timeout'}@${fmt(run.time)}${deathRow ? ` in row ${deathRow} (${route[route.length - 1]})` : ''} r=${formatLength(run.bunny.realRadius)} trinkets=${run.trinkets.join(',') || 'none'} hits=${hits} absorbed=${run.debrisAbsorbed}+${run.hazardsAbsorbed}h debris=${run.debris.count} starved=${bot.starved.toFixed(0)}s fluff=${fluff} sim=${(ms / 1000).toFixed(1)}s\n  ${tiers}\n  supply (r / reachable absorbables in view): ${supply.join(' ')}`,
    );
    if (log.length) console.log(`  ${log.join('\n  ')}`);
  }
}

const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : undefined);
/**
 * Set when a Character's Floor Runs timed out (a stall: neither cleared nor died) or cleared less
 * often than the Difficulty's band (FLOOR_CLEAR_BANDS): the sim then exits non-zero. Deaths alone
 * do not fail it: they are part of the design.
 */
let floorFailed = false;
if (!parityOnly) console.log(`\nMedian Tier times (runs reaching it), ${difficulty}${withAbility ? '' : ', no Abilities'}${opt('loadout') ? `, loadout ${opt('loadout')}` : ''}:`);
for (const [id, s] of Object.entries(summary)) {
  console.log(
    `  ${id.padEnd(7)} ${TIERS.map((t) => `T${t.index} ${fmt(med(s.tiers[t.index - 1]!))}(${s.tiers[t.index - 1]!.length})`).join('  ')}  win ${fmt(med(s.ends))}  fluff ${Math.min(...s.fluff)}–${med(s.fluff)}–${Math.max(...s.fluff)}  wins ${s.wins}/${s.n} deaths ${s.deaths}`,
  );
  if (s.floor.runs) {
    const fl = s.floor;
    const reached = fl.reached.map((n, k) => `${k + 1}:${n}`).join(' ');
    const rooms = `${fl.roomTimes.map((xs, k) => `${k + 1} ${fmt(med(xs))}`).join('  ')}  Boss Room ${fmt(med(fl.bossTimes))}`;
    // --no-hazards spawns no boss, so the Floor cannot be cleared: report it without a verdict.
    const band = FLOOR_CLEAR_BANDS[difficulty];
    const rate = fl.cleared.length / fl.runs;
    const verdict = !withHazards ? 'n/a (no Hazards, no boss)' : fl.timeout === 0 && rate >= band ? 'PASS' : 'FAIL';
    if (verdict === 'FAIL') floorFailed = true;
    const shapes = [4, 5].map((n) => `${n} rows ×${fl.rows.filter((r) => r === n).length}`).join(', ');
    const deaths = Object.entries(fl.deathKinds).map(([k, n]) => `${k} ${n}`).join(', ');
    const deathRows = Object.entries(fl.deathRows).sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k} ×${n}`).join(', ');
    console.log(`          Floor ${verdict}: cleared ${fl.cleared.length}/${fl.runs} = ${Math.round(rate * 100)}% (band ≥ ${Math.round(band * 100)}%, median ${fmt(med(fl.cleared))}), died ${fl.died}${deaths ? ` (in ${deaths}; rows ${deathRows})` : ''}, timed out ${fl.timeout} · ${shapes} · rows reached ${reached} · time per row, then the Boss Room (median) ${rooms}`);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const hitCore = Object.entries(fl.hitCore).sort(([a], [b]) => a.localeCompare(b)).map(([k, xs]) => `${k} ${mean(xs).toFixed(2)} (${xs.length})`).join(', ');
    if (hitCore) console.log(`          radius ÷ Core when hit (mean, by row; hits): ${hitCore}`);
    const target = med(fl.cleared);
    const vs = target === undefined ? '' : target < HOUSE_TARGET_MIN * 60 ? 'under' : target > HOUSE_TARGET_MAX * 60 ? 'over' : 'within';
    const kinds = (['feeding', 'ambush', 'trader', 'stash', 'boss'] as const).map((k) => `${k} ${fl.kinds[k] ?? 0}`).join(', ');
    console.log(`          Rooms entered: ${kinds} · Ambush waves survived ${fl.waves.survived}, broken ${fl.waves.broken} · Perks per Run (drafts and the Trader, median) ${med(fl.perks) ?? 0} · Trinkets per Run (median) ${med(fl.trinkets) ?? 0}${vs ? ` · clear time ${fmt(target)} ${vs} the ${HOUSE_TARGET_MIN}–${HOUSE_TARGET_MAX} min House target` : ''}`);
    const range = (xs: number[]) => `${Math.min(...xs)}–${med(xs)}–${Math.max(...xs)}`;
    const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const spentShare = total(fl.lintEarned) > 0 ? `${Math.round((total(fl.lintSpent) / total(fl.lintEarned)) * 100)}%` : 'n/a';
    const buys = Object.entries(fl.bought).sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k} ${n}`).join(', ');
    console.log(`          Lint per Run (min–median–max): earned ${range(fl.lintEarned)} (surplus ${range(fl.lintSurplus)}), spent ${range(fl.lintSpent)}, left ${range(fl.lintLeft)} · spent share ${spentShare} · Trader buys (all Runs) ${buys || 'none'}`);
    const kindTime = (['feeding', 'ambush', 'trader', 'stash', 'boss'] as const).filter((k) => fl.kindTimes[k]).map((k) => `${k} ${fmt(med(fl.kindTimes[k]!))} (×${fl.kindTimes[k]!.length}, total ${fmt(total(fl.kindTimes[k]!) / fl.runs)}/Run)`).join(', ');
    console.log(`          time per Room by type (median, Rooms; mean total per Run): ${kindTime}`);
    const withSet = fl.setBonuses.filter((n) => n > 0).length;
    console.log(`          set bonuses reached: ${withSet}/${fl.runs} Runs (${total(fl.setBonuses)} in all) · distinct builds (Perks + Trinkets) ${new Set(fl.builds).size}/${fl.runs}`);
  }
  const bosses = BOSS_IDS.filter((b) => s.fights[b]);
  const acts = AREA_ORDER.filter((a) => s.acts[a]?.length).map((a) => `${a} ${fmt(med(s.acts[a]!))}(${s.acts[a]!.length})`);
  if (acts.length) console.log(`          Act time, entry → boss absorbed (median, clears): ${acts.join('  ')}`);
  const stuns = Object.entries(s.stuns).map(([c, n]) => `${c} ${n}`).join(', ');
  console.log(`          bosses beaten (kills/fights): ${bosses.map((b) => `${b} ${s.kills[b] ?? 0}/${s.fights[b]}`).join('  ') || 'none fought'}  ability uses ${s.abilityUses}${stuns ? `  boss stuns: ${stuns}` : ''}`);
  if (s.fights.the_expansion) {
    const xs = [...s.expansion].sort((a, b) => a - b);
    console.log(`          the Expansion (spawn → collapse): median ${fmt(med(xs))}, range ${fmt(xs[0])}–${fmt(xs[xs.length - 1])} (${xs.length} collapses / ${s.fights.the_expansion} fights), Big Rips ${s.rips}, deaths during the fight ${s.expansionDeaths}`);
  }
  const grown = AREA_ORDER.filter((a) => s.growth[a]);
  if (grown.length) {
    console.log(`          growth to the boss's absorb radius (median s from ${GROWTH_SHARES.map((f) => `${Math.round(f * 100)}%`).join(' / ')}):`);
    for (const a of grown) console.log(`            ${a.padEnd(13)} ${s.growth[a]!.map((xs) => String(Math.round(med(xs) ?? NaN)).padStart(4)).join(' ')}  (${s.growth[a]![0]!.length} runs)`);
  }
  if (s.loadout.length) console.log(`          loadout ${s.loadout.map((k) => `${k.type}:${k.rarity}`).join(', ')}`);
  if (validate) {
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    const areas = Object.entries(s.v.areaHeadroom).map(([a, x]) => `${a} ${pct(x)}`).join(', ');
    console.log(`          leaderboard: ${s.v.checked - s.v.rejected.length}/${s.v.checked} submissions valid, closest to the growth limit: run board ${pct(s.v.runHeadroom)}${areas ? `, ${areas}` : ''}`);
    for (const r of s.v.rejected) console.log(`            REJECTED ${r}`);
  }
}
if (validate && Object.values(summary).some((s) => s.v.rejected.length)) process.exitCode = 1;
if (floorFailed) {
  console.log(`\nFloor FAIL: a Character's Floor Runs timed out, or cleared less often than the ${difficulty} band (${Math.round(FLOOR_CLEAR_BANDS[difficulty] * 100)}%).`);
  process.exitCode = 1;
}

/** One boss fight of the parity check. */
interface BossFight {
  seed: string;
  /** The boss fell (by the policy's own path; a fall by the other path throws). */
  won: boolean;
  /** Seconds from the boss's arrival to its fall, or to the death or the time limit. */
  seconds: number;
  died: boolean;
  /** Grow-only: Dashes (or Abilities) that still damaged the boss (a dodge that ran into its rear), undone at once. */
  strayHits: number;
  /** Seconds the Bunny spent cut off in a pocket (the squeeze rule, src/systems/pocket.ts). */
  squeezed: number;
}

/**
 * The boss parity check's fight: a House Run straight into the Boss Room (`enterBossRoom`, as
 * --boss), Perk drafts picked at random and the first Trinket offered (kept so the gate stays calibrated: Floor Runs pick by the route policy since slice 13), the bot
 * fighting by `policy` until the boss falls, the Bunny dies or BOSS_PARITY.fightSeconds pass after
 * the boss arrives. Both policies start from the same state for a seed (the Run, the Room and the
 * Perk draws are seeded alike). Each path is kept pure: in a break-only fight the boss cannot be
 * absorbed (the bot still rolls over Debris on its way), and in a grow-only fight any damage a dodge
 * happens to deal it is undone at once (and counted). A fall by the other path is a fault in this
 * harness, so it throws.
 */
function bossFight(characterId: string, seed: string, policy: 'break' | 'grow', fightDifficulty: DifficultyId): BossFight {
  const events = new EventBus();
  const run = createRun(events, { seed, characterId, difficulty: fightDifficulty, modifiers, unlocks, perks: fixedPerks, trinkets: fixedTrinkets, loadout: loadoutFor(characterId) }, { hazards: true, pickups: true, abilities: withAbility });
  const perkRng = new Rng(`${seed}:perks`);
  const pick = () => {
    while (run.perkDraft.active) {
      const { perks } = run.perkDraft.offer;
      const p = perks[Math.floor(perkRng.next() * perks.length)];
      if (!p || !run.perkDraft.choose(p.id)) break;
    }
    while (run.trinketPick.active) if (!run.trinketPick.choose(run.trinketPick.offer.trinkets[0]!.id)) break;
  };
  events.on('roomRewarded', pick);
  events.on('tierUp', pick);
  enterBossRoom(run);
  pick();
  let arrived = -1;
  let fell: { how: BossWinPath; at: number } | null = null;
  let strayHits = 0;
  let squeezed = 0;
  let boss: Hazard | undefined;
  events.on('bossSpawned', (e) => {
    arrived = run.time;
    boss = run.hazards.hazards.find((h) => h.id === e.hazardId);
    if (boss?.health && policy === 'break') (boss.health.opts as { absorbable?: boolean }).absorbable = false;
  });
  events.on('bossDefeated', (e) => (fell = { how: e.how, at: run.time }));
  // Undone as it lands, before the game checks whether the boss broke: a lethal stray hit (a
  // Charged arc at a large radius deals a boss's whole health) must not end a grow-only fight.
  events.on('hazardDamaged', (e) => {
    if (!e.boss || e.damage <= 0 || policy !== 'grow') return;
    strayHits++;
    if (boss?.health && e.hazardId === boss.id) boss.health.damage = 0;
  });
  run.input = new Bot(run, policy);
  const entered = run.time;
  const dt = 1 / 60;
  // The boss arrives a few seconds after the Bunny enters (its intro); give up on it after a minute.
  while (!run.ended && !fell && (arrived < 0 ? run.time - entered < 60 : run.time - arrived < BOSS_PARITY.fightSeconds)) {
    run.update(dt);
    if (run.bunny.pocketRadius !== null) squeezed += dt;
  }
  const end = fell as { how: BossWinPath; at: number } | null;
  if (end && end.how !== (policy === 'break' ? 'broken' : 'absorbed')) {
    throw new Error(`Boss parity harness error: ${characterId} ${seed} ${fightDifficulty}: the ${policy}-only fight ended with the boss ${end.how}.`);
  }
  const from = arrived < 0 ? entered : arrived;
  return { seed, won: !!end, seconds: (end?.at ?? run.time) - from, died: run.endReason === 'died', strayHits, squeezed };
}

/** One policy's fights for one Character and pass, summed up. */
interface PolicySummary {
  fights: BossFight[];
  winRate: number;
  /** Arithmetic mean and median over every fight, a loss counted as BOSS_PARITY.fightSeconds. */
  mean: number;
  median: number;
  /** 90th percentile of the winning fights' times (undefined without a win). */
  p90Win: number | undefined;
  died: number;
  timedOut: number;
  stray: number;
  /** Fights with time cut off in a pocket, and the seconds in all. */
  squeezedFights: number;
  squeezed: number;
}

/** A fight's time for the time statistic: a loss (death or time limit) counts as the whole limit, so losing a slow fight never looks fast. */
const fightTime = (f: BossFight) => (f.won ? f.seconds : BOSS_PARITY.fightSeconds);
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return undefined;
  const at = (s.length - 1) * q;
  const lo = Math.floor(at);
  return s[lo]! + (s[Math.min(s.length - 1, lo + 1)]! - s[lo]!) * (at - lo);
};
/** Geometric mean of the per-seed paired ratios t_break / t_grow: exp(mean(ln t_b − ln t_g)). */
const pairedRatio = (b: BossFight[], g: BossFight[]) => Math.exp(b.reduce((a, f, i) => a + Math.log(fightTime(f)) - Math.log(fightTime(g[i]!)), 0) / Math.max(1, b.length));

function summarize(fights: BossFight[]): PolicySummary {
  const times = fights.map(fightTime);
  const wins = fights.filter((f) => f.won);
  const died = fights.filter((f) => f.died).length;
  return {
    fights,
    winRate: wins.length / fights.length,
    mean: times.reduce((a, t) => a + t, 0) / times.length,
    median: quantile(times, 0.5)!,
    p90Win: quantile(wins.map((f) => f.seconds), 0.9),
    died,
    timedOut: fights.length - wins.length - died,
    stray: fights.reduce((a, f) => a + f.strayHits, 0),
    squeezedFights: fights.filter((f) => f.squeezed > 0).length,
    squeezed: fights.reduce((a, f) => a + f.squeezed, 0),
  };
}

/**
 * The boss parity gate (docs/design.md, "Bosses"; BOSS_PARITY): per Character and pass (Casual,
 * Hardcore), every seed fought once break-only and once grow-only from the same start.
 *   - Time (Casual): the geometric mean of the per-seed ratios t_break / t_grow (a loss counts as the
 *     whole limit) must lie in BOSS_PARITY.timeRatio.
 *   - Win rate (both passes): the two policies' win rates within the pass's winGap of each other, and
 *     each at least its minWin (BOSS_PARITY's, unless the pass sets its own: Hardcore does).
 * Only the full sample (s1 … s{BOSS_PARITY.seeds}) gives a verdict; a smaller or other seed list
 * prints "partial sample" and its verdict does not fail the sim. Also printed: arithmetic means and
 * medians, the 90th percentile of winning fights, deaths and time-outs, each 20-seed block's ratio
 * and the seeds with the most lopsided ratios (layouts that favour one path), and each policy's
 * slowest seeds (for play-testing).
 */
let parityFailed = false;
if (parity && chars.length) {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const [lo, hi] = BOSS_PARITY.timeRatio;
  const full = paritySeeds.length === BOSS_PARITY.seeds && paritySeeds.every((s, i) => s === `s${i + 1}`);
  const range = (seeds: readonly string[]) => (seeds.length > 1 ? `${seeds[0]}–${seeds[seeds.length - 1]}` : (seeds[0] ?? ''));
  // Both passes, unless --difficulty names one.
  const passes = opt('difficulty') ? [BOSS_PARITY.passes.find((p) => p.difficulty === difficulty) ?? { difficulty, time: difficulty !== 'hardcore' }] : BOSS_PARITY.passes;
  for (const pass of passes) {
    const winGap = pass.winGap ?? BOSS_PARITY.winGap;
    const minWin = pass.minWin ?? BOSS_PARITY.minWin;
    console.log(
      `\nBoss parity, ${pass.difficulty}${withAbility ? '' : ', no Abilities'}: break-only vs grow-only from the Boss Room's arrival size, ${paritySeeds.length} seeds (${range(paritySeeds)}), ${BOSS_PARITY.fightSeconds} s limit, a loss counted as the limit.` +
        `\n  Pass: ${pass.time ? `time ratio (geometric mean of the per-seed t_break / t_grow) in [${lo}, ${hi}]; ` : 'time printed only; '}win rates within ${Math.round(winGap * 100)} points, each ≥ ${pct(minWin)}.` +
        (full ? '' : `\n  Partial sample: the verdict needs s1–s${BOSS_PARITY.seeds} and is informational here.`),
    );
    for (const characterId of chars) {
      const t0 = performance.now();
      const [b, g] = (['break', 'grow'] as const).map((policy) => summarize(paritySeeds.map((seed) => bossFight(characterId, seed, policy, pass.difficulty)))) as [PolicySummary, PolicySummary];
      const ratio = pairedRatio(b.fights, g.fights);
      const timeOk = !pass.time || (ratio >= lo && ratio <= hi);
      const gap = Math.abs(b.winRate - g.winRate);
      const winOk = gap <= winGap + 1e-9 && b.winRate >= minWin && g.winRate >= minWin;
      const ok = timeOk && winOk;
      if (!ok && full) parityFailed = true;
      const verdict = full ? (ok ? 'PASS' : 'FAIL') : ok ? 'pass (partial sample)' : 'fail (partial sample)';
      const wins = (s: PolicySummary) => `${s.fights.filter((f) => f.won).length}/${s.fights.length}`;
      console.log(`  ${characterId.padEnd(7)} ${verdict}: time ratio ${ratio.toFixed(3)}${pass.time ? (timeOk ? '' : ' (out of band)') : ' (info)'} · wins break ${wins(b)}, grow ${wins(g)} (gap ${Math.round(gap * 100)} points${winOk ? '' : ', out of band'})  (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
      for (const [name, s] of [['break', b], ['grow', g]] as const) {
        const slow = [...s.fights].sort((x, y) => fightTime(y) - fightTime(x)).slice(0, 3).map((f) => `${f.seed} ${f.won ? fmt(f.seconds) : f.died ? 'died' : 'timed out'}`);
        console.log(`          ${name.padEnd(5)} mean ${fmt(s.mean)}, median ${fmt(s.median)}, p90 win ${fmt(s.p90Win)}, died ${s.died}, timed out ${s.timedOut}${s.stray ? `, ${s.stray} stray hits` : ''}${s.squeezedFights ? `, squeezed in ${s.squeezedFights} (${Math.round(s.squeezed)} s)` : ''}; slowest ${slow.join(', ')}`);
      }
      const blocks: string[] = [];
      for (let i = 0; i < paritySeeds.length; i += 20) blocks.push(`${range(paritySeeds.slice(i, i + 20))} ${pairedRatio(b.fights.slice(i, i + 20), g.fights.slice(i, i + 20)).toFixed(2)}`);
      if (blocks.length > 1) console.log(`          blocks (info): ${blocks.join(', ')}`);
      const worst = b.fights
        .map((f, i) => ({ seed: f.seed, tb: fightTime(f), tg: fightTime(g.fights[i]!) }))
        .sort((x, y) => Math.abs(Math.log(y.tb / y.tg)) - Math.abs(Math.log(x.tb / x.tg)))
        .slice(0, 5)
        .map((w) => `${w.seed} ${(w.tb / w.tg).toFixed(2)} (${fmt(w.tb)} / ${fmt(w.tg)})`);
      console.log(`          most lopsided seeds (t_break / t_grow): ${worst.join(', ')}`);
    }
  }
  if (parityFailed) {
    console.log(`\nBoss parity FAIL: a Character's time ratio left [${lo}, ${hi}] or its win rates broke its pass's limits (see each pass's header).`);
    process.exitCode = 1;
  } else if (full) console.log('\nBoss parity PASS.');
}
