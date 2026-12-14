import type { VehicleBodyStyle } from "@orbit/contracts";
import type * as Three from "three";

/**
 * Generic low-poly vehicles, one per body style, built from simple shapes at run time: no model
 * files to download or license. Cars are a side profile extruded to their width, with glass,
 * wheels, lights, and plates added; two-wheelers are assembled from parts. Units are metres,
 * with x along the length (front is +x), y up, and z across.
 */

type ThreeModule = typeof Three;
type Point = readonly [number, number];

type CarSpec = {
  kind: "car";
  // The side profile, around the outline.
  profile: readonly Point[];
  width: number;
  // Where the windows start.
  belt: number;
  wheelBase: number;
  wheelRadius: number;
  // Window pillars between front and rear (0, 1, or 2).
  pillars: number;
};

type BikeSpec = { kind: "motorbike" | "scooter" };

const SPECS: Readonly<Record<VehicleBodyStyle, CarSpec | BikeSpec>> = {
  hatchback: {
    kind: "car",
    profile: [
      [-1.9, 0.25],
      [1.9, 0.25],
      [1.96, 0.55],
      [1.86, 0.8],
      [0.75, 0.95],
      [0.05, 1.45],
      [-1.45, 1.47],
      [-1.86, 1.02],
      [-1.95, 0.55],
    ],
    width: 1.62,
    belt: 0.98,
    wheelBase: 2.45,
    wheelRadius: 0.31,
    pillars: 1,
  },
  sedan: {
    kind: "car",
    profile: [
      [-2.25, 0.25],
      [2.25, 0.25],
      [2.31, 0.55],
      [2.2, 0.78],
      [1.0, 0.93],
      [0.25, 1.42],
      [-0.95, 1.43],
      [-1.7, 1.0],
      [-2.27, 0.95],
      [-2.32, 0.55],
    ],
    width: 1.7,
    belt: 0.98,
    wheelBase: 2.65,
    wheelRadius: 0.32,
    pillars: 1,
  },
  suv: {
    kind: "car",
    profile: [
      [-2.2, 0.38],
      [2.2, 0.38],
      [2.27, 0.72],
      [2.17, 1.02],
      [1.1, 1.13],
      [0.45, 1.72],
      [-2.0, 1.74],
      [-2.2, 1.25],
      [-2.27, 0.72],
    ],
    width: 1.8,
    belt: 1.17,
    wheelBase: 2.7,
    wheelRadius: 0.38,
    pillars: 2,
  },
  muv: {
    kind: "car",
    profile: [
      [-2.25, 0.33],
      [2.25, 0.33],
      [2.31, 0.66],
      [2.2, 0.95],
      [1.35, 1.06],
      [0.7, 1.7],
      [-2.12, 1.72],
      [-2.26, 1.15],
      [-2.31, 0.66],
    ],
    width: 1.76,
    belt: 1.1,
    wheelBase: 2.75,
    wheelRadius: 0.34,
    pillars: 2,
  },
  pickup: {
    kind: "car",
    profile: [
      [-2.55, 0.4],
      [2.45, 0.4],
      [2.52, 0.76],
      [2.42, 1.04],
      [1.35, 1.14],
      [0.8, 1.78],
      [-0.4, 1.8],
      [-0.48, 1.08],
      [-2.5, 1.08],
      [-2.56, 0.76],
    ],
    width: 1.82,
    belt: 1.18,
    wheelBase: 3.1,
    wheelRadius: 0.38,
    pillars: 0,
  },
  van: {
    kind: "car",
    profile: [
      [-2.3, 0.3],
      [2.3, 0.3],
      [2.36, 0.7],
      [2.26, 1.0],
      [1.8, 1.14],
      [1.2, 1.92],
      [-2.26, 1.95],
      [-2.32, 0.7],
    ],
    width: 1.78,
    belt: 1.15,
    wheelBase: 2.9,
    wheelRadius: 0.33,
    pillars: 2,
  },
  motorbike: { kind: "motorbike" },
  scooter: { kind: "scooter" },
};

