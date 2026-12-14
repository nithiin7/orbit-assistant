import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BODY_STYLE_OPTIONS } from "@/lib/garage";

import { buildVehicleModel, clipAbove, disposeModel } from "./vehicle-model";

afterEach(() => vi.restoreAllMocks());

describe("vehicle model", () => {
  it("builds every body style standing on the ground, painted its colour", () => {
    // jsdom has no 2D canvas: plates and the shadow gradient are skipped.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    for (const { value: bodyStyle } of BODY_STYLE_OPTIONS) {
      const model = buildVehicleModel(THREE, { bodyStyle, colour: "#c81e1e", plate: "KA 01" });
      const box = new THREE.Box3().setFromObject(model);
      expect(box.min.y, bodyStyle).toBeCloseTo(0, 2);
      expect(box.max.y, bodyStyle).toBeGreaterThan(0.9);
      const colours = new Set<string>();
      model.traverse((node) => {
        if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshPhysicalMaterial) {
          colours.add(node.material.color.getHexString());
        }
      });
      expect(colours.has(new THREE.Color("#c81e1e").getHexString()), bodyStyle).toBe(true);
      disposeModel(THREE, model);
    }
  });

  it("clips an outline to the part above a line", () => {
    const square = [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ] as const;
    expect(clipAbove(square, 1)).toEqual([
      [2, 1],
      [2, 2],
      [0, 2],
      [0, 1],
    ]);
  });
});
