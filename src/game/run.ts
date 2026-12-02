/**
 * Run: one play session's simulation state. Headless (no DOM, no WebGL), so it can be
 * driven by tests and the balance bot (scripts/sim.ts). Rendering lives in RunView.
 */
import { Group } from 'three';
import { Disposables, type EventBus, type Vec3Like } from '../core/events';
import { NO_INPUT, type InputSource, type InputState } from '../core/input';
import { Rng } from '../core/rng';
import { AREAS, areaUnit } from '../data/areas';
import { CAP_PRIORITY, getCharacter } from '../data/characters';
import { difficultyModifiers, getDifficulty, type DifficultyDef, type DifficultyId } from '../data/difficulty';
import { DEBRIS_TYPES } from '../data/debris';
import { TUNING } from '../data/tuning';
import { CORE, HIT } from '../data/massHealth';
import { coreRadius, roomCore } from '../hazards/health';
import { Tufts } from '../hazards/shed';
import { copyRef, isLoadoutFor, LOADOUT_SLOTS, type KeepsakeRef, type Loadout } from '../data/keepsakes';
import { loadoutRules } from '../data/sharedKeepsakes';
import { tierForRadius } from '../data/tiers';
import { Bunny } from '../entities/bunny';
import { DebrisField, type Debris } from '../entities/debris';
import { BASE_BUNNY_STATS, StatBlock, type StatModifier } from '../entities/stats';
import { HazardManager } from '../hazards';
import { perkRegistry } from '../perks';
import { PerkDraft } from '../perks/draft';
import { availableTrinkets, drawTrinkets, trinketRegistry, type TrinketSource } from '../trinkets';
import { TrinketPick } from '../trinkets/pick';
import { SET_BONUS_COUNT, type TrinketTag } from '../data/trinkets';
import type { CombatSystem } from '../perks/combat';
import { getUnlock, trinketUnlock } from '../data/unlocks';
import { PERK_EFFECTS } from '../data/perks';
import { pickupRegistry, PickupManager } from '../pickups';
import { absorbSystem, growRadius, growthFactorAt, magnetSystem } from '../systems/absorb';
import { collisionSystem } from '../systems/collision';
import { growthSystem } from '../systems/growth';
import { movementSystem } from '../systems/movement';
import { DebrisSpawner } from '../systems/spawner';
import type { ViewInfo } from '../systems/camera';
import { circleVsRect, clamp } from '../core/math';
import { generateHouse, openExit } from '../world/house';
import { CITY, generateCity } from '../world/city';
import { generateNeighborhood, NEIGHBORHOOD } from '../world/neighborhood';
import { CONTINENT, generateContinent } from '../world/continent';
import { GLOBE, generateGlobe } from '../world/globe';
import { generateSolarSystem, SOLAR } from '../world/solarSystem';
import { GALAXY, generateGalaxy } from '../world/galaxy';
import { generateUniverse, UNIVERSE } from '../world/universe';
import { PocketSystem } from '../systems/pocket';
import { VoidSlowSystem } from '../systems/voidSlow';
import { WrapSystem } from '../systems/wrap';
import { generateRegion, REGION } from '../world/region';
import { AREA_ORDER, nextArea, type AreaId, type HouseLayout } from '../world/types';
import { canonicalX } from '../world/wrap';
import type { AreaStats, RunEndReason, RunStats } from './runStats';
import { SYSTEM_ORDER, type System } from './system';
import { AreaProgress, type AreaProgressView } from './areaProgress';
import { doorOpens, Floor } from './floor';
import { ROOM_REWARDS, type RoomDebris } from '../data/floor';
import { roomGoalSystem } from '../systems/roomGoal';
import { generateFloorGraph } from '../world/floorGraph';
import { generateRoom } from '../world/room';
import { NO_MAIN_FLOOR, isFloorFree, mainFloor } from '../systems/spawner';
import { legacyRunKey, newRunKey, SNAPSHOT_VERSION, type RunSnapshot } from './snapshot';
import { currencyForVolume, volumeForCurrency } from '../data/currency';
import { TRADER } from '../data/trader';
import { draftablePerks } from '../perks/draft';
import { itemFromKey, itemKey, offerFor, stockTrader, type TraderPayment, type TraderResult } from './trader';

export interface RunConfig {
  seed: string;
  characterId: string;
  /** Difficulty (missing: casual). */
  difficulty?: DifficultyId;
  /** Start in this area (debug / testing; 'neighborhood' skips the house, later Areas the ones before them). */
  area?: AreaId;
  /** Extra stat modifiers applied at start (permanent Upgrades from the Shop). */
  modifiers?: StatModifier[];
  /** Perks granted at start (debug / testing). Another Character's Perks are skipped. */
  perks?: string[];
  /** Trinkets granted at start (debug / testing, `pnpm sim --trinkets=`); unknown ids are skipped. */
  trinkets?: string[];
  /**
   * Unlocks the player owns (src/data/unlocks.ts, bought with Fluff): Trinkets they add to the pool
   * every source draws from. Missing: none (a fresh save's pool). Fixed for the Run.
   */
  unlocks?: readonly string[];
  /** Keepsakes tucked in for this Run (0–2, the Character's own types). Fixed for the Run. */
  loadout?: Loadout;
  /**
   * Resume a saved Run (Save & quit): `createRun` restores it once the gameplay rules are
   * installed (`Run.restore`). `perks` and `trinkets` are ignored, and so is `area` (still read for ranking: the
   * snapshot's `startArea`).
   */
  resume?: RunSnapshot;
}

/**
 * Layout generator, Debris hash cell (world units) and debug start radius (real cm) per area.
 * Each generator works in its Area's unit (`AREAS[area].unit`).
 */
const AREA_WORLDS: Record<AreaId, { generate: (seed: string) => HouseLayout; cellSize?: number; startRadius: number }> = {
  house: { generate: generateHouse, cellSize: TUNING.debris.cellSize, startRadius: 0 },
  neighborhood: { generate: generateNeighborhood, cellSize: NEIGHBORHOOD.debrisCellSize, startRadius: NEIGHBORHOOD.debugStartRadius },
  city: { generate: generateCity, cellSize: CITY.debrisCellSize, startRadius: CITY.debugStartRadius },
  region: { generate: generateRegion, cellSize: REGION.debrisCellSize, startRadius: REGION.debugStartRadius * areaUnit('region') },
  // Starts at the Incinerator-beaten size; entering the Continent then leaps to its arrival radius.
  continent: { generate: generateContinent, cellSize: CONTINENT.debrisCellSize, startRadius: CONTINENT.debugStartRadiusCm },
  // Starts at the Ice-Sheet-beaten size; entering the Globe then leaps to its arrival radius.
  globe: { generate: generateGlobe, cellSize: GLOBE.debrisCellSize, startRadius: GLOBE.debugStartRadiusCm },
  // Starts at the Orbital-Sweeper-beaten size; entering the Solar System then leaps to its arrival radius.
  solar_system: { generate: generateSolarSystem, cellSize: SOLAR.debrisCellSize, startRadius: SOLAR.debugStartRadiusCm },
  // Starts at the Sun-beaten size; entering the Galaxy then leaps to its arrival radius.
  galaxy: { generate: generateGalaxy, cellSize: GALAXY.debrisCellSize, startRadius: GALAXY.debugStartRadiusCm },
  // Starts at the Sagittarius-A*-beaten size; entering the Universe then leaps to its arrival radius.
  universe: { generate: generateUniverse, cellSize: UNIVERSE.debrisCellSize, startRadius: UNIVERSE.debugStartRadiusCm },
};