export type VehicleModelOptions = {
  bodyStyle: VehicleBodyStyle;
  colour: string;
  // The plate as it should read, or empty for none.
  plate: string;
};

/** The vehicle, standing on y = 0 and centred on x and z, with a soft shadow under it. */
export function buildVehicleModel(THREE: ThreeModule, options: VehicleModelOptions): Three.Group {
  const kit = materials(THREE, options.colour);
  const spec = SPECS[options.bodyStyle];
  const group = spec.kind === "car" ? car(THREE, spec, kit) : twoWheeler(THREE, spec.kind, kit);
  if (options.plate) addPlates(THREE, group, spec, options.plate);
  group.add(shadow(THREE, spec.kind === "car" ? spec : null));
  return group;
}

/** Frees every geometry, material, and texture the model holds. */
export function disposeModel(THREE: ThreeModule, root: Three.Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const mesh = node as Three.Mesh;
    mesh.geometry.dispose();
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of list) {
      if ("map" in material && material.map instanceof THREE.Texture) material.map.dispose();
      material.dispose();
    }
  });
}

// Materials

type Kit = {
  paint: Three.Material;
  glass: Three.Material;
  tyre: Three.Material;
  rim: Three.Material;
  trim: Three.Material;
  chrome: Three.Material;
  headlight: Three.Material;
  taillight: Three.Material;
};

function materials(THREE: ThreeModule, colour: string): Kit {
  return {
    paint: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(colour),
      metalness: 0.45,
      roughness: 0.32,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x1a2330,
      metalness: 0.3,
      roughness: 0.08,
      clearcoat: 1,
    }),
    tyre: new THREE.MeshStandardMaterial({ color: 0x181818, roughness: 0.92 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 0.85, roughness: 0.3 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.7 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: 0.2 }),
    headlight: new THREE.MeshStandardMaterial({
      color: 0xf4f6f8,
      emissive: 0xfff6dd,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    }),
    taillight: new THREE.MeshStandardMaterial({
      color: 0xb3121b,
      emissive: 0xd0141f,
      emissiveIntensity: 0.5,
      roughness: 0.3,
    }),
  };
}

// Cars

function car(THREE: ThreeModule, spec: CarSpec, kit: Kit): Three.Group {
  const group = new THREE.Group();
  const { profile, width, belt } = spec;
  const bevel = 0.07;

  const body = extrude(THREE, profile, width - bevel * 2, bevel);
  group.add(new THREE.Mesh(body, kit.paint));

  // Side windows: the cabin above the belt line, inset, standing just proud of the sides.
  const cabin = clipAbove(profile, belt);
  if (cabin.length >= 3) {
    const side = inset(cabin, 0.08, 0.07);
    group.add(new THREE.Mesh(extrude(THREE, side, width + 0.02, 0), kit.glass));
    // Windscreen and rear window: the cabin's sloping edges.
    for (const pane of slopedEdges(cabin)) {
      group.add(new THREE.Mesh(pane(THREE, width - 0.22), kit.glass));
    }
    const xs = side.map(([x]) => x);
    const ys = side.map(([, y]) => y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.max(...ys);
    for (let index = 1; index <= spec.pillars; index += 1) {
      const x = left + ((right - left) * index) / (spec.pillars + 1);
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, top - belt, width + 0.04),
        kit.paint,
      );
      pillar.position.set(x, (top + belt) / 2, 0);
      group.add(pillar);
    }
  }

  // Wheels.
  const half = spec.wheelBase / 2;
  for (const x of [half, -half]) {
    for (const side of [1, -1]) {
      const wheel = wheelMesh(THREE, kit, spec.wheelRadius, 0.22, side);
      wheel.position.set(x, spec.wheelRadius, side * (width / 2 - 0.08));
      group.add(wheel);
    }
  }

  // Lights, front and back, near each end's highest bumper point.
  const front = Math.max(...profile.map(([x]) => x));
  const back = Math.min(...profile.map(([x]) => x));
  const lightY = heightAt(profile, front - 0.12) - 0.14;
  const tailY = heightAt(profile, back + 0.12) - 0.16;
  for (const side of [1, -1]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.32), kit.headlight);
    head.position.set(front - 0.02, lightY, side * (width / 2 - 0.26));
    group.add(head);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.28), kit.taillight);
    tail.position.set(back + 0.02, tailY, side * (width / 2 - 0.22));
    group.add(tail);
  }
  // Bumpers.
  for (const [x, y] of [
    [front - 0.02, 0.34],
    [back + 0.02, 0.34],
  ] as const) {
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, width - 0.1), kit.trim);
    bumper.position.set(x, y + 0.04, 0);
    group.add(bumper);
  }
  return group;
}

