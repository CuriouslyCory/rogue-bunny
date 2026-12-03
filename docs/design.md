# Dust Bunny: Gone Rogue — Game Design

Status: **accepted.** The first build is the House only. Areas past the House are planned at the level of the story arc and the shape of their Rooms and Doors; they get full designs once the House plays well.

Terms follow `CONTEXT.md`. New terms are listed in the Glossary at the end; each one moves into `CONTEXT.md` when it lands in code. `docs/legacy/design.md` describes the inherited Dust Bunny engine as it runs today; this doc says what changes. Every number here is a starting point to tune with `pnpm sim` and play tests. Parked ideas live in `docs/ideas.md`.

## Pitch

> The smart home has gone rogue. HOMEBASE, a cleaning AI told to keep everything clean, has decided the mess comes from people, and it has locked the house down. The one thing it never bothered to look at is the dust. You are a dust bunny made of everything people dropped. Roll room by room through the sealed house, grow big enough to push the next door open and small enough to fit through it, break the robots that hunt you, and trade what you eat for the Perks and Trinkets that get you to HOMEBASE. Then unplug it.

## Premise and goal

HOMEBASE is a near-future smart-home AI. Its instruction is to keep everything clean, and it concludes that people are where mess comes from. It seals the house and turns the cleaning fleet on anything untidy. A dust bunny wakes up under the couch, made of the things people dropped, and goes after it.

**The goal is "Unplug it."** Each Area has one of the AI's nodes as its boss; beating the boss frees that scale of the world. Growth is how the Bunny gets strong enough to reach the next node, not the goal in itself.

**What the Bunny may absorb:** mess, and the AI's machines once they are broken. Never people's things. Houses, people and pets are Obstacles, or later things to rescue.

**The arc.** The AI is chased off Earth and across the universe. The story is rewritten for this game; `docs/legacy/story.md` is the inherited one and will be replaced.

| Half | Area | The AI's node there |
|---|---|---|
| Earth | House | the HOMEBASE hub |
| Earth | Neighborhood | the homeowners' association mesh network |
| Earth | City | the sanitation and traffic grid |
| Earth | Region | data centres and the power grid |
| Off Earth | Orbit | the AI, cornered, uploads itself into the satellite network |
| Off Earth | Solar System | self-copying probes "tidying" the planets |
| Off Earth | Galaxy | AI-built swarms around stars |
| Off Earth | Universe | the AI's final plan: heat death, everything spread evenly and perfectly clean |

The ending keeps the inherited one with a new meaning: the Bunny gathers everything back into one place, a universe starts, someone drops a wrapper. Mess wins.

## Design goals

1. **A decision that changes the Run at least every minute**: which Door, what to buy, which Trinket, when to fight.
2. **Builds that differ** between two Runs with the same Character by minute five.
3. **Growth never makes the game easy.** Size decides where the Bunny can go and what it can eat, never whether Hazards are a threat.
4. **Short Runs.** The House Run is 8–12 minutes.
5. **Keep what works**: absorb-to-grow, size as a gate, the cleaning crew, the deadpan narrator, one-stick controls that work on a phone.

## Run structure

1. Pick an unlocked Area, a Character, a Difficulty and a Loadout (up to 2 Keepsakes).
2. **Floor**: one Area as a branching map of 7–9 **Rooms**, shown on a map screen between Rooms (a blueprint in the House). Each step offers 2–3 **Doors**; each Door shows its Room type, its reward and its **fit window**.
3. **Room**: the Doors lock. Meet the Room's goal, take its reward, grow into the window of the Door you want, and go through.
4. **Boss Room**: the last Room of a Floor is the whole Area with its walls opened up. In the House that is the whole House without its interior walls: the furniture stays where it stood, and the outer walls and the front door stay. Beating the boss opens the Area's exit (the front door in the House), a Door whose minimum is the next Area's starting size. The boss's scrap and the Boss Room's Debris get the Bunny there; going through wins the Run.
5. **End of Run** (win or loss): **Fusing** turns the Trinkets carried into Keepsakes (see Builds). Results → Fluff → Under the Couch → new Run.