/**
 * Where a Bunny of `radius` enters a layout: its spawn if the Bunny fits there, else the nearest
 * free floor in a widening ring round it (the Boss Room's spawn is under the couch, which a grown
 * Bunny no longer fits under). The spot must lie on the largest stretch of floor the Bunny fits on
 * (`mainFloor`): a pocket between the couch, an armchair and the walls had room for it but no way
 * out, and kept it from ever reaching the boss.
 */
export function entrySpot(layout: HouseLayout, radius: number): { x: number; z: number } {
  const { x, z } = layout.spawn;
  const size = radius * 1.05;
  // No grid, or no floor the Bunny fits on anywhere: any free spot.
  const found = mainFloor(layout, size);
  const main = found === NO_MAIN_FLOOR ? null : found;
  const ok = (px: number, pz: number) => !!isFloorFree(layout, px, pz, size) && (!main || main(px, pz, 0));
  if (ok(x, z)) return { x, z };
  for (const strict of [true, false]) {
    for (let ring = 1; ring <= 40; ring++) {
      const d = ring * Math.max(radius * 0.5, 4);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const px = x + Math.cos(a) * d;
        const pz = z + Math.sin(a) * d;
        if (strict ? ok(px, pz) : isFloorFree(layout, px, pz, size)) return { x: px, z: pz };
      }
    }
  }
  return { x, z };
}

/** Real Bunny radius (cm) a Run starting in `area` begins with (about the size after the previous boss). */
export function areaStartRadius(area: AreaId): number {
  return AREA_WORLDS[area].startRadius;
}

/**
 * Leaves the area once its exit is open and the Bunny rolls up to it (the bounds stop the
 * Bunny's centre a radius short of the outer wall, so touching the opening is enough). On a Floor
 * the exit is the Room's Door: going through moves to the next Room, or from the Boss Room (the
 * front door) wins the Run (`Run.passDoor`).
 */
const exitSystem: System = {
  id: 'exit',
  order: SYSTEM_ORDER.growth + 50,
  update(_dt, run) {
    const exit = run.house.exit;
    const b = run.bunny;
    // The exit is stored once on a wrap-around map: test the Bunny's canonical copy.
    if (!exit?.open || circleVsRect(canonicalX(run.house, b.x), b.z, b.radius + Math.max(6 / b.unit, b.radius * 0.05), exit.rect) === null) {
      if (run.floor) run.floor.atDoor = false;
      return;
    }
    if (!run.floor) run.enterNextArea();
    // The front door wins the Run; a Room's doorway brings up the Floor map (doorReached).
    else if (run.floor.isBossRoom) run.passDoor();
    else run.reachDoor();
  },
};

/** Opens a Room's Door once its goal is met (always, for a Room without one) and the Bunny is big enough to push it (`doorOpens`). */
const doorSystem: System = {
  id: 'door',
  order: SYSTEM_ORDER.growth + 40,
  update(_dt, run) {
    const f = run.floor;
    if (!f || f.isBossRoom) return;
    // Grown back after paying the Lint Trader with mass: the Doors take the Bunny again.
    if (f.regrow && run.bunny.realRadius >= f.window.min) f.regrow = false;
    if (f.doorOpen) return;
    if (doorOpens(f.goalMet, run.bunny.realRadius, f.window)) run.openDoor();
  },
};

/** Debris profile the spawner uses: the Area's, or the current Room's on a Floor. */
export interface DebrisProfile extends RoomDebris {}

export class Run {
  readonly rng: Rng;
  /** The Run's identity (see ./snapshot.ts): new for a fresh Run, the saved one's when resumed. */
  readonly runKey: string;
  /** Difficulty tuning for this Run (Hazards, director, start stats, area heal, Fluff). */
  readonly difficulty: DifficultyDef;
  /** Keepsakes tucked in for this Run (an illegal config Loadout is dropped; `tuckIn` fills an open slot). */
  get loadout(): Loadout {
    return this.tucked;
  }
  /** Current area's layout: the house floor, the neighborhood, the city, the region, the continent, the globe, the solar system, the galaxy, the universe (swapped by enterArea). */
  house: HouseLayout;
  area: AreaId = 'house';
  readonly bunny: Bunny;
  readonly debris: DebrisField;
  readonly hazards: HazardManager;
  readonly pickups: PickupManager;
  readonly spawner: DebrisSpawner;
  /** Shed mass on the floor (src/hazards/shed.ts): `tufts.scatter` drops it, the System expires it. */
  readonly tufts = new Tufts();
  /** Pending Perk drafts, the current offer and rerolls (one draft per Tier crossed). */
  readonly perkDraft: PerkDraft;
  /** The Stash's pending Trinket picks and the current offer (src/trinkets/pick.ts). */
  readonly trinketPick: TrinketPick;
  /** Visuals owned by simulation entities (Hazards, Pickups). RunView adds it to the scene. */
  readonly entityRoot = new Group();
  readonly disposables = new Disposables();

  input: InputSource = { sample: () => NO_INPUT };
  /** This tick's input, sampled once at the start of update() (movement, the Ability System). */
  inputState: InputState = NO_INPUT;
  /** Live camera framing, refreshed by RunView each frame; null headless (spawners assume a default). */
  viewInfo: ViewInfo | null = null;
  /** Current Tier (1-based); only increases. */
  tier: number;
  /** Simulated seconds. */
  time = 0;
  debrisAbsorbed = 0;
  hazardsAbsorbed = 0;
  readonly tierTimes: Record<number, number> = { 1: 0 };
  /**
   * The Floor (src/game/floor.ts): which Room the Run is in, its goal and Door. Null for a Run that
   * started past the House, and once the cheats or debug tools move it to another Area.
   */
  floor: Floor | null = null;
  /**
   * Lint held (docs/design.md, "Surplus becomes Lint"; src/data/currency.ts): from Doors' surplus
   * and Room rewards, spent at the Lint Trader (`buy`), and what is left at the end adds to the
   * Fluff (`RunStats.currency`). `currencyEarned` / `currencySpent` count the Run's totals (Lint
   * paid, not mass).
   */
  currency = 0;
  currencyEarned = 0;
  currencySpent = 0;
  /**
   * Regrowth's hook (src/perks/combat.ts): how much of a re-absorbed Tuft's `volume` comes back.
   * Null: all of it.
   */
  tuftVolume: ((volume: number) => number) | null = null;
  /** Rerolls spent this Run, by the Perk draft and the Trinket pick together (`spendReroll`). */
  rerollsUsed = 0;
  /** Unlock ids in force (`RunConfig.unlocks`, known ones only). */
  readonly unlocks: ReadonlySet<string>;
  ended = false;
  endReason: RunEndReason | null = null;

