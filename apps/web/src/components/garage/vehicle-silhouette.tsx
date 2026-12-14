import type { VehicleBodyStyle } from "@orbit/contracts";

import { cn } from "@/utils/common";

/** Side profiles, drawn facing right on a 200 × 90 grid with the ground at y = 76. */
type Profile = {
  body: string;
  /** Window glass, drawn over the body. */
  glass?: string;
  wheels: readonly [number, number];
  wheelRadius: number;
};

const PROFILES: Record<VehicleBodyStyle, Profile> = {
  hatchback: {
    body: "M18 62 C18 52 24 48 36 46 L62 44 L82 26 C86 22 92 20 100 20 L134 20 C142 20 148 24 152 30 L164 46 C178 48 184 52 184 60 L184 66 C184 68 182 70 180 70 L20 70 C18 70 18 68 18 66 Z",
    glass:
      "M86 30 C89 27 93 26 99 26 L118 26 L118 44 L72 44 Z M124 26 L134 26 C139 26 143 28 146 32 L156 44 L124 44 Z",
    wheels: [52, 150],
    wheelRadius: 14,
  },
  sedan: {
    body: "M10 60 C10 52 16 48 30 46 L58 44 L80 28 C85 24 91 22 100 22 L130 22 C138 22 144 25 149 30 L162 44 L182 46 C190 48 192 52 192 58 L192 66 C192 68 190 70 188 70 L14 70 C12 70 10 68 10 66 Z",
    glass:
      "M84 32 C88 29 93 28 100 28 L116 28 L116 44 L68 44 Z M122 28 L130 28 C136 28 140 30 144 34 L152 44 L122 44 Z",
    wheels: [46, 156],
    wheelRadius: 14,
  },
  suv: {
    body: "M14 62 L14 44 C14 40 18 38 24 37 L50 34 L70 16 C73 13 77 12 82 12 L150 12 C156 12 160 14 163 19 L176 36 C184 38 188 42 188 50 L188 66 C188 68 186 70 184 70 L18 70 C16 70 14 68 14 66 Z",
    glass:
      "M74 20 C76 18 79 17 83 17 L110 17 L110 34 L58 34 Z M116 17 L148 17 C152 17 155 19 157 22 L168 34 L116 34 Z",
    wheels: [50, 154],
    wheelRadius: 16,
  },
  muv: {
    body: "M12 62 L12 44 C12 40 16 38 22 37 L44 35 L60 16 C63 13 67 12 72 12 L158 12 C166 12 170 15 172 20 L180 38 C186 40 190 44 190 50 L190 66 C190 68 188 70 186 70 L16 70 C14 70 12 68 12 66 Z",
    glass:
      "M64 20 C66 18 69 17 73 17 L100 17 L100 35 L50 35 Z M106 17 L134 17 L134 35 L106 35 Z M140 17 L160 17 C164 17 166 19 167 22 L172 35 L140 35 Z",
    wheels: [48, 156],
    wheelRadius: 15,
  },
  pickup: {
    body: "M10 62 L10 44 C10 40 14 38 20 37 L44 35 L60 16 C63 13 67 12 72 12 L108 12 C112 12 114 14 114 18 L114 38 L188 38 C190 38 192 40 192 42 L192 66 C192 68 190 70 188 70 L14 70 C12 70 10 68 10 66 Z",
    glass: "M64 20 C66 18 69 17 73 17 L106 17 L106 35 L50 35 Z",
    wheels: [46, 158],
    wheelRadius: 15,
  },
  van: {
    body: "M10 62 L10 36 C10 30 14 26 20 22 L36 12 C40 10 44 9 50 9 L180 9 C186 9 190 13 190 19 L190 66 C190 68 188 70 186 70 L14 70 C12 70 10 68 10 66 Z",
    glass:
      "M24 30 L40 17 C43 15 46 14 50 14 L66 14 L66 34 L22 34 Z M72 14 L112 14 L112 34 L72 34 Z M118 14 L158 14 L158 34 L118 34 Z",
    wheels: [44, 158],
    wheelRadius: 15,
  },
  motorbike: {
    body: "M58 52 L82 36 L118 36 L130 26 L142 26 L150 34 L138 36 L128 50 L108 56 L78 58 Z M70 34 L100 30 L112 34 L84 38 Z",
    wheels: [56, 146],
    wheelRadius: 18,
  },
  scooter: {
    body: "M66 58 C66 50 72 46 82 46 L112 46 L118 22 L126 20 L130 24 L124 48 C132 50 138 56 138 62 L100 64 Z M76 42 L106 40 C110 40 112 42 110 44 L78 46 Z",
    wheels: [62, 142],
    wheelRadius: 14,
  },
};

/**
 * A vehicle's side profile in its own paint, for cards and wherever the 3D view isn't shown.
 * Decorative: the vehicle's name is always beside it.
 */
export function VehicleSilhouette({
  bodyStyle,
  colour,
  className,
}: {
  bodyStyle: VehicleBodyStyle;
  colour: string;
  className?: string;
}) {
  const profile = PROFILES[bodyStyle];
  const [rear, front] = profile.wheels;
  const radius = profile.wheelRadius;
  return (
    <svg
      viewBox="0 0 200 90"
      aria-hidden="true"
      className={cn("h-auto w-full", className)}
      data-body-style={bodyStyle}
    >
      <ellipse cx="100" cy="82" rx="88" ry="5" className="fill-foreground/10" />
      <path d={profile.body} fill={colour} stroke="currentColor" strokeOpacity="0.15" />
      {profile.glass ? <path d={profile.glass} className="fill-background/70" /> : null}
      {[rear, front].map((x) => (
        <g key={x}>
          <circle cx={x} cy={76 - radius + 4} r={radius} className="fill-foreground/80" />
          <circle cx={x} cy={76 - radius + 4} r={radius * 0.45} className="fill-muted" />
        </g>
      ))}
    </svg>
  );
}
