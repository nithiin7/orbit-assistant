"use client";

import type { VehicleBodyStyle } from "@orbit/contracts";
import { RotateCcw, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatPlate } from "@/lib/garage";
import { cn } from "@/utils/common";

import { VehicleSilhouette } from "./vehicle-silhouette";

type Status = "loading" | "ready" | "failed";

type Turner = { turn: (radians: number) => void };

// Seconds for a whole turn when it spins on its own; a quarter turn per button press.
const SPIN_SECONDS = 40;
const STEP = Math.PI / 4;
const START_ANGLE = -0.6;

function canRender(): boolean {
  if (typeof window === "undefined" || typeof window.WebGL2RenderingContext === "undefined") {
    return false;
  }
  try {
    return document.createElement("canvas").getContext("webgl2") !== null;
  } catch {
    return false;
  }
}

/**
 * The vehicle in 3D, painted its colour with its plate on, turning slowly (unless motion is
 * reduced). Drag or use the buttons to turn it. Three.js loads only here; where WebGL isn't
 * available, or until it is ready, the flat silhouette stands in.
 */
export function VehicleViewer({
  bodyStyle,
  colour,
  plate,
  className,
}: {
  bodyStyle: VehicleBodyStyle;
  colour: string;
  plate: string;
  className?: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const turner = useRef<Turner | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;

    void (async () => {
      if (!canRender()) {
        setStatus("failed");
        return;
      }
      try {
        const [THREE, { RoomEnvironment }, { buildVehicleModel, disposeModel }] = await Promise.all(
          [
            import("three"),
            import("three/examples/jsm/environments/RoomEnvironment.js"),
            import("./vehicle-model"),
          ],
        );
        if (cancelled) return;

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.domElement.setAttribute("aria-hidden", "true");
        renderer.domElement.className = "size-full touch-pan-y cursor-grab";

        const scene = new THREE.Scene();
        const environment = new THREE.PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        scene.environment = environment.fromScene(room, 0.04).texture;
        room.dispose();
        const sun = new THREE.DirectionalLight(0xffffff, 1.4);
        sun.position.set(3, 6, 4);
        scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x445566, 0.5));

        const model = buildVehicleModel(THREE, {
          bodyStyle,
          colour,
          plate: plate ? formatPlate(plate) : "",
        });
        const turntable = new THREE.Group();
        turntable.add(model);
        turntable.rotation.y = START_ANGLE;
        scene.add(turntable);

        // Frame the whole vehicle from a three-quarter view, a little above.
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const reach = Math.max(size.x, size.z, size.y * 1.6);
        const camera = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 100);
        const target = new THREE.Vector3(0, size.y * 0.42, 0);
        camera.position.set(0, size.y * 0.42 + reach * 0.42, reach * 1.85);
        camera.lookAt(target);

        const resize = () => {
          const { width, height } = element.getBoundingClientRect();
          if (width === 0 || height === 0) return;
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          // Keep a long vehicle in view on a narrow stage.
          camera.zoom = Math.min(1, (width / height) * 0.62);
          camera.updateProjectionMatrix();
        };

        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let spinning = !reduced;
        let goal = START_ANGLE;
        let last = performance.now();
        const tick = (now: number) => {
          const seconds = Math.min(0.1, (now - last) / 1000);
          last = now;
          if (spinning) {
            turntable.rotation.y += (seconds * Math.PI * 2) / SPIN_SECONDS;
            goal = turntable.rotation.y;
          } else {
            const gap = goal - turntable.rotation.y;
            turntable.rotation.y += reduced ? gap : gap * Math.min(1, seconds * 8);
          }
          renderer.render(scene, camera);
        };

        turner.current = {
          turn: (radians) => {
            spinning = false;
            goal = turntable.rotation.y + radians;
          },
        };

        // Drag sideways to turn it.
        const canvas = renderer.domElement;
        let dragFrom: number | null = null;
        const onDown = (event: PointerEvent) => {
          spinning = false;
          dragFrom = event.clientX;
          canvas.setPointerCapture(event.pointerId);
          canvas.classList.replace("cursor-grab", "cursor-grabbing");
        };
        const onMove = (event: PointerEvent) => {
          if (dragFrom === null) return;
          goal += (event.clientX - dragFrom) * 0.012;
          turntable.rotation.y = goal;
          dragFrom = event.clientX;
        };
        const onUp = () => {
          dragFrom = null;
          canvas.classList.replace("cursor-grabbing", "cursor-grab");
        };
        canvas.addEventListener("pointerdown", onDown);
        canvas.addEventListener("pointermove", onMove);
        canvas.addEventListener("pointerup", onUp);
        canvas.addEventListener("pointercancel", onUp);

        element.append(canvas);
        resize();
        const sizes = new ResizeObserver(resize);
        sizes.observe(element);
        // Draw only while it's on screen.
        const visibility = new IntersectionObserver(([entry]) => {
          last = performance.now();
          renderer.setAnimationLoop(entry?.isIntersecting ? tick : null);
        });
        visibility.observe(element);
        renderer.render(scene, camera);
        setStatus("ready");

        cleanup = () => {
          visibility.disconnect();
          sizes.disconnect();
          renderer.setAnimationLoop(null);
          canvas.removeEventListener("pointerdown", onDown);
          canvas.removeEventListener("pointermove", onMove);
          canvas.removeEventListener("pointerup", onUp);
          canvas.removeEventListener("pointercancel", onUp);
          canvas.remove();
          disposeModel(THREE, scene);
          scene.environment?.dispose();
          environment.dispose();
          renderer.dispose();
          turner.current = null;
        };
      } catch {
        if (!cancelled) setStatus("failed");
      }
    })();

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [bodyStyle, colour, plate]);

  const ready = status === "ready";
  return (
    <div className={cn("relative aspect-[16/9] w-full", className)}>
      <div ref={stage} className={cn("absolute inset-0", !ready && "invisible")} />
      {ready ? null : (
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            aria-hidden="true"
            className="absolute inset-x-10 bottom-6 h-8 rounded-[50%] bg-foreground/10 blur-xl"
          />
          <VehicleSilhouette bodyStyle={bodyStyle} colour={colour} className="relative w-4/5" />
        </div>
      )}
      {ready ? (
        <div className="absolute right-0 bottom-0 flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Turn left"
            onClick={() => turner.current?.turn(-STEP)}
          >
            <RotateCcw aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Turn right"
            onClick={() => turner.current?.turn(STEP)}
          >
            <RotateCw aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