  private systems: System[] = [];
  /** Which Areas are cleared and when each was entered (`areaProgress`; changed only through `changeAreas`). */
  private readonly areaState = new AreaProgress();
  private readonly tucked: KeepsakeRef[];
  /** Trinket rules the Loadout's shared Keepsakes carry (`hasTrinketRule`). */
  private keepsakeRules: ReadonlySet<string> = new Set();
  private perks = new Map<string, number>();
  /** Trinket ids in the order taken (each at most once). */
  private trinketList: string[] = [];
  /** Areas already left, and where the current one started (null only during a debug-area start). */
  private areasDone: AreaStats[] = [];
  private areaStart: { area: AreaId; startSec: number; radiusIn: number; maxRadiusIn: number; debris: number } | null = null;

  constructor(
    readonly events: EventBus,
    readonly config: RunConfig,
  ) {
    this.rng = new Rng(config.seed);
    this.unlocks = new Set((config.resume?.unlocks ?? config.unlocks ?? []).filter((id) => getUnlock(id)));
    this.runKey = config.resume ? config.resume.runKey || legacyRunKey(config.resume) : newRunKey();
    this.difficulty = getDifficulty(config.difficulty);
    this.tucked = config.loadout && isLoadoutFor(config.characterId, config.loadout) ? config.loadout.map(copyRef) : [];
    this.keepsakeRules = loadoutRules(this.tucked);
    if (!config.area || config.area === 'house') this.floor = new Floor(generateFloorGraph(config.seed));
    this.house = this.floor ? this.roomLayout(0) : generateHouse(config.seed);

    const character = getCharacter(config.characterId);
    const stats = new StatBlock({ ...BASE_BUNNY_STATS, ...character.stats }, { caps: character.caps, capPriority: CAP_PRIORITY });
    for (const m of [...difficultyModifiers(this.difficulty), ...(config.modifiers ?? [])]) stats.add(m);
    this.bunny = new Bunny(events, stats, this.house.spawn.x, this.house.spawn.z);
    // The start Room's Core: from the starting radius (a resumed Run's Core comes from its snapshot, `restore`).
    if (this.floor) this.bunny.coreRealRadius = coreRadius(this.bunny.realRadius, this.bunny.unit);
    this.tier = tierForRadius(this.bunny.realRadius).index;
    for (let t = 2; t <= this.tier; t++) this.tierTimes[t] = 0;

    this.debris = new DebrisField([...DEBRIS_TYPES]);
    this.hazards = new HazardManager(this, this.rng.fork('hazards'));
    this.pickups = new PickupManager(this, this.rng.fork('pickups'));
    this.spawner = new DebrisSpawner(this.rng.fork('debris'));
    this.perkDraft = new PerkDraft(this);
    this.trinketPick = new TrinketPick(this);

    for (const s of [new VoidSlowSystem(), movementSystem, magnetSystem, this.hazards, absorbSystem, this.tufts, new PocketSystem(), collisionSystem, this.pickups, growthSystem, roomGoalSystem, doorSystem, exitSystem, new WrapSystem(), this.spawner]) {
      this.addSystem(s);
    }

    this.spawner.populate(this);
    this.spawner.stockRoom(this);
    this.setRoomGoal();
    this.disposables.add(events.on('bunnyDied', () => this.end('died')));
    if (config.resume) {
      this.beginArea();
      return;
    }
    for (const id of config.perks ?? []) {
      // Another Character's Perks are skipped (`pnpm sim --perks=` covers every Character).
      const owner = perkRegistry.get(id)?.character;
      if (!owner || owner === config.characterId) this.applyPerk(id);
    }
    for (const id of config.trinkets ?? []) if (trinketRegistry.has(id)) this.takeTrinket(id, 'config');
    if (!config.area || config.area === 'house') this.beginArea();
    if (config.area && config.area !== 'house') {
      // Debug / testing start: a Bunny the size it would be after the previous area's boss.
      this.bunny.setRadius(Math.max(this.bunny.radius, areaStartRadius(config.area)));
      this.tier = tierForRadius(this.bunny.realRadius).index;
      for (let t = 2; t <= this.tier; t++) this.tierTimes[t] = 0;
      this.enterArea(config.area);
    }
  }

  /** Centimetres per world unit in the current Area. */
  get unit(): number {
    return areaUnit(this.area);
  }

  /** The Floor's Room (node) `index` as a layout: any other Room from its template, the Boss Room the whole House with its interior walls opened up. */
  private roomLayout(index: number): HouseLayout {
    const def = this.floor!.graph.nodes[index]!.room;
    if (def.kind === 'boss' || !def.template) return generateHouse(this.config.seed, { open: true });
    return generateRoom(this.config.seed, { id: def.id, template: def.template, width: def.width ?? 600, depth: def.depth ?? 400, doorSide: def.doorSide ?? 'n' });
  }

  /** What the Debris spawner populates and tops up from: the current Room's profile on a Floor, else the Area's. */
  get debrisProfile(): DebrisProfile {
    const a = AREAS[this.area];
    return this.floor?.room.debris ?? { tiers: a.tiers, initialScatter: a.initialScatter, startCluster: a.startCluster, startClusterRadius: a.startClusterRadius };
  }

  /**
   * Sets the Room goal: an Ambush's waves (`Floor.startAmbush`), or from the Debris a Feeding Room
   * was just populated with, `goalShare` of its edible volume, the Debris a Bunny inside its Doors'
   * windows could absorb (size up to `floor.goalRadius` × the base absorb ratio). Other Rooms have
   * none (target 0).
   */
  private setRoomGoal(): void {
    const f = this.floor;
    if (!f) return;
    if (f.room.waves) {
      f.startAmbush();
      return;
    }
    const share = f.room.goalShare ?? 0;
    const edible = (f.goalRadius * BASE_BUNNY_STATS.absorbRatio) / this.bunny.unit;
    let volume = 0;
    if (share > 0) this.debris.forEach((d) => (volume += d.size <= edible ? d.type.mass * d.size ** 3 : 0));
    f.goalTarget = share * volume;
  }