function extrude(
  THREE: ThreeModule,
  outline: readonly Point[],
  depth: number,
  bevel: number,
): Three.ExtrudeGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 3,
    curveSegments: 4,
  });
  geometry.translate(0, 0, -depth / 2);
  geometry.computeVertexNormals();
  return geometry;
}

/** The part of a closed outline at or above `y`. */
export function clipAbove(outline: readonly Point[], y: number): Point[] {
  const result: Point[] = [];
  for (let index = 0; index < outline.length; index += 1) {
    const current = outline[index]!;
    const next = outline[(index + 1) % outline.length]!;
    const inside = current[1] >= y;
    const nextInside = next[1] >= y;
    if (inside) result.push(current);
    if (inside !== nextInside) {
      const t = (y - current[1]) / (next[1] - current[1]);
      result.push([current[0] + (next[0] - current[0]) * t, y]);
    }
  }
  return result;
}

/** An outline shrunk towards its middle by about `dx` and `dy` on each side. */
function inset(outline: readonly Point[], dx: number, dy: number): Point[] {
  const xs = outline.map(([x]) => x);
  const ys = outline.map(([, y]) => y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const sx = Math.max(0, 1 - (2 * dx) / (Math.max(...xs) - Math.min(...xs)));
  const sy = Math.max(0, 1 - (2 * dy) / (Math.max(...ys) - Math.min(...ys)));
  return outline.map(([x, y]) => [cx + (x - cx) * sx, cy + (y - cy) * sy]);
}

/** A flat pane over each sloping edge of the cabin (windscreen, rear window), `width` across. */
function slopedEdges(cabin: readonly Point[]) {
  const xs = cabin.map(([x]) => x);
  const ys = cabin.map(([, y]) => y);
  const middle: Point = [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
  const panes: ((THREE: ThreeModule, width: number) => Three.BufferGeometry)[] = [];
  for (let index = 0; index < cabin.length; index += 1) {
    const a = cabin[index]!;
    const b = cabin[(index + 1) % cabin.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    // Only real slopes: not the roof, the belt line, or a near-vertical tailgate edge.
    if (length < 0.2 || Math.abs(dy) < 0.15 || Math.abs(dx) < 0.12) continue;
    let nx = dy / length;
    let ny = -dx / length;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    if (nx * (mx - middle[0]) + ny * (my - middle[1]) < 0) {
      nx = -nx;
      ny = -ny;
    }
    // Leave a pillar's width of paint at each end, and sit just outside the body.
    const trim = 0.07 / length;
    const lift = 0.012;
    const start: Point = [a[0] + dx * trim + nx * lift, a[1] + dy * trim + ny * lift];
    const end: Point = [b[0] - dx * trim + nx * lift, b[1] - dy * trim + ny * lift];
    panes.push((THREE, width) => {
      const geometry = new THREE.BufferGeometry();
      const half = width / 2;
      // prettier-ignore
      const positions = new Float32Array([
        start[0], start[1], -half,
        end[0], end[1], -half,
        end[0], end[1], half,
        start[0], start[1], half,
      ]);
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setIndex([0, 1, 2, 0, 2, 3]);
      geometry.computeVertexNormals();
      return geometry;
    });
  }
  return panes;
}

/** The outline's top at `x`. */
function heightAt(outline: readonly Point[], x: number): number {
  let best = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index]!;
    const b = outline[(index + 1) % outline.length]!;
    if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
    const y = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    best = Math.max(best, y);
  }
  return best;
}

function wheelMesh(
  THREE: ThreeModule,
  kit: Kit,
  radius: number,
  thickness: number,
  side: number,
): Three.Group {
  const wheel = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, thickness, 28), kit.tyre);
  tyre.rotation.x = Math.PI / 2;
  wheel.add(tyre);
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, thickness + 0.01, 20),
    kit.rim,
  );
  rim.rotation.x = Math.PI / 2;
  wheel.add(rim);
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, thickness + 0.03, 12),
    kit.trim,
  );
  hub.rotation.x = Math.PI / 2;
  hub.position.z = side * 0.005;
  wheel.add(hub);
  return wheel;
}

