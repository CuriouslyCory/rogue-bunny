/** Rendering for one Run: house, Debris instances, Bunny, ambient FX, and the Run's entityRoot. */
import { Color, Group, type Scene } from 'three';
import { Disposables } from '../core/events';
import { lerp } from '../core/math';
import { getCharacter } from '../data/characters';
import { getDebrisType } from '../data/debris';
import { BunnyView } from '../entities/bunnyView';
import { TrinketView } from '../trinkets/view';
import { DebrisRenderer } from '../entities/debrisRenderer';
import { DustMotes, PuffParticles } from '../fx/particles';
import { getQuality } from '../fx/quality';
import { Sunbeams } from '../fx/sunbeams';
import { framingForAspect, type CameraRig } from '../systems/camera';
import { HouseView } from '../world/houseView';
import type { Run } from './run';

const DUST = new Color('#cfc6ba');
const _c = new Color();

export class RunView {
  readonly root = new Group();
  house: HouseView;
  readonly debris: DebrisRenderer;
  readonly bunny: BunnyView;
  /** The Run's Trinkets stuck in the fur. */
  readonly trinkets: TrinketView;
  readonly puffs: PuffParticles;
  readonly motes: DustMotes;
  /** Afternoon sun shafts through the windows (house only). */
  sunbeams: Sunbeams | null;
  /**
   * What furniture must not hide (the occlusion fade), when not the Bunny: the intro's opening
   * shots look at the floor in front of the couch, so the couch must stay solid (src/story/intro.ts).
   */
  focus: { x: number; y: number; z: number; radius: number } | null = null;
  private readonly disposables = new Disposables();

  constructor(
    readonly run: Run,
    scene: Scene,
  ) {
    const low = getQuality() === 'low';
    this.house = new HouseView(run.house);
    this.debris = new DebrisRenderer(run.debris);
    this.bunny = new BunnyView(run.bunny, run.events, getCharacter(run.config.characterId).look);
    this.trinkets = new TrinketView(run, this.bunny.trinketMount);
    this.puffs = new PuffParticles(low ? 300 : 600);
    this.motes = new DustMotes(low ? 90 : 240);
    this.sunbeams = run.area === 'house' ? new Sunbeams(run.house, low ? 15 : 40) : null;
    this.root.add(this.house.root, this.debris.root, this.bunny.root, run.entityRoot, this.puffs.points, this.motes.points);
    if (this.sunbeams) this.root.add(this.sunbeams.root);
    scene.add(this.root);
    this.disposables.add(run.events.on('areaEntered', () => this.rebuildWorld()));
    this.disposables.add(run.events.on('roomEntered', () => this.rebuildWorld()));

    const fur = new Color(this.bunny.look.color);
    this.disposables.add(
      run.events.on('debrisAbsorbed', (e) => {
        const type = e.kind === 'debris' ? getDebrisType(e.typeId) : undefined;
        _c.copy(DUST).lerp(fur, 0.3);
        if (type) _c.lerp(new Color(type.colors[0]), 0.25);
        const s = Math.max(e.size, e.radius * 0.12);
        this.puffs.emit(e.position.x, Math.max(e.size * 0.5, 0.05), e.position.z, e.kind === 'hazard' ? 18 : 7, s * 1.1, s * 2.5, _c, 0.6);
      }),
    );
    this.disposables.add(
      run.events.on('dashStarted', () => {
        const b = run.bunny;
        const back = b.radius * 0.8;
        const hx = Math.sin(b.heading);
        const hz = Math.cos(b.heading);
        _c.copy(DUST).lerp(fur, 0.4);
        this.puffs.emit(b.x - hx * back, b.radius * 0.2, b.z - hz * back, 10, b.radius * 0.5, b.radius * 2.2, _c, 0.55, b.radius);
      }),
    );
    this.disposables.add(
      run.events.on('bunnyDamaged', () => {
        const b = run.bunny;
        this.puffs.emit(b.x, b.radius, b.z, 14, b.radius * 0.45, b.radius * 3, fur, 0.5, b.radius);
      }),
    );
  }

  /** The Run swapped areas (or Floor Rooms): rebuild the static world for the new layout. */
  private rebuildWorld(): void {
    this.house.dispose();
    this.sunbeams?.dispose();
    this.sunbeams = null;
    this.house = new HouseView(this.run.house);
    this.root.add(this.house.root);
  }

  render(alpha: number, frameDt: number, rig: CameraRig, viewportHeight = 720): void {
    const b = this.run.bunny;
    this.debris.sync();
    this.trinkets.sync();
    this.bunny.update(alpha, frameDt);
    const x = lerp(b.prevX, b.x, alpha);
    const z = lerp(b.prevZ, b.z, alpha);
    const r = lerp(b.prevRadius, b.radius, alpha);
    rig.update(frameDt, x, z, r, this.run.tier);
    const cam = rig.camera;
    const vi = (this.run.viewInfo ??= { distance: rig.distance, aspect: cam.aspect, fovDeg: cam.fov });
    vi.distance = rig.distance;
    vi.aspect = cam.aspect;
    vi.fovDeg = cam.fov;
    vi.pitchDeg = framingForAspect(cam.aspect).pitchDeg;
    const f = this.focus;
    if (f) this.house.update(frameDt, rig.camera.position, f.x, f.y, f.z, f.radius);
    else this.house.update(frameDt, rig.camera.position, x, r, z, r);
    const fov = rig.camera.fov;
    this.puffs.update(frameDt, viewportHeight, fov);
    this.motes.update(frameDt, rig.viewTarget, rig.viewDistance, viewportHeight, fov);
    this.sunbeams?.update(frameDt, viewportHeight, fov);
  }

  dispose(): void {
    this.disposables.dispose();
    this.trinkets.dispose();
    this.bunny.dispose();
    this.debris.dispose();
    this.house.dispose();
    this.puffs.dispose();
    this.motes.dispose();
    this.sunbeams?.dispose();
    this.run.entityRoot.removeFromParent();
    this.root.removeFromParent();
  }
}