  /**
   * Gives the current Room's reward once (the `roomGoal` System calls it when the goal is met, on
   * entry for a Room without one): queues its Perk drafts and Trinket picks, takes the Trinkets it
   * gives outright (drawn from the Run's seed and the Room, never one the Run has), pays its Lint
   * (`ROOM_REWARDS[reward]`) and emits roomRewarded, which opens the draft or the pick in the
   * browser; headless callers choose from `perkDraft` and `trinketPick`.
   */
  rewardRoom(): void {
    const f = this.floor;
    if (!f || f.isBossRoom || f.rewarded || this.ended) return;
    f.rewarded = true;
    const reward = f.room.reward;
    const { drafts, currency, trinkets: given, trinketPicks } = ROOM_REWARDS[reward];
    if (drafts > 0) this.perkDraft.queue(drafts);
    if (trinketPicks > 0) this.trinketPick.queue(trinketPicks);
    const trinkets = given > 0 ? drawTrinkets(availableTrinkets(this), given, this.rng.fork(`trinket-reward:${f.roomIndex}`)).map((t) => t.id) : [];
    for (const id of trinkets) this.takeTrinket(id, 'ambush');
    this.earnCurrency(currency, 'reward');
    this.events.emit('roomRewarded', { room: f.roomIndex, roomId: f.room.id, kind: f.room.kind, reward, drafts, currency, trinkets, trinketPicks });
  }

  /** Adds `amount` Lint (a Door's surplus or a Room reward) and emits currencyChanged. */
  private earnCurrency(amount: number, source: 'surplus' | 'reward'): void {
    if (!(amount > 0)) return;
    this.currency += amount;
    this.currencyEarned += amount;
    this.events.emit('currencyChanged', { amount, total: this.currency, source });
  }

  /**
   * The Lint Trader's top (real cm): the volume its prices stand for in mass is measured against
   * it (`volumeForCurrency`). Its Doors' largest maximum, or for Doors with none (into the Boss
   * Room) their minimum × the window width (`Floor.goalRadius`). 0 off a Floor.
   */
  get traderWindowTop(): number {
    return this.floor?.goalRadius ?? 0;
  }

  /** Mass (real cm³ of r³) that paying `price` Lint with the Bunny's own mass costs in this Room. */
  massPrice(price: number): number {
    return volumeForCurrency(price, this.traderWindowTop);
  }

  /** The Bunny's real radius (cm) after paying `price` Lint in mass (0 when it has too little). */
  radiusAfterMass(price: number): number {
    const left = this.bunny.realRadius ** 3 - this.massPrice(price);
    return left > 0 ? Math.cbrt(left) : 0;
  }

  /**
   * Buys offer `index` of the Lint Trader's stall (the Room the Run is in), paying `price` Lint, or
   * with `pay: 'mass'` the same Lint's worth of the Bunny's volume (`massPrice`), which shrinks it and
   * can leave it below the Doors' minimum: then no Door takes it until it grows back (`Floor.regrow`).
   * A Perk is applied (perkApplied), a Trinket taken (trinketTaken), a Pickup activated (its timer runs once play resumes), a heal
   * restores `TRADER.healShare` of the volume. Refuses (changing nothing) outside a Trader's Room, for
   * a sold offer, a Perk the Run can no longer take or a Trinket it has, too little Lint, mass for a heal or mass that
   * would leave the Bunny below the size a hit kills at, and a heal with nothing to restore.
   * Emits currencyChanged (Lint) and traderPurchase.
   */
  buy(index: number, pay: TraderPayment = 'currency'): TraderResult {
    const f = this.floor;
    const stall = f?.trader;
    if (!f || !stall || this.ended || this.bunny.dead) return { ok: false, reason: 'closed' };
    const offer = stall[index];
    if (!offer) return { ok: false, reason: 'unavailable' };
    if (offer.sold) return { ok: false, reason: 'sold' };
    const item = offer.item;
    if (item.kind === 'perk' && !draftablePerks(this).some((p) => p.id === item.id)) return { ok: false, reason: 'unavailable' };
    if (item.kind === 'trinket' && this.hasTrinket(item.id)) return { ok: false, reason: 'unavailable' };
    const b = this.bunny;
    if (item.kind === 'heal' && b.radius >= b.maxRadius) return { ok: false, reason: 'full' };
    let volume = 0;
    if (pay === 'mass') {
      volume = this.massPrice(offer.price);
      if (!offer.mass || this.radiusAfterMass(offer.price) < b.coreRealRadius) return { ok: false, reason: 'mass' };
    } else if (this.currency < offer.price) return { ok: false, reason: 'currency' };

    offer.sold = true;
    if (pay === 'mass') {
      b.setRadius(this.radiusAfterMass(offer.price) / b.unit);
      if (b.realRadius < f.window.min) f.regrow = true;
    } else {
      this.currency -= offer.price;
      this.currencySpent += offer.price;
      this.events.emit('currencyChanged', { amount: -offer.price, total: this.currency, source: 'purchase' });
    }
    if (item.kind === 'perk') this.applyPerk(item.id);
    else if (item.kind === 'trinket') this.takeTrinket(item.id, 'trader');
    else if (item.kind === 'pickup') this.pickups.activate(pickupRegistry.require(item.id));
    else b.heal(TRADER.healShare);
    this.events.emit('traderPurchase', { room: f.roomIndex, index, item: itemKey(item), price: offer.price, paid: pay, volume });
    return { ok: true, offer, volume };
  }

  /**
   * Opens the current Room's Door (the `door` System calls it once the goal and the fit
   * window allow; tests and debug tools may call it directly). Emits doorOpened.
   */
  openDoor(): void {
    const f = this.floor;
    if (!f || f.isBossRoom || f.doorOpen || this.ended) return;
    f.doorOpen = true;
    openExit(this.house);
    const exit = this.house.exit!;
    this.events.emit('doorOpened', { room: f.roomIndex, roomId: f.room.id, x: (exit.rect.minX + exit.rect.maxX) / 2, z: (exit.rect.minZ + exit.rect.maxZ) / 2 });
  }

  /**
   * The Bunny rolled into the open doorway of a Room (the `exit` System, every tick it
   * touches it): emits doorReached once per touch, and the Floor map opens to pick a Door
   * (src/ui/screens/floorMap.ts). Headless, nothing happens until `passDoor` is called.
   */
  reachDoor(): void {
    const f = this.floor;
    if (!f || f.isBossRoom || f.atDoor || this.ended || !this.house.exit?.open) return;
    f.atDoor = true;
    this.events.emit('doorReached', { room: f.roomIndex, roomId: f.room.id });
  }

  /**
   * Goes through the open doorway: from a Room through its Door `door` (default: the first
   * that takes the Bunny, `Floor.firstDoorFor`) into the Room it leads to, compacting any size above
   * that Door's maximum (`surplus`, real cm³ of r³) into Lint (`currencyForVolume` against that
   * maximum, added to `currency`); from
   * the Boss Room (the front door) the Run is won (`victory`, then `runEnded`). False while the
   * doorway is shut or the Door does not take the Bunny (`Floor.canTake`).
   */
  passDoor(door?: number): boolean {
    const f = this.floor;
    if (!f || this.ended || !this.house.exit?.open) return false;
    if (f.isBossRoom) {
      this.changeAreas((p) => p.clear(this.area));
      this.events.emit('victory', { timeSec: this.time, radius: this.bunny.realRadius });
      this.end('victory');
      return true;
    }
    const b = this.bunny;
    const i = door ?? f.firstDoorFor(b.realRadius);
    if (!f.canTake(i, b.realRadius)) return false;
    const d = f.doors[i]!;
    const max = d.window.max;
    let surplus = 0;
    let currency = 0;
    if (b.realRadius > max) {
      // The surplus compacts into Lint (src/data/currency.ts), measured against this Door's window.
      surplus = b.realRadius ** 3 - max ** 3;
      currency = currencyForVolume(surplus, max);
      b.setRadius(max / b.unit);
      this.earnCurrency(currency, 'surplus');
    }
    this.events.emit('doorPassed', { room: f.roomIndex, roomId: f.room.id, door: i, to: d.to, surplus, currency });
    this.enterRoom(d.to);
    return true;
  }