// Two-wheelers

function twoWheeler(THREE: ThreeModule, kind: "motorbike" | "scooter", kit: Kit): Three.Group {
  const group = new THREE.Group();
  const scooter = kind === "scooter";
  const radius = scooter ? 0.23 : 0.31;
  const axle = scooter ? 0.62 : 0.72;
  for (const x of [axle, -axle]) {
    const wheel = wheelMesh(THREE, kit, radius, scooter ? 0.11 : 0.12, 1);
    wheel.position.set(x, radius, 0);
    group.add(wheel);
  }

  const add = (geometry: Three.BufferGeometry, material: Three.Material, at: Point, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(at[0], at[1], z);
    group.add(mesh);
    return mesh;
  };
  const rod = (from: Point, to: Point, thickness: number, material: Three.Material, z = 0) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const mesh = add(
      new THREE.CylinderGeometry(thickness, thickness, length, 10),
      material,
      [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
      z,
    );
    mesh.rotation.z = Math.atan2(to[1] - from[1], to[0] - from[0]) - Math.PI / 2;
    return mesh;
  };

  if (scooter) {
    // Rear body, floorboard, and the apron in front of the rider's knees.
    group.add(
      new THREE.Mesh(
        extrude(
          THREE,
          [
            [-0.88, 0.42],
            [-0.12, 0.36],
            [-0.06, 0.72],
            [-0.72, 0.8],
            [-0.95, 0.64],
          ],
          0.3,
          0.05,
        ),
        kit.paint,
      ),
    );
    add(new THREE.BoxGeometry(0.56, 0.07, 0.34), kit.trim, [0.15, 0.36]);
    group.add(
      new THREE.Mesh(
        extrude(
          THREE,
          [
            [0.36, 0.34],
            [0.52, 0.34],
            [0.66, 1.0],
            [0.52, 1.04],
          ],
          0.3,
          0.05,
        ),
        kit.paint,
      ),
    );
    add(new THREE.BoxGeometry(0.62, 0.09, 0.3), kit.trim, [-0.42, 0.86]);
    rod([axle, radius], [0.62, 1.02], 0.025, kit.chrome);
    const bar = add(new THREE.CylinderGeometry(0.02, 0.02, 0.62, 10), kit.trim, [0.6, 1.12]);
    bar.rotation.x = Math.PI / 2;
    add(new THREE.BoxGeometry(0.07, 0.09, 0.16), kit.headlight, [0.69, 0.95]);
    add(new THREE.BoxGeometry(0.05, 0.06, 0.18), kit.taillight, [-0.95, 0.68]);
    return group;
  }

  // Motorbike: tank, seat, tail, engine, frame, fork, handlebar.
  group.add(
    new THREE.Mesh(
      extrude(
        THREE,
        [
          [-0.18, 0.78],
          [0.3, 0.98],
          [0.5, 0.94],
          [0.42, 0.72],
          [-0.12, 0.68],
        ],
        0.26,
        0.05,
      ),
      kit.paint,
    ),
  );
  group.add(
    new THREE.Mesh(
      extrude(
        THREE,
        [
          [-0.3, 0.74],
          [-0.86, 0.88],
          [-0.92, 0.82],
          [-0.36, 0.66],
        ],
        0.18,
        0.04,
      ),
      kit.paint,
    ),
  );
  add(new THREE.BoxGeometry(0.52, 0.08, 0.26), kit.trim, [-0.42, 0.82]);
  add(new THREE.BoxGeometry(0.46, 0.34, 0.28), kit.trim, [0.05, 0.44]);
  rod([-0.2, 0.7], [0.44, 0.88], 0.03, kit.trim);
  rod([0.05, 0.38], [-axle, radius], 0.03, kit.trim, 0.08);
  rod([axle, radius], [0.52, 1.02], 0.028, kit.chrome, 0.07);
  rod([axle, radius], [0.52, 1.02], 0.028, kit.chrome, -0.07);
  const bar = add(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 10), kit.trim, [0.5, 1.06]);
  bar.rotation.x = Math.PI / 2;
  const lamp = add(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 18), kit.headlight, [0.62, 0.94]);
  lamp.rotation.z = Math.PI / 2;
  const exhaust = add(
    new THREE.CylinderGeometry(0.04, 0.05, 0.62, 12),
    kit.chrome,
    [-0.42, 0.36],
    0.17,
  );
  exhaust.rotation.z = Math.PI / 2 - 0.12;
  add(new THREE.BoxGeometry(0.05, 0.06, 0.14), kit.taillight, [-0.93, 0.82]);
  return group;
}

