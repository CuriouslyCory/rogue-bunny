/**
 * The Run's Trinkets stuck in the fur (browser only; RunView owns it). Each Trinket is a small
 * procedural mesh in BunnyView's `trinketMount` (the rolling frame, scaled to the Bunny's radius),
 * poking out of the surface at its own spot, so they roll with the ball and stay as it grows.
 * Built when the Run takes one (`run.trinkets` grows); nothing to do per frame.
 */
import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, TorusGeometry, Vector3, type BufferGeometry } from 'three';
import type { Run } from '../game/run';

/** Size of a Trinket's mesh, in Bunny radii. */
const SIZE = 0.4;
/** How far from the centre it sits: about where the fur begins, so most of it pokes out of the fur. */
const DEPTH = 1.02;

interface Part {
  readonly geo: () => BufferGeometry;
  readonly color: string;
  /** Offset along the outward axis (y), in SIZE units. */
  readonly y?: number;
  readonly emissive?: string;
}

/** Simple distinct shapes and colours per Trinket (models can replace them later). Local +y points out of the fur. */
const LOOKS: Readonly<Record<string, readonly Part[]>> = {
  thumbtack: [
    { geo: () => new CylinderGeometry(0.45, 0.45, 0.14, 16), color: '#e0402a', y: 0.35 },
    { geo: () => new ConeGeometry(0.08, 0.6, 8), color: '#c9ccd2', y: 0 },
  ],
  cactus_spine: [{ geo: () => new ConeGeometry(0.07, 1.1, 6), color: '#d8cf9a', y: 0.2 }],
  fridge_magnet: [{ geo: () => new BoxGeometry(0.8, 0.2, 0.55), color: '#2f7de0', y: 0.25 }],
  aa_battery: [
    { geo: () => new CylinderGeometry(0.2, 0.2, 0.8, 14), color: '#2a2a2e', y: 0.25 },
    { geo: () => new CylinderGeometry(0.2, 0.2, 0.25, 14), color: '#c98a2a', y: 0.6 },
  ],
  chewing_gum: [{ geo: () => new SphereGeometry(0.4, 14, 10), color: '#f58cc0', y: 0.1 }],
  balloon: [
    { geo: () => new SphereGeometry(0.42, 16, 12), color: '#e8304a', y: 0.65, emissive: '#3a0008' },
    { geo: () => new CylinderGeometry(0.02, 0.02, 0.5, 4), color: '#f0f0f0', y: 0.15 },
  ],
  burr: [{ geo: () => new IcosahedronGeometry(0.4, 0), color: '#7a5a2e', y: 0.15 }],
  copper_coil: [{ geo: () => new TorusGeometry(0.32, 0.1, 8, 18), color: '#d07a3a', y: 0.3, emissive: '#2a1000' }],
};

const UP = new Vector3(0, 1, 0);

export class TrinketView {
  readonly root = new Group();
  private shown = 0;

  constructor(
    private readonly run: Run,
    mount: Group,
  ) {
    this.root.name = 'trinkets';
    mount.add(this.root);
  }

  /** Adds the meshes of Trinkets taken since the last call. */
  sync(): void {
    const ids = this.run.trinkets;
    while (this.shown < ids.length) this.add(ids[this.shown]!, this.shown++);
  }

  private add(id: string, index: number): void {
    const holder = new Group();
    holder.name = `trinket:${id}`;
    for (const p of LOOKS[id] ?? [{ geo: () => new SphereGeometry(0.4, 10, 8), color: '#cccccc' }]) {
      const mesh = new Mesh(p.geo(), new MeshStandardMaterial({ color: p.color, roughness: 0.55, metalness: 0.15, emissive: p.emissive ?? '#000000' }));
      mesh.position.y = p.y ?? 0;
      holder.add(mesh);
    }
    // Spread round the ball (golden-angle spiral, from the top), each turned out of the surface.
    const y = 1 - ((index * 0.37 + 0.18) % 1) * 1.6;
    const a = index * 2.399963;
    const s = Math.sqrt(Math.max(0, 1 - y * y));
    const dir = new Vector3(Math.cos(a) * s, y, Math.sin(a) * s).normalize();
    holder.quaternion.copy(new Quaternion().setFromUnitVectors(UP, dir));
    holder.rotateY(a);
    holder.position.copy(dir).multiplyScalar(DEPTH);
    holder.scale.setScalar(SIZE);
    this.root.add(holder);
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        (o.material as MeshStandardMaterial).dispose();
      }
    });
    this.root.removeFromParent();
  }
}