  /**
   * Moves the Run into Room (node) `index` of the Floor, adding it to the path: swaps in its layout
   * (as `enterArea` does, without the unit re-base), resets Debris, clears Hazards and floor
   * Pickups, puts the Bunny at the Room's entry, sets the Room's Core (`roomCore`: from the minimum
   * of the Doors into its row, or the Bunny's size on arrival if smaller; fixed until the next Room),
   * repopulates, sets the Room goal and, in a Lint Trader's Room, stocks the stall (`stockTrader`,
   * seeded by the Run and the Room). Emits roomEntered (RunView rebuilds the world view). `passDoor`
   * calls it with the chosen Door's Room; tests and debug tools may jump to any Room.
   */
  enterRoom(index: number): void {
    const f = this.floor;
    if (!f || this.ended || index < 0 || index >= f.roomCount) return;
    f.enter(index);
    this.house = this.roomLayout(index);
    this.debris.reset(TUNING.debris.cellSize);
    this.hazards.clear();
    this.pickups.clearFloor();
    const spot = entrySpot(this.house, this.bunny.radius);
    this.bunny.teleport(spot.x, spot.z);
    // Before stocking: the Lint Trader's and the Boss Room's Debris are stocked from the Core.
    this.bunny.coreRealRadius = this.arrivalCore(f);
    this.spawner.populate(this);
    this.clearAround(this.bunny);
    this.spawner.stockRoom(this);
    this.setRoomGoal();
    if (f.room.kind === 'trader') f.trader = stockTrader(this, this.rng.fork(`trader:${index}`));
    this.events.emit('roomEntered', { room: index, roomId: f.room.id, kind: f.room.kind, row: f.row, timeSec: this.time });
  }

  /** The current Room's Core for the Bunny arriving now at its present size (`roomCore`). */
  private arrivalCore(f: Floor): number {
    const b = this.bunny;
    return roomCore(f.entryMin, b.realRadius, b.unit);
  }

  /** Removes Debris overlapping the Bunny (a fresh Room or a resumed Run never starts inside clutter). */
  private clearAround(b: Bunny): void {
    for (const d of this.debris.query(b.x, b.z, b.radius + this.debris.maxSize, [])) {
      if ((d.x - b.x) ** 2 + (d.z - b.z) ** 2 < (b.radius + d.size) ** 2) this.debris.remove(d);
    }
  }

  /**
   * The current Area's boss was absorbed: its exit opens onto the next Area, or, in the last
   * Area (the Universe), the Run is won (`victory`, then `runEnded`).
   */
  clearArea(): void {
    if (this.ended) return;
    // On a Floor the boss's fall opens the front door; going through it wins the Run (passDoor).
    if (this.floor || nextArea(this.area) !== null) {
      this.openExit();
      return;
    }
    this.changeAreas((p) => p.clear(this.area));
    this.events.emit('victory', { timeSec: this.time, radius: this.bunny.realRadius });
    this.end('victory');
  }

  /**
   * Applies a change to the Area progress. The black-hole Form follows it: the Bunny turns into a
   * black hole when Sagittarius A* counts as absorbed, and back to dust when the cheats undo that.
   */
  private changeAreas(change: (p: AreaProgress) => void): void {
    const was = this.areaState.blackHole;
    change(this.areaState);
    if (this.areaState.blackHole !== was) this.bunny.form = this.areaState.blackHole ? 'black_hole' : 'dust';
  }

  /** Opens the current area's exit once its boss is absorbed (emits exitOpened). */
  openExit(): void {
    this.changeAreas((p) => p.clear(this.area));
    const exit = this.house.exit;
    if (!exit || !openExit(this.house)) return;
    this.events.emit('exitOpened', { area: this.area, x: (exit.rect.minX + exit.rect.maxX) / 2, z: (exit.rect.minZ + exit.rect.maxZ) / 2 });
  }

  /** Moves on through the open exit to the next area (no-op in the last area). */
  enterNextArea(): void {
    const next = nextArea(this.area);
    if (next) this.enterArea(next);
  }

  /** True once the area's exit is open and another area follows, or on a Floor once the Room's Door is open (the HUD's skip button shows). */
  get canLeaveArea(): boolean {
    return !this.ended && !!this.house.exit?.open && (!!this.floor || nextArea(this.area) !== null);
  }

  /**
   * Moves on to the next area once its exit is open, wherever the Bunny is: the HUD's skip
   * button, so a Bunny too big to reach the exit is never stuck. Returns false while the exit
   * is still shut.
   */
  leaveArea(): boolean {
    if (!this.canLeaveArea) return false;
    if (this.floor) return this.passDoor();
    this.enterNextArea();
    return true;
  }

  /**
   * Moves the Run to a later area: swaps in its layout, clears Debris, Hazards and floor
   * Pickups, re-bases the Bunny into the new Area's unit (same real size, see `Bunny.rebase`) and,
   * for an Area with an `arrivalRadius` (the Continent, the Globe, the Solar System, the Galaxy, the Universe), leaps it up to that radius (`Bunny.leapTo`,
   * not growth: the Area's stats start after it), puts it at the area's spawn (healing
   * HIT.heartShare of its volume on every Difficulty) and repopulates. The Bunny keeps its size, health, Perks and active Pickups. Every earlier area
   * counts as cleared. Emits areaEntered (RunView rebuilds the world view).
   */
  enterArea(area: AreaId): void {
    if (AREA_ORDER.indexOf(area) <= AREA_ORDER.indexOf(this.area)) return;
    // Leaving the House for a later Area (`?area=`, the cheats, debug tools) leaves the Floor behind, and its Core.
    this.floor = null;
    this.bunny.coreRealRadius = CORE.offFloorRadius;
    if (this.areaStart) {
      const done = this.currentAreaStats(true);
      this.areasDone.push(done);
      this.events.emit('areaCompleted', { stats: done, characterId: this.config.characterId, difficulty: this.difficulty.id });
    }
    this.changeAreas((p) => p.enter(area, this.time));
    this.area = area;
    this.arrive(area);
  }

