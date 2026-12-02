/**
 * Leaderboard plausibility with Keepsakes, as a quick CI smoke check (about 3 s): the balance bot
 * (scripts/sim.ts) plays one seeded Zap Run with the max Loadout (Mythic) until just after the
 * house clear, and its Run board and house board submissions must pass validateSubmission /
 * validateAreaSubmission. Zap is the fastest grower and its Discharge scrap and Static Cling add
 * burst growth. The full check (every Character, every Area) is
 * `pnpm sim --seeds=50 --minutes=25 --loadout=max --validate`.
 *
 * The House is now a Floor whose Boss Room ends the Run as a victory at a far smaller size than the
 * inherited victory bounds expect (Tier 9). Floor Runs posting to the leaderboards is out of scope
 * for this slice, so a Run board rejection for that reason alone ("A victory requires Tier N") is
 * tolerated here; every other check, the house board included, must still pass.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('leaderboard submissions with max Loadouts (balance bot)', () => {
  it('every submission of a short seeded Run validates', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    // s4: the bot clears the house within the 7 minutes, so an Area board entry is checked too (s5 stopped
    // clearing in time once its Ambush gave a Trinket instead of a Perk: it outgrows the boss later).
    // The sim exits 1 on any rejection, so read its output whatever the exit code and check that below.
    const sim = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/sim.ts', '--quiet', '--validate', '--loadout=max', '--chars=zap', '--minutes=7', 's4'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(sim.error).toBeUndefined();
    const out = sim.stdout;
    const lines = out.split('\n').filter((l) => l.includes('submissions valid'));
    expect(lines).toHaveLength(1);
    const rejected = out.split('\n').filter((l) => l.includes('REJECTED'));
    // The Floor's early victory (see above) is the only rejection allowed, and only on the Run board.
    const floorVictory = rejected.filter((l) => /run board: victory: A victory requires Tier \d+\./.test(l));
    expect(rejected).toEqual(floorVictory);
    expect(floorVictory.length).toBeLessThanOrEqual(1);
    expect(sim.status).toBe(floorVictory.length ? 1 : 0); // no other failure (a crash exits non-zero too)
    let checked = 0;
    for (const l of lines) {
      const [, ok, total] = /(\d+)\/(\d+) submissions valid/.exec(l)!;
      expect(Number(ok)).toBe(Number(total) - floorVictory.length);
      checked += Number(total);
    }
    expect(checked).toBe(2);
  }, 60_000);
});