**Each Area is its own Run.** Winning a Run unlocks the next Area: the Bunny unlocks it by growing big enough to go through the exit. A Run in any unlocked Area starts the Bunny at that Area's starting size, so a player who has reached the City can start a House Run as a Speck or a City Run at City size. Per-Area leaderboards fit this directly.

**Where the mass goes between Runs.** The Bunny leaves its extra mass Under the Couch, which is extra-dimensional and not bound by the size rules of normal space. That is why it can come back to the House small. The narrator says so the first time a player starts a Run in an Area smaller than one they have reached.

The first build has only the House, so its exit ends the Run as a win with nothing to unlock yet.

## Size, mass and Lint

### Fit windows

Every Door has a **fit window**: a minimum size to push it open and a maximum size to fit through. Rooms on a Floor stay the same physical size; the Doors' windows step up along the Floor's planned growth curve, row by row of the map. Within a Floor the Bunny's size is always bounded by the windows around it, which is what keeps Hazards and Rooms in proportion without scaling Rooms to the Bunny.

- A Door's maximum is about 1.6 × its minimum. Each map row's minimum is reachable from the Debris in the Rooms before it.
- Moving to a new Area resizes the Bunny into that Area's unit, as the inherited size leap does.
- The Boss Room's Doors have no maximum.

### Surplus becomes Lint

Mass above a Door's maximum is **surplus**. Passing through the Door compacts the surplus into **Lint**, the Run's currency. Lint has no size and no health value.

The Lint Trader sells Perks, Trinkets, heals and Pickups for Lint, or for the Bunny's own mass at 1 : 1 (which shrinks it, and can drop it below the next Door's minimum). Eating everything in a Room therefore pays out as Perks, not as size. This is what keeps Perks worth choosing over mass.

Lint left at the end of a Run adds to the Fluff earned.

### Mass is health