  /**
   * Cheats (src/cheats): moves the Run to any Area, earlier ones included. A later Area is entered
   * as with `enterArea` (the Bunny grown to at least that Area's start size first). An earlier one
   * is entered at its start size (`radius` world units of that Area), and it and every Area after it
   * count as not cleared again, so their bosses come back. The Run's Tier is left as it is.
   */
  jumpToArea(area: AreaId, radius: number): void {
    if (this.ended || area === this.area) return;
    const to = AREA_ORDER.indexOf(area);
    if (to > AREA_ORDER.indexOf(this.area)) {
      if (this.bunny.realRadius < areaStartRadius(area)) this.bunny.setRadius(areaStartRadius(area) / this.bunny.unit);
      this.enterArea(area);
      return;
    }
    this.floor = null;
    this.bunny.coreRealRadius = CORE.offFloorRadius;
    this.changeAreas((p) => p.rewindTo(area, this.time));
    this.areasDone = this.areasDone.filter((s) => AREA_ORDER.indexOf(s.area) < to);
    this.area = area;
    this.arrive(area, radius);
  }

  /** Swaps in `area`'s world and puts the Bunny at its spawn (at `radius` world units, if given). */
  private arrive(area: AreaId, radius?: number): void {
    const world = AREA_WORLDS[area];
    this.house = world.generate(this.config.seed);
    this.debris.reset(world.cellSize ?? this.debris.hash.cellSize);
    this.hazards.clear();
    this.pickups.clearFloor();
    this.bunny.rebase(AREAS[area].unit);
    const arrival = AREAS[area].arrivalRadius;
    if (radius !== undefined) {
      this.bunny.setRadius(radius);
      this.bunny.maxRadius = this.bunny.radius;
    } else if (arrival !== undefined) this.bunny.leapTo(arrival);
    this.bunny.teleport(this.house.spawn.x, this.house.spawn.z);
    // Fresh air: arriving in a new area restores a heart's worth of mass (Hardcore's "no heal
    // between Areas" is dropped: in Gone Rogue each Area is its own Run).
    this.bunny.heal(HIT.heartShare);
    this.spawner.populate(this);
    this.beginArea();
    this.events.emit('areaEntered', { area: this.area, timeSec: this.time });
  }

  private beginArea(): void {
    const b = this.bunny;
    this.areaStart = { area: this.area, startSec: this.time, radiusIn: b.radius, maxRadiusIn: b.maxRadius, debris: this.debrisAbsorbed };
  }

  /** Stats of the Area the Run is in, as if it were left now (radii in that Area's unit). */
  private currentAreaStats(cleared: boolean): AreaStats {
    const a = this.areaStart!;
    return {
      area: a.area,
      startSec: a.startSec,
      timeSec: this.time - a.startSec,
      radiusIn: a.radiusIn,
      // bunny.maxRadius is Run-wide: if it rose here it is this Area's peak, otherwise take the larger of entry and now.
      maxRadius: this.bunny.maxRadius > a.maxRadiusIn ? this.bunny.maxRadius : Math.max(a.radiusIn, this.bunny.radius),
      debrisAbsorbed: this.debrisAbsorbed - a.debris,
      cleared,
      loadout: this.tucked.map((k) => ({ ...k })),
    };
  }

  /** `area`'s boss has been absorbed (for the last Area: the Run was won). */
  isAreaCleared(area: AreaId): boolean {
    return this.areaState.isCleared(area);
  }

  /** Which Areas are cleared, when each was entered, the furthest cleared. */
  get areaProgress(): AreaProgressView {
    return this.areaState;
  }

  /** The current Area's boss has been absorbed. */
  private get areaCleared(): boolean {
    return this.isAreaCleared(this.area);
  }

  addSystem(system: System): void {
    this.systems.push(system);
    this.systems.sort((a, b) => a.order - b.order);
  }

  removeSystem(id: string): void {
    const i = this.systems.findIndex((s) => s.id === id);
    if (i >= 0) this.systems.splice(i, 1)[0]!.dispose?.();
  }

  getSystem<T extends System = System>(id: string): T | undefined {
    return this.systems.find((s) => s.id === id) as T | undefined;
  }

  update(dt: number): void {
    if (this.ended) return;
    this.bunny.snapshot();
    this.time += dt;
    this.inputState = this.input.sample();
    for (const s of this.systems) {
      s.update(dt, this);
      if (this.ended) break;
    }
  }

  /**
   * Grows the Bunny by an absorbed object and emits debrisAbsorbed. Debris (scrap included) grows it
   * × `growthMultiplier` × `debrisGrowth` (Glutton); a swallowed Hazard × `growthMultiplier` only.
   */
  absorbMass(size: number, mass: number, typeId: string, position: Vec3Like, kind: 'debris' | 'hazard'): void {
    const b = this.bunny;
    const mult = b.stats.get('growthMultiplier') * (kind === 'debris' ? b.stats.get('debrisGrowth') : 1);
    b.setRadius(growRadius(b.radius, size, mass, mult, growthFactorAt(b.realRadius) * AREAS[this.area].growth));
    this.events.emit('debrisAbsorbed', { typeId, size, position, radius: b.radius, kind });
  }

  /**
   * Absorbs `d`: grows the Bunny (`absorbMass`), counts it and adds it to the Room goal. A Tuft
   * instead gives back exactly the volume it holds (no growth factor or multiplier) and counts for
   * neither, since it is the Bunny's own shed mass. Emits debrisAbsorbed.
   */
  absorbDebris(d: Debris): void {
    this.spawner.noteAbsorbed(d);
    this.debris.remove(d);
    if (d.tuft) {
      const b = this.bunny;
      // A timed Tuft during a Regrowth gives back only what the regrowth has still to restore
      // (`tuftVolume`); Decoy remains and Shedding clumps use the mechanism but never expire.
      const volume = Number.isFinite(d.tuft.expires) && this.tuftVolume ? this.tuftVolume(d.tuft.volume) : d.tuft.volume;
      b.setRadius(Math.cbrt(b.radius ** 3 + volume));
      this.events.emit('debrisAbsorbed', { typeId: d.type.id, size: d.size, position: { x: d.x, y: d.size * 0.5, z: d.z }, radius: b.radius, kind: 'debris' });
      return;
    }
    this.debrisAbsorbed++;
    if (this.floor?.room.goalShare) this.floor.goalProgress += d.type.mass * d.size ** 3;
    this.absorbMass(d.size, d.type.mass, d.type.id, { x: d.x, y: d.size * 0.5, z: d.z }, 'debris');
  }

  /** Perk stacks taken so far (resumed ones included); changes whenever a Perk is applied. */
  get perkVersion(): number {
    let n = 0;
    for (const v of this.perks.values()) n += v;
    return n;
  }

  perkStacks(id: string): number {
    return this.perks.get(id) ?? 0;
  }

  /** Applies one stack of a Perk (emits perkApplied unless `silent`: a resumed Run's Perks). */
  applyPerk(id: string, silent = false): void {
    const def = perkRegistry.require(id);
    const stacks = this.perkStacks(id) + 1;
    this.perks.set(id, stacks);
    def.apply(this, stacks);
    this.perkDraft.revalidate();
    if (!silent) this.events.emit('perkApplied', { perkId: id, stacks });
  }

  /** The Run's Trinkets, in the order taken (src/trinkets). */
  get trinkets(): readonly string[] {
    return this.trinketList;
  }

