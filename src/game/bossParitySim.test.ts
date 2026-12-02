/**
 * The boss parity gate as a quick CI smoke check (about 5 s): the balance bot (scripts/sim.ts)
 * fights the House boss from the Boss Room's arrival size as Zap, once break-only and once
 * grow-only per seed, on three seeds at Casual. It checks the mechanism only: one result line with
 * the time ratio and both policies' wins, every fight ended (won, died or timed out), no fight won
 * by the other path (the harness throws on one), and a three-seed sample marked partial so it never
 * fails the sim. Three seeds say nothing about the balance; the gate is `pnpm sim:parity`
 * (BOSS_PARITY in src/data/floor.ts, s1–s60, Casual and Hardcore).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('boss parity (balance bot)', () => {
  it('fights each seed by both pure paths and reports a partial sample without failing', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const sim = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/sim.ts', '--parity', '--difficulty=casual', '--chars=zap', 's1', 's2', 's3'], { cwd: root, encoding: 'utf8' });
    expect(sim.error).toBeUndefined();
    // A win by the other path throws (a harness error), which would exit non-zero with no result line.
    expect(sim.stderr).not.toContain('harness error');
    const out = sim.stdout;
    expect(out).toContain('Boss parity, casual: break-only vs grow-only');
    expect(out).toContain('Partial sample');
    const lines = out.split('\n').filter((l) => /^ {2}zap +(pass|fail) \(partial sample\): /.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/time ratio \d+\.\d{3}( \(out of band\))? · wins break (\d)\/3, grow (\d)\/3/);
    for (const policy of ['break', 'grow']) {
      const m = new RegExp(`^ +${policy} +mean (\\d+:\\d\\d), median (\\d+:\\d\\d), p90 win [^,]+, died (\\d+), timed out (\\d+)`, 'm').exec(out);
      expect(m, policy).not.toBeNull();
    }
    expect(sim.status).toBe(0);
  }, 60_000);

  it('refuses flags that would change the fight, instead of running nothing and passing', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    for (const flag of ['--boss', '--no-boss', '--no-hazards', '--god', '--area=city', '--radius=40']) {
      const sim = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/sim.ts', '--parity', flag, 's1'], { cwd: root, encoding: 'utf8' });
      expect(sim.status, flag).not.toBe(0);
      expect(sim.stderr, flag).toContain(`cannot be combined with ${flag.split('=')[0]}`);
      expect(sim.stdout, flag).not.toContain('Boss parity');
    }
  }, 60_000);
});
