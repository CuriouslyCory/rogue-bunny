/**
 * The House Trinkets (data in src/data/trinkets.ts): the eight starting ones and the four unlocks add
 * (src/data/unlocks.ts). `apply` holds only what is set once: Thumbtack and Safety Pin widen weak
 * points (`bunny.weakPointWiden`, read by the HazardManager, the readout and the weak-point ring),
 * Paper Clip sets `bunny.scrapMagnet` (read by the magnet System), and Fridge Magnet, Static Sock and
 * Duct Tape add a stat modifier (source `trinket:<id>`, below the Character's cap like a Perk). Every
 * other Trinket and every set bonus is a rule in ./system.ts.
 */
import { TRINKET_EFFECTS as FX, TRINKETS, type TrinketData } from '../data/trinkets';
import type { Run } from '../game/run';
import { trinketRegistry, type TrinketDef } from './index';

const def = (data: TrinketData, apply: (run: Run) => void = () => {}): TrinketDef => ({ ...data, apply });

export const TRINKET_DEFS: TrinketDef[] = [
  def(TRINKETS.thumbtack, (run) => {
    run.bunny.weakPointWiden += (FX.thumbtackWidenDeg * Math.PI) / 180;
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
  def(TRINKETS.safety_pin, (run) => {
    run.bunny.weakPointWiden += (FX.safetyPinWidenDeg * Math.PI) / 180;
  }),
  def(TRINKETS.paper_clip, (run) => {
    run.bunny.scrapMagnet = Math.max(run.bunny.scrapMagnet, FX.paperClipReach);
  }),
  def(TRINKETS.static_sock, (run) => {
    run.bunny.stats.add({ stat: 'dashCooldown', op: 'mul', value: FX.staticSockCooldown, source: 'trinket:static_sock' });
  }),
  def(TRINKETS.duct_tape, (run) => {
    run.bunny.stats.add({ stat: 'knockbackResistance', op: 'add', value: FX.ductTapeKnockback, source: 'trinket:duct_tape' });
  }),
];

export function registerTrinkets(): void {
  for (const d of TRINKET_DEFS) trinketRegistry.register(d);
}