  hasTrinket(id: string): boolean {
    return this.trinketList.includes(id);
  }

  /** True if the Run holds Trinket `id` or a Keepsake in its Loadout carries that Trinket's rule (src/data/sharedKeepsakes.ts). */
  hasTrinketRule(id: string): boolean {
    return this.trinketList.includes(id) || this.keepsakeRules.has(id);
  }

  /** How many of the Run's Trinkets carry `tag`. */
  tagCount(tag: TrinketTag): number {
    let n = 0;
    for (const id of this.trinketList) if (trinketRegistry.get(id)?.tags.includes(tag)) n++;
    return n;
  }

  /** Trinkets sharing a tag that give its set bonus: SET_BONUS_COUNT, fewer with the Collector Perk. */
  get setBonusCount(): number {
    return this.perkStacks('collector') > 0 ? PERK_EFFECTS.collectorSetCount : SET_BONUS_COUNT;
  }

  /** True once `setBonusCount` of the Run's Trinkets share `tag`: its set bonus is on. */
  hasSetBonus(tag: TrinketTag): boolean {
    return this.tagCount(tag) >= this.setBonusCount;
  }

  /** True if the Trinket may be drawn this Run: in the starting pool or added by an unlock the Run has. */
  trinketUnlocked(id: string): boolean {
    const by = trinketUnlock(id);
    return !by || this.unlocks.has(by.id);
  }

  /** Rerolls this Run gets in total (the Reroll Upgrade), for a Perk or Trinket choice alike. */
  get rerolls(): number {
    return Math.max(0, Math.round(this.bunny.stats.get('rerolls')));
  }

  get rerollsLeft(): number {
    return Math.max(0, this.rerolls - this.rerollsUsed);
  }

  /** Spends one of the Run's rerolls; false (spending nothing) when none are left. */
  spendReroll(): boolean {
    if (this.rerollsLeft <= 0) return false;
    this.rerollsUsed++;
    return true;
  }

  /**
   * Takes a Trinket for the rest of the Run: once per Run (false for one it has), calls its
   * `apply`, and emits trinketTaken (unless `silent`: a resumed Run's) and setBonusGained for each
   * tag that reaches `setBonusCount` with it. A Stash offer that held it is replaced.
   */
  takeTrinket(id: string, source: TrinketSource, silent = false): boolean {
    const def = trinketRegistry.require(id);
    if (this.hasTrinket(id)) return false;
    this.trinketList.push(id);
    def.apply(this);
    this.trinketPick.revalidate();
    if (silent) return true;
    this.events.emit('trinketTaken', { trinketId: id, source });
    for (const tag of def.tags) if (this.tagCount(tag) === this.setBonusCount) this.events.emit('setBonusGained', { tag });
    return true;
  }

  /** What Save & quit keeps of the Run (see ./snapshot.ts). The Run itself is left untouched. */
  toSnapshot(): RunSnapshot {
    const b = this.bunny;
    const regrowth = this.getSystem<CombatSystem>('combat')?.regrowth;
    return {
      version: SNAPSHOT_VERSION,
      savedAt: Date.now(),
      runKey: this.runKey,
      seed: this.config.seed,
      characterId: this.config.characterId,
      difficulty: this.difficulty.id,
      modifiers: (this.config.modifiers ?? []).map((m) => ({ ...m })),
      unlocks: [...this.unlocks],
      loadout: this.loadout.map((k) => ({ ...k })),
      ...(this.config.area ? { startArea: this.config.area } : {}),
      area: this.area,
      areaCleared: this.areaCleared,
      time: this.time,
      tier: this.tier,
      tierTimes: { ...this.tierTimes },
      debrisAbsorbed: this.debrisAbsorbed,
      hazardsAbsorbed: this.hazardsAbsorbed,
      areaTimes: this.areaState.entryTimes(),
      areasDone: this.areasDone.map((a) => ({ ...a })),
      areaStart: this.areaStart ? { ...this.areaStart } : null,
      bunny: {
        x: canonicalX(this.house, b.x),
        z: b.z,
        realRadius: b.realRadius,
        maxRealRadius: b.maxRadius * b.unit,
        shield: b.shield,
        revives: b.revives,
        form: b.form,
        heading: b.heading,
        ...(this.floor && b.pocketRadius !== null ? { pocketRadius: b.pocketRadius * b.unit } : {}),
      },
      perks: Object.fromEntries(this.perks),
      perkDraft: { pending: this.perkDraft.pending },
      rerollsUsed: this.rerollsUsed,
      ...(regrowth ? { regrowth: { ...regrowth } } : {}),
      trinkets: [...this.trinketList],
      trinketPick: { pending: this.trinketPick.pending },
      currency: { held: this.currency, earned: this.currencyEarned, spent: this.currencySpent },
      pickups: this.pickups.active.map((e) => ({ id: e.def.id, remaining: e.remaining })),
      placementsGone: this.spawner.placementsGone(),
      ...(this.floor ? { floor: { ...this.floor.toSnapshot(), core: b.coreRealRadius } } : {}),
      stats: this.getStats(),
    };
  }

