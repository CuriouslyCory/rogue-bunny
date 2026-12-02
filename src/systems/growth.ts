/**
 * Watches the Bunny radius and emits tierUp per Tier crossed (the camera widens, size gates open).
 * On a Floor Perks come from Room rewards (`Run.rewardRoom`), not Tier-ups; off a Floor (the
 * inherited Areas, reached through `?area=` and the cheats) each Tier crossed still queues a Perk
 * draft.
 */
import { getTier, tierForRadius } from '../data/tiers';
import { SYSTEM_ORDER, type System } from '../game/system';

export const growthSystem: System = {
  id: 'growth',
  order: SYSTEM_ORDER.growth,
  update(_dt, run) {
    const target = tierForRadius(run.bunny.realRadius).index;
    while (run.tier < target) {
      const previousTier = run.tier;
      run.tier++;
      run.tierTimes[run.tier] ??= run.time;
      // Before tierUp, so every listener (the draft screen, the balance bot) sees the draft.
      if (!run.floor) run.perkDraft.queue();
      run.events.emit('tierUp', { tier: run.tier, previousTier, tierName: getTier(run.tier).name });
    }
  },
};
