/**
 * The boss parity check as a quick CI smoke check (about 5 s): the balance bot (scripts/sim.ts)
 * fights the House boss from the Boss Room's arrival size as Zap, once break-only and once
 * grow-only per seed, on three seeds. It checks the check itself: one line per Character with both
 * policies' average fight time and win rate, each policy winning by its own path only, and an exit
 * code that matches the verdict. Three seeds are far too few to judge the balance (fewer than about
 * 20 swing by more than the band), so the verdict is not asserted here; the full check is
 * `pnpm sim --parity` (BOSS_PARITY in src/data/floor.ts).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('boss parity (balance bot)', () => {
  it('prints break-only and grow-only fight times and win rates, and exits non-zero only on a FAIL', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const sim = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/sim.ts', '--parity', '--chars=zap', 's1', 's2', 's3'], { cwd: root, encoding: 'utf8' });
    expect(sim.error).toBeUndefined();
    const out = sim.stdout;
    expect(out).toContain('Boss parity, casual: break-only vs grow-only');
    const lines = out.split('\n').filter((l) => /^ {2}zap +(PASS|FAIL): /.test(l));
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    const policy = (name: string) => new RegExp(`${name} (\\d+:\\d\\d| +- +) avg, (\\d+)/3 wins \\(died (\\d+), timed out (\\d+)([^)]*)\\)`).exec(line);
    const brk = policy('break');
    const grow = policy('grow');
    expect(brk, line).not.toBeNull();
    expect(grow, line).not.toBeNull();
    // Each path is kept pure: no win by the other path.
    expect(line).not.toContain('by the other path');
    for (const m of [brk!, grow!]) expect(Number(m[2]) + Number(m[3]) + Number(m[4])).toBe(3);
    expect(line).toMatch(/time \d+%, win rate \d+%/);
    expect(sim.status).toBe(line.includes('FAIL') ? 1 : 0);
  }, 60_000);
});