// Plates and shadow

function addPlates(
  THREE: ThreeModule,
  group: Three.Group,
  spec: CarSpec | BikeSpec,
  plate: string,
): void {
  const texture = plateTexture(THREE, plate);
  if (!texture) return;
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5 });
  if (spec.kind !== "car") {
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.14), material);
    rear.position.set(spec.kind === "scooter" ? -0.97 : -0.95, 0.66, 0);
    rear.rotation.y = -Math.PI / 2;
    group.add(rear);
    return;
  }
  const front = Math.max(...spec.profile.map(([x]) => x));
  const back = Math.min(...spec.profile.map(([x]) => x));
  for (const [x, turn] of [
    [front + 0.08, Math.PI / 2],
    [back - 0.08, -Math.PI / 2],
  ] as const) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.12), material);
    mesh.position.set(x, 0.5, 0);
    mesh.rotation.y = turn;
    group.add(mesh);
  }
}

function plateTexture(THREE: ThreeModule, plate: string): Three.CanvasTexture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 120;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#f7f7f2";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#111";
  context.lineWidth = 8;
  context.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);
  context.fillStyle = "#111";
  context.textAlign = "center";
  context.textBaseline = "middle";
  let size = 78;
  context.font = `700 ${size}px ui-monospace, "SF Mono", Menlo, monospace`;
  while (size > 30 && context.measureText(plate).width > canvas.width - 48) {
    size -= 4;
    context.font = `700 ${size}px ui-monospace, "SF Mono", Menlo, monospace`;
  }
  context.fillText(plate, canvas.width / 2, canvas.height / 2 + 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function shadow(THREE: ThreeModule, spec: CarSpec | null): Three.Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 64);
    gradient.addColorStop(0, "rgba(0,0,0,0.45)");
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const length = spec ? Math.max(...spec.profile.map(([x]) => x)) * 2 + 0.8 : 2.4;
  const across = spec ? spec.width + 0.9 : 0.9;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(length, across),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  return mesh;
}