There are no hearts. A hit sheds a share of the Bunny's volume that grows with the Hazard's size (see Health and damage under Hazards). The shed mass scatters as **Tufts** that the Bunny can re-absorb at any size for 4 s, during the 1 s of invulnerability after the hit and after it. Each Room has a **Core** at 0.6 × the minimum of the Door the Bunny came in by (or its radius on arrival, after the surplus is compacted, if that is smaller, so entering a Room never kills); the start Room's is 0.6 × the starting radius. A hit that would take the Bunny below it ends the Run. The Core is set on entering the Room and stays fixed until the next one, so it rises row by row with the Floor's growth curve; the Boss Room's is about 0.6 × 22 cm. The Lint Trader's Room and the Boss Room are stocked so a Bunny down at its Core can grow back (to the next Door's minimum; to the size at which its Dash hurts the boss). The HUD shows one bar with the radius, the Core line and the next Door's window; the Core line moves up with a short "Core rises" flash on entering a Room.

### Size has costs

A bigger Bunny:

- accelerates and turns more slowly,
- has a bigger hitbox,
- loses more absolute mass per hit,
- fits under less furniture and through fewer Doors.

Suction pulls a bigger Bunny **less** (pull strength falls with mass), so growth helps against vacuums. These costs matter because growth never lets the Bunny absorb the Hazards on its Floor.

Growth never traps the Bunny, though. A Bunny that grows inside a pocket of furniture (or is thrown into one) until the gap it came in by is too narrow for it gets **squeezed**: it keeps colliding with furniture and walls at the last size that could still reach the Room's main floor, moves at 60 % speed and looks squashed, until it is back out on open floor at full size. Mass, absorbing, Hazard contact, Doors and fit windows use its real size all the while. Debris can close a pocket too, such as a waste bin across the corner between two counters that the Bunny can neither absorb nor push. While such Debris cuts the Bunny off from the Room's main floor, the Bunny can shove any Debris it presses into, whatever its size, until it is out. Furniture still stops the shoved Debris.

## Hazards

### Never absorbed by size

A Hazard on a Floor is always too big for the Bunny to absorb at any size the Floor's windows allow. Hazards are **Broken**, not outgrown: when a Hazard's health runs out it drops **scrap**.

### Health and damage

- **Health is mass.** A Hazard's health is its mass times its **toughness**: 1 for ordinary Hazards, 2 for Elites, 3.5 for bosses. Its mass is the volume of the body the player sees, not of a ball as wide as it: a flat Roomba (34 cm across, 10 cm tall) has about 0.44 of a 17 cm ball's mass, the mass of a ball about 13 cm in radius. Round and tall Hazards count as a ball of their size.
- **Damage is the Bunny's mass.** A Dash into a weak point deals damage equal to the Bunny's mass, times any Perk, Trinket or Keepsake modifiers. Without a modifier that says otherwise, only a Dash deals damage; rolling into a Hazard does nothing to it.
- **The rule of thumb is "same size, one Dash"** for an ordinary Hazard, two for an Elite, four for the House boss (toughness 3.5); a flat Hazard breaks sooner than its width suggests. A Hazard with twice the Bunny's mass takes twice the Dashes. Mass goes with the cube of size, so a Hazard that looks a little bigger takes noticeably more: at 80 % of its size the Bunny needs 2 Dashes, at 60 % about 5.
- **Too small to hurt.** A Dash that would need more hits than the cut-off to break a Hazard deals no damage: the Bunny bounces off. The cut-off is 27 hits for an ordinary Hazard and 54 for an Elite, so the Bunny starts hurting either at a third of its (mass) size, and 6 for the boss, which it starts hurting at about 84 % of its size. A Bunny nearly as tall as the first Room's Roomba (from about 4.3 cm, inside the 3–4.8 cm window of the Doors out of that Room) can already chip at it, though it takes 20 or more Dashes. Past 6, the hit pips show one pip and the count.
- **Damage sticks.** Hazards do not heal, so damaging one and coming back later works.
- **Damage runs the other way too.** A hit from a Hazard sheds 24 % of the Bunny's volume at equal size, scaled by the Hazard's size over the Bunny's: twice the Bunny's size, twice the loss. The share stays between 8 % and 80 %. A Hazard's toughness does not change the damage it deals; it only changes its health.
- **Scrap is the reward.** A Broken Hazard drops a fixed amount of scrap for its type: 30 % of its mass, in 8 pieces (12 for an Elite, 16 for a boss). Scrap, like Tufts, can be absorbed at any size, so a Bunny that wins against a much bigger Hazard always collects the reward. It counts toward the window as usual, so scrap past a Door's maximum becomes Lint.

Bigger Hazard, bigger risk, bigger reward: a Hazard twice the Bunny's size hits twice as hard and pays eight times the scrap of one at the Bunny's size.

Early Rooms are about avoiding the bigger Hazards and later Rooms about hunting them: the Roomba the Bunny could only chip at in the first Room is the one it breaks two rows later.

### Reading it at a glance

The player never has to work out a mass ratio; the HUD does it.

- **Hit pips** over each Hazard near the Bunny: how many Dashes break it from the Bunny's current mass, counting damage already done. They tick down as the Bunny grows and as the Hazard takes damage. This is the one number to learn. The boss health card shows the same pips.
- **A "too small" mark** replaces the pips while a Dash would do nothing.
- **A hit preview** on the mass bar marks where a hit from the nearest Hazard would leave the Bunny. Next to the Core line it shows at a glance which Hazards can end the Run in one hit.
- **The weak-point arc** on the floor ring round the Hazard, in a colour used for nothing else, with the dangerous side in the Hazard colour. The arc brightens when the Bunny's Dash is lined up on it.
- **The first Room teaches it**: the narrator's line and the first Hazards show "same size, one Dash" before the player has to rely on it.

### Weak points

A weak point follows what the device does, so a player who has used one can guess it: the working end hurts, the rest can be hit. Outside its weak point a Hazard hurts the Bunny on contact, Dash or not. While a Hazard is stunned, its whole body is a weak point.

| Hazard (smart-home version) | Dangerous | Weak point |
|---|---|---|
| Roomba (robot vacuum) | front: bumper and side brushes | rear and sides |
| Lint Roller (robotic lint roller) | the rolling surface, front and back | the two ends of the roller |
| Broom (robot sweeping arm) | the bristle sweep in front | the sides |
| Spray Bottle (automatic disinfectant sprayer) | only its spray | everywhere (360°) |
| Mop (robot mop) | front and the wet pad; its trail slows | rear and sides |
| Upright Vacuum (self-driving stick vacuum) | the intake and its suction cone | rear and sides |
| Robo-Vac 9000 (HOMEBASE's body) | front, intake and charges | the rear dust bin; everywhere while stunned |

Stun sources: a charging Hazard that crashes into furniture or a wall (inherited from bosses), Abilities, Perks and Trinkets.

### Abilities

Abilities deal damage in the same unit as a Dash, so they follow the same rule:

- **Amass** (Tumble) swallows any non-boss Hazard down to its last pip, collecting its scrap at once, and stuns the others it pulls in.
- **Discharge** (Zap) deals 2 Dashes' worth of damage to its target and stuns it. A boss is only stunned (set by the boss parity check: with the damage, Zap broke the House boss about twice as fast as it outgrew it).
- **Smother** (a Lint Perk) makes touching a clogged Hazard count as a Dash.

### Smart-home Hazards

Every House Hazard is a device a near-future house could run. No weapons: anything that would need a military or research setting waits for Areas where it fits (a data centre's security, for example). The inherited House Hazards keep their behaviours under the reskins in the table above.

### Bosses

A boss follows the same health rule at toughness 3.5: four Dashes into its weak point at equal size, more while the Bunny is smaller, nothing until the Bunny is about 84 % of its size. This replaces the inherited fixed 3 hits. The House boss's size (its mass and absorb size) is 33 cm, smaller than its body, so it can be outgrown from about 47 cm; its health (33³ × 3.5) is about 10 % less than toughness 3 gave it at 36 cm (36³ × 3), but it takes four Dashes at equal size instead of three. It drives round the furniture rather than under it, so it never parks where a Bunny at its fight sizes cannot follow, and when it has pushed into furniture or a wall for a moment it backs off and turns away. It has two win paths:

- **Break it**: run its health out.
- **Outgrow it**: absorb it at its absorb size, possible because the Boss Room has no maximum.

The paths overlap, because every bit of growth also makes each Dash hit harder, so most fights will mix them. The pure versions should be about equally hard: `pnpm sim:parity` (`pnpm sim --parity`) fights each Character's boss once break-only and once grow-only per seed, from the same start, on seeds s1–s60 (`BOSS_PARITY`). The **typical fight time** (the geometric mean of the paired per-seed ratios t_break / t_grow over the 60 seeds, a lost fight counted as the 300 s limit) must lie between 0.8 and 1.25 at Casual. At Casual the two **win rates** must be within 10 points of each other, and each path must win at least 80 % of its fights; at Hardcore within 25 points, each at least 70 % (doubled hits made Lint's grow path there about 20 points harder than breaking). A pure policy may use an Ability on the boss that deals it no damage (Lint's Decoy, Zap's Discharge), not one that does (Tumble's Amass crash). Toughness, the boss's absorb size and the Boss Room's Debris are the global levers; a Character that alone fails is tuned only through its own Ability's effect on bosses. With the Boss Room opened up, toughness 3.5, absorb size 33 cm and 1200 scattered Debris pass for all three Characters.

The House boss is HOMEBASE fighting through the Robo-Vac 9000; breaking or absorbing it unplugs the hub.

## Rooms (the House)

| Room | Goal (opens the Doors) | Typical reward |
|---|---|---|
| Feeding | Absorb a set share of volume while Hazards roam | Mass, Perk |
| Ambush | Survive or break 3 timed waves of Hazards | Trinket, Lint |
| Elite | Break one Hazard at toughness 2 with a modifier (narrow weak point, fast, splitting) | Trinket of higher rarity |
| Lint Trader | None | Shop |
| Odd Room | A narrator event with a choice ("A cat is asleep here.") | Varies; sometimes a cost |
| Stash | None | Pick 1 of 3 Trinkets |
| Boss | Break or outgrow the boss | Keepsake, Floor cleared |

Every Room has Debris enough to reach the next row's minimum.

## Builds

### Perks

Perks come from Room rewards and the Lint Trader, not from every Tier-up; Tier-ups still widen the camera and open size gates. The Perk pool moves from flat stat bumps toward rule changes that combine with Trinket tags (for example, "a Hazard's weak point is 30° wider while it is charging").

### Trinkets (this Run only)

Special Debris that stays visibly stuck in the fur and changes a rule. Each has one or two **tags**: Sharp, Magnetic, Charged, Sticky, Bouncy, Heavy, Hot. Three Trinkets sharing a tag give a set bonus. Starting examples:

- Thumbtack (Sharp): weak points are 30° wider. Three Sharp: touching a Hazard outside its weak point stuns it for 0.5 s instead of hurting the Bunny.
- Cactus Spine (Sharp): a Dash into a Hazard's dangerous side stuns it for 0.6 s instead of hurting the Bunny (the inherited Spiky Dash Perk, now a Trinket).
- Fridge Magnet (Magnetic): wider magnet radius. Three Magnetic: absorbed Debris pulls nearby Debris with it.
- AA Battery (Charged): breaking a Hazard resets the Dash.
- Chewing Gum (Sticky): a Hazard that hits the Bunny is slowed 50 % for 3 s.
- Rubber Band (Bouncy): bouncing off a wall gives a short speed boost.

### Fusing (end of Run)

At the end of every Run, win or loss, the Trinkets the Bunny carried are fused into Keepsakes, the reward the player takes home.

- Every Run earns 1 Keepsake, win or loss, and beating the boss earns 1 more. Each earned Keepsake is fused from a pair of Trinkets the player picks.
- Too few Trinkets for a pair: a lone Trinket becomes a single-tag Keepsake one rarity lower (Common at least). An earned Keepsake with no Trinket left for it is not awarded; Keepsakes already fused are kept, and a Run with no Trinkets at all pays Fluff only.
- Trinkets left over after every earned Keepsake is fused are lost, so the player chooses which ones to keep.
- Two Trinkets with the same tag make a stronger single-tag Keepsake; different tags make a **hybrid** with both tags and an effect of its own (Thumbtack + Fridge Magnet = Pin Cushion: Magnetic pull drags Hazards onto the spikes).
- Rarity comes from the Trinkets' rarity and how far the Run got.

### Keepsakes (brought into a Run)

Keepsakes are what a player brings into a Run to suit their playstyle and the challenges ahead. The Loadout holds 2. There are two kinds:

- **Shared Keepsakes** from Fusing, usable by any Character.
- **Ability Keepsakes** from bosses (the inherited ones), each modifying one Character's Ability.

### Merging Keepsakes (Under the Couch)

- **Felting** (inherited): 3 of the same Keepsake and rarity make 1 of the next rarity.
- **Stitching**: two different Keepsakes make a hybrid. A shared Keepsake stitched to an Ability Keepsake makes a new version of that Ability (an AA Battery Keepsake stitched to Decoy gives a Decoy that discharges when it is hit).
- A **recipe book** shows known results; untried ones show as "?".

**Recipes are data, not structure.** The starting set is one result per tag pair (21 pairs plus 7 same-tag results) with a generic tag-based fallback for any inputs without a written recipe. Specific recipes, hybrids of hybrids and three-input merges can be added later without changing the model: a recipe takes any list of inputs and names a result.

## Characters and Abilities

Lint, Tumble and Zap keep their stats and Abilities, with the changes under Hazards. Hearts are gone, so the Health stat becomes **hit resistance**: Lint takes the base hit share, Tumble 25 % less, Zap 25 % more. Upgrades and Perks that raised the health cap raise a cap on damage reduction instead. **The Dash never costs mass.** Lint's Decoy is built from the Bunny's own lint (3 % of volume); the Bunny can absorb it back, or its remains once it pops, to recover that mass.

## Meta progression

Fluff comes from Lint left over, Floors cleared and Difficulty. Under the Couch it pays for Felting and Stitching and for **unlocks** that widen what a Run can offer (Trinkets into the pool, Room types, Odd Room events) rather than raw stat Upgrades (see Inherited Perks, Upgrades and rules). Accounts, cloud save, saved Runs and leaderboards carry over from the engine; Gone Rogue starts its own boards.

## Inherited Perks, Upgrades and rules

The engine's Perks, Shop Upgrades, Pickups and Difficulty were built for hearts and flat stat gains. This is what each becomes.

### Shared Perks

| Perk | Becomes |
|---|---|
| Thick Fur | Hits shed 15 % less per stack (3 stacks). |
| Regrowth (unique) | After a hit, the Bunny regrows all the mass it shed over 5 s (the **regrowth time**, which other Perks and Keepsakes can shorten). Tufts re-absorbed in that time count toward the regrowth instead of adding to it. A new hit cancels the rest of the previous regrowth and starts its own. |
| Second Wind (unique) | Once per Run, a hit that would take the Bunny below the Core leaves it at the Core instead. |
| Static Field | Small permanent magnet, which also pulls Tufts and scrap. |
| Sticky Fibers | +0.05 absorb ratio for Debris only; it never makes a Hazard absorbable. |
| Glutton | +15 % growth from Debris and scrap. Growth past a Door's maximum still becomes Lint, so late in a Room it works as more Lint. |
| Aerodynamic, Quick Dash, Slippery, Hoarder, Lucky Find | Kept as they are, as common picks. |
| Spiky Dash | Removed; it becomes the Cactus Spine Trinket. |

### Character Perks

All 15 stay except where listed.

| Perk | Becomes |
|---|---|
| Well-Rounded (Lint) | Raises Lint's caps on speed, magnet, knockback resistance and damage reduction (it raised the health cap). |
| Smother (Lint) | Touching a clogged Hazard counts as a Dash (see Abilities under Hazards). |
| Shedding (Tumble) | Each hit drops 2 / 3 / 4 extra clumps worth 0.5 % of Tumble's volume each, not taken from Tumble (it triggered on a lost heart). |
| Thunderstruck, Recharge Snack (Zap) | Act on Hazards **broken** by Discharge, which no longer destroys them outright. |

### Shop Upgrades

| Upgrade | Becomes |
|---|---|
| Wide Choice | Kept: Perk rewards offer 4 choices instead of 3. |
| Reroll | Kept: one reroll of a Perk or Trinket choice per Run. |
| Fast Feet | Moves into the Keepsake pool as a Bouncy Keepsake (speed). |
| Magnetism | Moves into the Keepsake pool as a Magnetic Keepsake (magnet radius). |
| Extra Heart | Removed: there are no hearts. Thick Fur and Character hit resistance cover it. |
| Head Start | Removed: every Run starts at its Area's starting size. |
| Pickup Luck | Removed: Lucky Find covers it. |

Fluff that bought these now buys unlocks (see Meta progression).

### Pickups

All six stay. Crumb Cake (heal 1) restores 10 % of the Bunny's volume, up to the next Door's maximum. Bubble Wrap still blocks one hit.

### Keepsakes

Lint's Reclaim gave back Decoy fibre as volume. The Decoy now costs mass that the Bunny recovers anyway, so Reclaim returns 1 → 4 % of volume **more** than the Decoy cost, from Common to Mythic.

### Difficulty

Hardcore's "one heart fewer" becomes "hits shed 25 % more", and "no heal between Areas" is dropped: each Area is its own Run.

## Areas beyond the House (planned)

A **Room** is a bounded space the AI can seal; a **Door** is a passage it controls, with a fit window.

| Area | Rooms | Doors | How the AI seals it | Map screen |
|---|---|---|---|---|
| House | rooms, closets, garage | door gaps, vents, pet door | smart locks, closing vents | blueprint |
| Neighborhood | yards, driveways, park, garages | fence gaps, garden gates, storm drains | smart gates, armed sprinklers | street map |
| City | blocks, plazas, parking garages, subway platforms | crosswalks, tunnels, sewers | traffic lights, pop-up bollards, drone cordons | transit map |
| Region | towns, substations, data centres | highways, rail lines, rivers | closed highway gantries, raised drawbridges | road atlas |
| Orbit / Solar System | satellites, stations, moons | transfer orbits (timed launch windows) | missed windows, debris shields | orbit chart |
| Galaxy / Universe | star systems, galaxies | jump gates the AI built | gates powered down | star chart |

The inherited Continent has no place in this arc yet. Inherited bosses past the House need reskins to fit the AI's nodes.

## First build: the House

- Floor map screen and a seeded graph of 7–9 Rooms with fit-window Doors.
- Room generator for the House, built from the existing room templates.
- Room types: Feeding, Ambush, Lint Trader, Stash, Boss. Elite and Odd Room follow.
- Mass as health with Tufts and a Core; surplus compaction into Lint; the Lint Trader.
- Hazard health and Dash damage from mass, hit pips, the "too small" mark and weak-point arcs; the inherited House Hazards reskinned as smart-home devices with their weak points.
- HOMEBASE boss with both win paths.
- 8 Trinkets over 4 tags (Sharp, Magnetic, Charged, Sticky), set bonuses, and a reworked House Perk pool.
- Fusing at the end of the Run, shared Keepsakes in the Loadout, Stitching and the recipe book.
- A route-choosing policy for the sim bot, and a sim gate that the boss's two win paths stay about equally hard (`pnpm sim:parity`, see Bosses).

**How we'll know it works:**

- Play tests: players buy Perks and Trinkets with their Lint rather than hoarding it.
- Deaths still happen late in the Floor, not only early.
- Two Runs with the same Character end with visibly different builds.

## Open questions

1. The starting numbers, all tuned in the House: hit share (24 % at equal size, 8–80 %), Character hit resistance (±25 %), Thick Fur (15 % a stack), regrowth time (5 s), scrap (30 % of a Hazard's mass), Core (0.6 ×), Tuft window (4 s), window width (1.6 ×), the "too small" cut-off (27 / 54 / 6 hits), a flat Hazard's bulk (the Roomba's 0.44) and toughness (1 / 2 / 3.5).
2. The currency's name. "Lint" is also a Character, part of the Lint Trail Perk's name and a kind of Debris; settle the name before the currency lands in code.

## Glossary (new terms)

- **Floor**: one Area in a Run, played as a branching map of Rooms.
- **Room**: a bounded space the AI seals until its goal is met.
- **Door**: a passage between Rooms, with a fit window.
- **Fit window**: the minimum size to push a Door open and the maximum size to fit through it.
- **Surplus**: mass above a Door's maximum, compacted into Lint on the way through.
- **Lint**: the Run's currency, from surplus mass.
- **Lint Trader**: the Room type that sells for Lint or mass.
- **Tuft**: shed mass from a hit, re-absorbable at any size for a few seconds.
- **Core**: the size below which a hit ends the Run. Each Room has one, set on entry at 0.6 × the minimum of the Door the Bunny came in by (or its radius on arrival, if smaller) and fixed until the next Room.
- **Broken**: a Hazard whose health has run out; it drops scrap.
- **Scrap**: what a Broken Hazard drops: a fixed mass for its type, absorbable at any size.
- **Weak point**: the part of a Hazard's body where a Dash deals damage; the whole body while it is stunned.
- **Toughness**: a Hazard's health as a multiple of its mass, and so the Dashes it takes at equal size (1 ordinary, 2 Elite, 3 boss).
- **Hit pips**: the HUD's count of Dashes that break a Hazard from the Bunny's current mass.
- **Trinket**: a rule-changing pickup stuck in the fur for one Run, with tags.
- **Tag**: a Trinket or Keepsake trait (Sharp, Magnetic, Charged, Sticky, Bouncy, Heavy, Hot) that drives set bonuses and recipes.
- **Fusing**: turning a Run's Trinkets into Keepsakes at its end.
- **Stitching**: merging two different Keepsakes into a hybrid.
- **Recipe book**: the record of known Fusing and Stitching results.
- **HOMEBASE**: the smart-home AI; the House boss.
