/**
 * The eight House Trinkets (data in src/data/trinkets.ts). `apply` holds only what is set once:
 * Thumbtack widens weak points (`bunny.weakPointWiden`, read by the HazardManager, the readout and
 * the weak-point ring), Fridge Magnet adds a magnet modifier (source `trinket:fridge_magnet`, below
 * the Character's cap like a Perk). Every other Trinket and every set bonus is a rule in ./system.ts.
 */
import { TRINKET_EFFECTS as FX, TRINKETS, type TrinketData } from '../data/trinkets';
import type { Run } from '../game/run';
import { trinketRegistry, type TrinketDef } from './index';

const def = (data: TrinketData, apply: (run: Run) => void = () => {}): TrinketDef => ({ ...data, apply });

export const TRINKET_DEFS: TrinketDef[] = [
  def(TRINKETS.thumbtack, (run) => {
    run.bunny.weakPointWiden = (FX.thumbtackWidenDeg * Math.PI) / 180;
  }),
  def(TRINKETS.cactus_spine),
  def(TRINKETS.fridge_magnet, (run) => {
    run.bunny.stats.add({ stat: 'magnetRadius', op: 'add', value: FX.fridgeMagnetRadius, source: 'trinket:fridge_magnet' });
  }),
  def(TRINKETS.aa_battery),
  def(TRINKETS.chewing_gum),
  def(TRINKETS.balloon),
  def(TRINKETS.burr),
  def(TRINKETS.copper_coil),
];

export function registerTrinkets(): void {
  for (const d of TRINKET_DEFS) trinketRegistry.register(d);
}
