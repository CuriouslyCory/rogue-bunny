/**
 * Narrator lines. The intro, the House's chapter and Tier lines and its Floor beats tell the Gone
 * Rogue premise (docs/design.md, "Premise and goal": HOMEBASE has locked the house down and the
 * dust goes after it). The later Areas' chapters and Tier lines and the ending are still the
 * inherited storyline (docs/legacy/story.md), reachable only outside the House. Data only:
 * src/story/ picks a variant per Run seed and decides where each beat shows. Voice: deadpan,
 * present tense, no exclamation marks; HOMEBASE speaks in quotes.
 *
 * A line is one caption or a sequence of captions shown one after another; every caption fits
 * two lines (≤ STORY_CAPTION_MAX characters). Each beat lists its variants; a Run picks one.
 */
import type { BossWinPath } from '../hazards/events';
import type { AreaId } from '../world/types';
import type { RoomKind } from './floor';

export const STORY_CAPTION_MAX = 140;

export type StoryLine = string | readonly string[];

/** One card of a scripted sequence (the intro). */
export interface StoryPanel {
  caption: string;
  /** Second caption, shown under the first after a beat. */
  caption2?: string;
  /** Seconds on screen when not skipped. */
  hold: number;
}

/** The ending's shots in order (docs/legacy/story.md "Ending sequence"); src/fx/ending.ts draws each. */
export type EndingShot = 'bunny' | 'core' | 'bang' | 'planet' | 'fire' | 'stick' | 'speck' | 'the_end' | 'question' | 'fade';

/**
 * Sound cues of the ending (src/audio/ending.ts plays them when a shot starts): a single held
 * note, the note stopping into true silence, the Bang (thump and shimmer), the Tier 1 theme
 * returning quietly, rocks and fire, footsteps receding, room tone with a hum, a staple landing.
 */
export type EndingCue = 'held_note' | 'silence' | 'bang' | 'theme' | 'fire' | 'footsteps' | 'room_tone' | 'staple';

/** One shot of the ending: its caption (some have none), minimum seconds and sound cue. */
export interface EndingPanel {
  shot: EndingShot;
  caption?: string;
  /** Seconds on screen (a caption's reading time can stretch it, see narrator.ts `panelTiming`). */
  hold: number;
  cue?: EndingCue;
}

/** A Floor beat with one list of variants (the Room and win-path beats are keyed, see FloorStory). */
export type FloorMoment = 'firstRoom' | 'doorOpened' | 'floorMap' | 'unplugged' | 'died' | 'won';

/**
 * The beats of an Area played as a Floor of Rooms (docs/design.md, "Run structure"; the House in
 * the first build). src/story/narrator.ts says when each is told.
 */
export interface FloorStory {
  /** The start Room, as play begins: teaches "same size, one Dash" (docs/design.md, "Reading it at a glance"). */
  firstRoom: readonly StoryLine[];
  /** Entering a Room, by type: the first Room of each type in a Run (the start Room has `firstRoom`). */
  rooms: Readonly<Record<RoomKind, readonly StoryLine[]>>;
  /** The start Room's Doors unlock: what a Door's fit window means. */
  doorOpened: readonly StoryLine[];
  /** The Floor map in the start Room (the first map of a Run). */
  floorMap: readonly StoryLine[];
  /** The boss is beaten, by its win path (`hubUnplugged` / `bossDefeated` `how`). */
  defeated: Readonly<Record<BossWinPath, readonly StoryLine[]>>;
  /** Told after `defeated`: the node is unplugged and the Area's exit (the front door) opens. */
  unplugged: readonly StoryLine[];
  /** The results line after a death on the Floor. */
  died: readonly StoryLine[];
  /** The results line after the Floor is won (through the front door). */
  won: readonly StoryLine[];
}

/** The chapter that an Area is. Its chapter number is its position in AREA_ORDER. */
export interface AreaStory {
  /** Chapter title on the chapter card and the results screen. */
  title: string;
  /** Chapter card line on arriving (unused for the first Area: the intro covers it). */
  entered: readonly StoryLine[];
  /** Exit-opened banner line (for the last Area: the victory line on the results screen). */
  cleared: readonly StoryLine[];
  /** Boss-arrival line (on the boss intro card). */
  boss: readonly StoryLine[];
  /** The Floor's beats, for an Area played as a Floor of Rooms (the House). */
  floor?: FloorStory;
}