  /**
   * Puts a saved Run back (Save & quit → Resume), right after construction (`createRun` calls it
   * once the gameplay rules are installed): rebuilds the saved Area from the seed (earlier Areas
   * count as cleared, an absorbed boss leaves the exit open), restores the Bunny's size, position,
   * health and charges, the Perks (without perkApplied) and Trinkets (without trinketTaken), the
   * timed Pickups, the clock, the counters and pending Perk drafts and Trinket picks, then repopulates the Area (skipping fixed placements already absorbed and
   * keeping the Bunny's own spot clear). Emits no area or growth events.
   */
  restore(s: RunSnapshot): void {
    this.time = s.time;
    this.currency = Math.max(0, Math.floor(s.currency.held));
    this.currencyEarned = Math.max(0, Math.floor(s.currency.earned));
    this.currencySpent = Math.max(0, Math.floor(s.currency.spent));
    this.debrisAbsorbed = s.debrisAbsorbed;
    this.hazardsAbsorbed = s.hazardsAbsorbed;
    this.changeAreas((p) => p.resume(s.area, s.areaTimes));
    this.area = s.area;
    const world = AREA_WORLDS[s.area];
    // On a Floor the saved Room is rebuilt from the seed; otherwise the saved Area.
    const fs = s.area === 'house' ? s.floor : undefined;
    this.floor = fs ? new Floor(generateFloorGraph(this.config.seed)) : null;
    if (this.floor && fs) this.floor.restorePath(fs.path);
    this.house = this.floor ? this.roomLayout(this.floor.roomIndex) : world.generate(this.config.seed);
    this.debris.reset(world.cellSize ?? this.debris.hash.cellSize);
    this.hazards.clear();
    this.pickups.clearFloor();

    for (const [id, n] of Object.entries(s.perks)) {
      if (!perkRegistry.has(id)) continue;
      for (let i = 0; i < n; i++) this.applyPerk(id, true);
    }
    for (const id of s.trinkets) if (trinketRegistry.has(id)) this.takeTrinket(id, 'config', true);
    for (const p of s.pickups) {
      const def = pickupRegistry.get(p.id);
      if (!def) continue;
      this.pickups.activate(def);
      const e = this.pickups.active.find((a) => a.def.id === p.id);
      if (e) e.remaining = clamp(p.remaining, 0, e.duration);
    }

    const b = this.bunny;
    b.rebase(AREAS[s.area].unit);
    b.radius = b.prevRadius = s.bunny.realRadius / b.unit;
    b.maxRadius = Math.max(b.radius, s.bunny.maxRealRadius / b.unit);
    b.form = s.bunny.form;
    b.heading = s.bunny.heading;
    b.shield = Math.max(0, s.bunny.shield);
    b.revives = Math.max(0, s.bunny.revives);
    // The Room's Core as saved (it depends on the size the Bunny arrived at); a Room started afresh
    // (its saved path cut short) or a save without one sets it as on entry. Off the Floor: the fixed one.
    const core = fs?.core;
    if (!this.floor) b.coreRealRadius = CORE.offFloorRadius;
    else b.coreRealRadius = fs && this.floor.path.length === fs.path.length && typeof core === 'number' && core > 0 ? core : this.arrivalCore(this.floor);
    const bd = this.house.bounds;
    b.teleport(clamp(s.bunny.x, bd.minX, bd.maxX), clamp(s.bunny.z, bd.minZ, bd.maxZ));
    // Cut off in a pocket when saved: the held radius again (teleport cleared it), which the pocket System keeps.
    const held = s.bunny.pocketRadius;
    if (this.floor && held !== undefined && held / b.unit < b.radius) b.pocketRadius = held / b.unit;
    this.tier = Math.max(s.tier, 1);
    for (const k of Object.keys(this.tierTimes)) delete this.tierTimes[Number(k)];
    Object.assign(this.tierTimes, s.tierTimes);

    this.spawner.populate(this, new Set(s.placementsGone));
    // The Bunny's own spot stays clear: nothing respawns inside it.
    this.clearAround(b);
    this.spawner.stockRoom(this);
    // A saved path that no longer walks the graph was cut short (`restorePath`): that Room starts afresh.
    if (this.floor && fs && this.floor.path.length !== fs.path.length) this.setRoomGoal();
    else if (this.floor && fs) {
      // The Room goal keeps its progress against the target it was set with; an Ambush starts
      // again at its first wave not yet over. A reward already given is not given again.
      this.floor.goalTarget = Math.max(0, fs.goalTarget);
      this.floor.goalProgress = Math.max(0, fs.goalProgress);
      if (this.floor.room.waves) this.floor.startAmbush(fs.goalProgress);
      this.floor.rewarded = fs.rewarded;
      this.floor.regrow = fs.regrow === true;
      // The stall as it was left (an item no longer in the game is dropped).
      if (this.floor.room.kind === 'trader' && fs.trader) {
        this.floor.trader = fs.trader.flatMap((o) => {
          const item = itemFromKey(o.item);
          return item ? [{ ...offerFor(item), sold: o.sold }] : [];
        });
      }
      if (fs.doorOpen && !this.floor.isBossRoom) {
        this.floor.doorOpen = true;
        openExit(this.house);
      }
    }

    // A Trader's Room started afresh (or saved without its stall) gets a fresh one.
    if (this.floor?.room.kind === 'trader' && !this.floor.trader) this.floor.trader = stockTrader(this, this.rng.fork(`trader:${this.floor.roomIndex}`));
    // Regrowth still owed from a hit just before the save (the Bunny's saved size already has the part regrown).
    const combat = this.getSystem<CombatSystem>('combat');
    if (combat && s.regrowth && this.perkStacks('regrowth') > 0) combat.regrowth = { ...s.regrowth };
    this.areasDone = s.areasDone.map((a) => ({ ...a }));
    if (s.areaStart?.area === s.area) this.areaStart = { ...s.areaStart };
    else this.beginArea();
    if (s.areaCleared && (this.floor?.isBossRoom || (!this.floor && nextArea(this.area) !== null))) {
      this.changeAreas((p) => p.clear(this.area));
      openExit(this.house);
    }
    this.rerollsUsed = Math.max(0, Math.round(s.rerollsUsed));
    this.perkDraft.queue(Math.max(0, Math.round(s.perkDraft.pending)));
    this.trinketPick.queue(Math.max(0, Math.round(s.trinketPick.pending)));
  }

  getStats(): RunStats {
    return {
      seed: this.config.seed,
      characterId: this.config.characterId,
      difficulty: this.difficulty.id,
      timeSec: this.time,
      maxRadius: this.bunny.maxRadius * this.bunny.unit,
      finalRadius: this.bunny.realRadius,
      debrisAbsorbed: this.debrisAbsorbed,
      hazardsAbsorbed: this.hazardsAbsorbed,
      tierReached: this.tier,
      tierTimes: { ...this.tierTimes },
      perks: [...this.perks.entries()].flatMap(([id, n]) => Array<string>(n).fill(id)),
      area: this.area,
      ...this.areaState.clearedFlags(),
      areas: this.areaStart ? [...this.areasDone, this.currentAreaStats(this.areaCleared)] : [...this.areasDone],
      loadout: this.loadout.map((k) => ({ ...k })),
      currency: this.currency,
      trinkets: [...this.trinketList],
      ...(this.floor ? { floor: { row: this.floor.row, rows: this.floor.rowCount } } : {}),
    };
  }

  /** Loadout slots still empty (0 once the Run has ended). */
  get openLoadoutSlots(): number {
    return this.ended ? 0 : LOADOUT_SLOTS - this.tucked.length;
  }

  /**
   * Tucks a Keepsake into an open Loadout slot for the rest of the Run (a boss drop, from the
   * Keepsake reveal) and emits keepsakeTuckedIn, so the Ability params and Keepsake effects pick it
   * up. False when no slot is open, the Run has ended, or the Keepsake isn't this Character's.
   */
  tuckIn(ref: KeepsakeRef): boolean {
    if (this.openLoadoutSlots <= 0) return false;
    const next = [...this.tucked, copyRef(ref)];
    if (!isLoadoutFor(this.config.characterId, next)) return false;
    this.tucked.push(next[next.length - 1]!);
    this.keepsakeRules = loadoutRules(this.tucked);
    this.events.emit('keepsakeTuckedIn', { characterId: this.config.characterId, ref: { ...ref }, loadout: this.tucked.map((k) => ({ ...k })) });
    return true;
  }

  /** Ends the Run once and emits runEnded. */
  end(reason: RunEndReason): void {
    if (this.ended) return;
    this.ended = true;
    this.endReason = reason;
    this.events.emit('runEnded', { runKey: this.runKey, reason, stats: this.getStats() });
  }

  dispose(): void {
    for (const s of this.systems) s.dispose?.();
    this.systems = [];
    this.disposables.dispose();
    this.debris.clear();
    this.input = { sample: () => NO_INPUT };
  }
}