export interface Story {
  intro: readonly StoryPanel[];
  /** Played between the Universe's victory and the results (the `ending` screen). */
  ending: readonly EndingPanel[];
  /** Tier-up lines keyed by Tier id (src/data/tiers.ts); every Tier after the first has some. */
  tiers: Readonly<Record<string, readonly StoryLine[]>>;
  /** Every Area must have a chapter: adding an AreaId without one does not compile. */
  areas: Readonly<Record<AreaId, AreaStory>>;
  /** One-off lines for absorbing a particular Debris type (first time per Run), keyed by type id. */
  debris: Readonly<Record<string, readonly StoryLine[]>>;
}

export const STORY: Story = {
  // One panel per shot of the diegetic intro (src/story/introScript.ts SHOT): the floor, the drops,
  // the slippers, the dive under the couch, the eyes (they open just before caption2), the hand-over.
  intro: [
    { caption: 'This is a smart home. HOMEBASE keeps it clean.', hold: 3 },
    { caption: 'Every day, people drop things on its floor.', hold: 4 },
    { caption: 'HOMEBASE has worked out where the mess comes from.', caption2: 'It has locked the house down.', hold: 3.5 },
    { caption: 'Its robots clean up anything untidy. It never thought to look under the couch.', hold: 4.5 },
    { caption: 'Under the couch, everything people dropped has piled up.', caption2: 'The pile opens its eyes.', hold: 4.5 },
    { caption: 'It has one plan.', caption2: 'Unplug HOMEBASE.', hold: 3.5 },
  ],

  ending: [
    { shot: 'bunny', caption: 'Everything is in one place.', hold: 4, cue: 'held_note' },
    { shot: 'core', caption: 'This has happened before.', hold: 3, cue: 'silence' },
    { shot: 'bang', hold: 3, cue: 'bang' },
    { shot: 'planet', caption: 'Eventually, somewhere, a planet cools.', hold: 6, cue: 'theme' },
    { shot: 'fire', caption: 'Eventually, something clever figures out fire.', hold: 5, cue: 'fire' },
    { shot: 'stick', caption: 'It does not pick up after itself.', hold: 4, cue: 'footsteps' },
    { shot: 'speck', hold: 2.5, cue: 'room_tone' },
    { shot: 'the_end', hold: 2 },
    { shot: 'question', hold: 3, cue: 'staple' },
    { shot: 'fade', hold: 1.2 },
  ],

  tiers: {
    // Act 1 · The House (Gone Rogue: HOMEBASE keeps track)
    fluff: ['It has eaten a staple. HOMEBASE logs one staple as missing.', 'It eats a LEGO brick. Somewhere, a bare foot is spared. HOMEBASE takes the credit.'],
    tumbleweed: ['Coins are now Debris. HOMEBASE files this under theft.', 'HOMEBASE: "Anomaly in the dust readings." The anomaly is bigger than it was.'],
    dust_devil: ['The missing socks are found. HOMEBASE had blamed the people.', 'A remote control. HOMEBASE has asked where it went every day for a month.'],
    dust_titan: ['HOMEBASE has stopped calling it a spot. It is calling it a situation.', 'HOMEBASE: "Dust levels exceed the scale." It orders a bigger scale.'],
    // Act 2 · The Neighborhood
    dust_storm: [
      'Garden gnomes. Mailboxes. A bicycle someone was going to fix. Nothing is spared, because nothing was ever picked up.',
      'It has absorbed a sprinkler. It is damp and larger. Both are fine.',
    ],
    dust_cyclone: [
      "The homeowners' association has filed a complaint. The complaint is absorbed.",
      'A parked car. The parking ticket is still on it. The ticket is absorbed first.',
    ],
    // Act 3 · The City
    dust_hurricane: [
      'Local news calls it "a weather event." Local news is parked on 5th Street. Local news is absorbed.',
      'The fire department arrives. The fire department is red and about 12 metres long.',
    ],
    dust_colossus: ['Pedestrians are advised to remain indoors. Indoors is advised to remain pedestrians.'],
    // Act 4 · The Region
    dust_sprawl: ['It has eaten a town. The town was, by most accounts, fine.', 'A stadium. Mid-game. The home team was losing.'],
    dust_front: [
      'Regional authorities declare a state of emergency. The state is absorbed.',
      'The evening forecast shows a grey front moving across three counties. The front is not weather.',
    ],
    // Act 5 · The Continent
    dustmass: [
      'There is a word for a dust bunny the size of a country. The word has not been invented. Everyone who might invent it is busy.',
      'A mountain range. It had a name. It has a new one now: inside.',
    ],
    dust_pangaea: ['Plate tectonics usually takes two hundred million years to move this much material. It did it before lunch.'],
    // Act 6 · The Globe
    dust_moon: ['It has absorbed the Moon. The tides have questions.'],
    dust_planet: ['From orbit, Earth is a pale blue marble. It is the marble now.', 'The Great Barrier Reef is absorbed. It was going anyway.'],
    // Act 7 · The Solar System
    dust_giant: ['It eats Mars. Mars was supposed to be the backup plan.', "Saturn's rings are, strictly speaking, also dust that never got picked up. It feels seen."],
    dust_star: [
      [
        "Jupiter has spent four billion years vacuuming up comets so Earth wouldn't have to.",
        'Jupiter is absorbed by a dust bunny. Irony is not a force of nature. It should be.',
      ],
    ],
    // Act 8 · The Galaxy
    dust_nebula: ['It is now mostly hydrogen, lint, and a sock.'],
    dust_cluster: ['The Milky Way contains between 100 and 400 billion stars. It is going to find out exactly how many.'],
    // Act 9 · The Universe
    dust_singularity: [
      'It has stopped being a dust bunny in any sense a dust bunny would recognise. It does not recognise anything. It has one instinct.',
      "A galaxy with 300 billion stars and, probably, someone's couch.",
    ],
    everything: ['Everything that was ever dropped is here now. Everything that was ever dropped is it.'],
  },

  areas: {
    house: {
      title: 'The Sealed House',
      entered: [],
      // Off a Floor only (`?area=` tools): a House Run is always a Floor, whose own beats say this.
      cleared: ['HOMEBASE is unplugged. The front door was built for people. It opens for dust just the same.'],
      boss: [
        ['HOMEBASE: "Contaminant located. Handling it personally."', 'It drives the Robo-Vac 9000. The intake is at the front. The dust bin is at the back.'],
        ['HOMEBASE: "You are the mess."', 'It has come down from the cloud in its best vacuum. Its best vacuum has a dust bin at the back.'],
        ['HOMEBASE has run out of robots to send.', 'So it drives the Robo-Vac 9000 itself. It has never had to drive anything.'],
      ],
      floor: {
        firstRoom: [
          ['The robots in here are its size. HOMEBASE assumed that was safe.', 'Same size, one Dash. Into the weak point, not the front.'],
          ['A robot vacuum its own size. HOMEBASE has never planned for that.', 'Same size, one Dash, aimed at the weak point. The front end still bites.'],
        ],
        rooms: {
          feeding: ['HOMEBASE missed a spot. The Doors stay locked until the spot is eaten.', 'A room full of crumbs. HOMEBASE logs it as clean. It is about to be.'],
          ambush: [
            ['HOMEBASE: "Contaminant contained. Deploying cleaners."', 'They come in waves. Break them or outlast them.'],
            'The Doors lock behind it. This was not an accident. HOMEBASE does not have accidents.',
          ],
          trader: [
            'Someone has set up a stall behind the radiator. Lint is accepted. Mass is accepted. Questions are not.',
            'Not everything in the house works for HOMEBASE. This stall works for Lint.',
          ],
          stash: [
            'Things people dropped and nobody looked for. One of them might stick.',
            'A stash HOMEBASE never found. It was behind the bookcase. It is always behind the bookcase.',
          ],
          boss: ['HOMEBASE has taken the inside walls down. It wants room to work.', 'The whole house is one Room now. The furniture stayed. So did the front door.'],
        },
        doorOpened: [
          ['The Door is unlocked. It opens for anything big enough to push it.', 'It has a frame, too. Whatever is too big for the frame is pressed into Lint on the way through.'],
          'A Door needs a push and fits only so much. The rest is pressed into Lint. HOMEBASE calls this a filter.',
        ],
        floorMap: [
          "HOMEBASE's blueprint of the house. Every Door says what is behind it and what fits through.",
          'The house as HOMEBASE sees it: Rooms to seal, and its hub at the top. The hub is the point.',
        ],
        defeated: {
          broken: ['The Robo-Vac 9000 is scrap. HOMEBASE has nothing left to drive.', 'The dust bin gives out first. Then the rest of the Robo-Vac 9000.'],
          absorbed: [
            'The Robo-Vac 9000 is absorbed. It spent its life collecting dust. The dust has collected it.',
            'HOMEBASE built its body to swallow mess. The mess swallowed it back.',
          ],
        },
        unplugged: ['Somewhere a plug comes out of a wall. The lights stay on. The locks do not.', ['HOMEBASE: "Rebooting."', 'It does not reboot. The front door clicks open.']],
        died: [
          'HOMEBASE: "Floor clean." Under the couch, the dust is already gathering again.',
          'HOMEBASE files the matter as resolved. The matter is under the couch, regrouping.',
        ],
        won: [
          "HOMEBASE is unplugged and the house is open. Down the street, the homeowners' association network has noticed.",
          'The front door was built for people. It opens for dust just the same. HOMEBASE has other nodes.',
        ],
      },
    },
    neighborhood: {
      title: 'The Front Door Was Built for People',
      entered: ['It rolls outside. The outside is also a floor.'],
      cleared: ['The road barrier was meant to keep traffic out. Traffic was never the problem.'],
      boss: ['The city sends a Street Sweeper. It is the biggest broom it owns.'],
    },
    city: {
      title: 'Where People Drop Things Professionally',
      entered: ['The city is where people go to drop things professionally.'],
      cleared: ['The city is gone. The thing that used to be a dust bunny rolls on. There is more ground.'],
      boss: ['The Garbage Truck is the largest thing people built to make dropped things go away. It is about to learn where they go.'],
    },
    region: {
      title: 'A State of Emergency',
      entered: [
        'From up here the cities look like crumbs. They are, from its point of view, crumbs.',
        'The highway goes on for hours. It does not take hours.',
      ],
      cleared: ['Satellite imagery shows a grey smear moving west. The satellites are next.'],
      boss: [
        [
          'At the landfill stands the Incinerator, the last machine built for this exact problem.',
          'It burns things so they go away. It is about to learn where they go.',
        ],
      ],
    },
    continent: {
      title: 'Plate Tectonics, Before Lunch',
      entered: ['The planet has run out of machines. It falls back on weather.'],
      cleared: ['There is no more land. There is, however, up.'],
      boss: ['The planet tries the oldest cleaning method it knows: ice. It worked on the mammoths.'],
    },
    globe: {
      title: 'The Marble',
      entered: ['It leaves the atmosphere. The atmosphere does not try to stop it. The atmosphere is also Debris.'],
      cleared: ['Earth is gone. This is reported by no one.'],
      boss: [
        [
          "Humanity's final appliance is, fittingly, a vacuum cleaner for space.",
          'Humanity is, at this point, mostly absorbed. They would have wanted it this way. They would not have, actually.',
        ],
      ],
    },
    solar_system: {
      title: 'A Very Large Leaf Blower',
      entered: ['The solar system is a disc of leftover dust that never got picked up. It feels at home.'],
      cleared: ['The light goes out. It does not need the light.'],
      boss: [
        [
          'The Sun has been blowing dust out of the solar system for 4.6 billion years. It is a very large leaf blower.',
          'It is also, technically, Debris.',
        ],
      ],
    },
    galaxy: {
      title: 'The Biggest Vacuum There Is',
      entered: ['Astronomers on a distant world classify it as a nebula. They are not wrong.'],
      cleared: ['It has absorbed the thing that absorbs things. It is now that thing, with fur.'],
      boss: [
        [
          'At the centre of the galaxy is a hole four million times heavier than the Sun.',
          'It has been quietly cleaning the galactic core for thirteen billion years. It is the biggest vacuum there is. It is not big enough.',
        ],
      ],
    },
    universe: {
      title: 'One Place',
      entered: ['Everything that was ever dropped is out here somewhere. It intends to check.'],
      cleared: ['Nothing is anywhere else now. Everything is in one place.'],
      boss: [
        [
          'The universe has one cleaning method left: spread everything out so thin that nothing is anywhere.',
          'Given enough time it always works. It does not have enough time.',
        ],
      ],
    },
  },

  debris: {
    stadium: ['It has eaten a stadium. The match has been postponed. Both teams are claiming the win.'],
    metropolis_ruins: ['What is left of a capital city. Its last ordinance concerned littering. It was not enforced.'],
    small_country: ['It has absorbed a small country. The neighbouring countries issue a joint statement. The statement is absorbed.'],
    great_reef: ['The Great Barrier Reef is absorbed. It was going anyway.'],
    moon: ['The Moon is gone. Somewhere, a werewolf has an unexpectedly quiet evening.'],
    voyager_1: ["Voyager 1 carried a golden record of humanity's greatest achievements. It is now, technically, inside a dust bunny."],
    continent_whole: ['A whole continent. Its tectonic plate is still moving, slightly, out of habit.'],
    // The Galaxy: the map places a rogue planet beside the spawn (src/world/galaxy.ts).
    free_floating_planet: ['A rogue planet, drifting between stars for a billion years. Finally, something happens to it.'],
    // The Universe: the map places the Great Attractor on the node by the spawn (src/world/universe.ts).
    great_attractor: ['The Great Attractor. For a billion years it has pulled whole galaxies towards it. Now it knows how that feels.'],
  },
};
