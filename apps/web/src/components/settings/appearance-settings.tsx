"use client";

import { Check, Sparkles } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DENSITIES,
  type Density,
  FONTS,
  type Look,
  LOOK_PAIRINGS,
  LOOKS,
  type Palette,
  PALETTES,
} from "@/lib/appearance-preference";
import { cn } from "@/utils/common";

import {
  setAppFont,
  setDensity,
  setLook,
  setPalette,
  useAppFont,
  useDensity,
  useLook,
  usePalette,
} from "./appearance-state";
import { SidebarSettings } from "./sidebar-settings";
import { ThemeSelector } from "./theme-selector";

/** Mode, look, color theme, font, list density, and sidebar links. Every choice is saved in this browser only. */
export function AppearanceSettings() {
  return (
    <div className="space-y-8">
      <AppearanceSection
        id="appearance-mode"
        title="Mode"
        description="Light, dark, or match your device."
      >
        <ThemeSelector />
      </AppearanceSection>
      <AppearanceSection
        id="appearance-look"
        title="Look"
        description="The shape of Orbit: surfaces, corners, borders, and shadows. Works with every color theme."
      >
        <LookSelector />
      </AppearanceSection>
      <AppearanceSection
        id="appearance-palette"
        title="Color theme"
        description="Surfaces and accent colors. Status colors keep their meaning in every theme."
      >
        <PaletteSelector />
      </AppearanceSection>
      <AppearanceSection
        id="appearance-font"
        title="Font"
        description="The typeface used across Orbit."
      >
        <FontSelector />
      </AppearanceSection>
      <AppearanceSection
        id="appearance-density"
        title="Density"
        description="How much space list rows take, in Tasks, Shopping, and Reminders."
      >
        <DensitySelector />
      </AppearanceSection>
      <AppearanceSection
        id="appearance-sidebar"
        title="Sidebar"
        description="Choose which pages show in the sidebar. Hidden pages stay one search away."
      >
        <SidebarSettings />
      </AppearanceSection>
    </div>
  );
}

function AppearanceSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 space-y-3">
      <div className="space-y-0.5">
        <h2 id={`${id}-title`} className="text-base font-semibold">
          {title}
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

function LookSelector() {
  const look = useLook();
  const palette = usePalette();

  if (!look || !palette) return <OptionsSkeleton label="Loading looks…" count={LOOKS.length} />;

  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="sr-only">Look</legend>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {LOOKS.map((option) => (
            <OptionCard
              key={option.value}
              name="look"
              checked={look === option.value}
              onSelect={() => setLook(option.value)}
              label={option.label}
              description={option.description}
              preview={<LookPreview look={option.value} />}
            />
          ))}
        </div>
      </fieldset>
      <LookPairing look={look} palette={palette} />
    </div>
  );
}

/**
 * Suggests the color theme the chosen look was designed around. The button stays after it is
 * used (as "Using …") so keyboard focus isn't lost, and pressing it again changes nothing.
 */
function LookPairing({ look, palette }: { look: Look; palette: Palette }) {
  const pairing = LOOK_PAIRINGS[look];
  const match = PALETTES.find((option) => option.value === pairing);
  if (!match) return null;

  const lookLabel = LOOKS.find((option) => option.value === look)?.label ?? look;
  const inUse = palette === match.value;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-4 py-3">
      <span className="flex -space-x-1" aria-hidden="true">
        {match.swatch.map((color) => (
          <span
            key={color}
            className="size-4 rounded-full border border-foreground/10"
            style={{ backgroundColor: color }}
          />
        ))}
      </span>
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {lookLabel} pairs well with the {match.label} color theme.
      </p>
      <Button variant="soft" size="sm" aria-pressed={inUse} onClick={() => setPalette(match.value)}>
        {inUse ? <Check aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
        {inUse ? `Using ${match.label}` : `Use ${match.label}`}
      </Button>
    </div>
  );
}

/*
 * A tiny window drawn in each look: a sidebar and three cards. Corners, borders, and shadows are
 * fixed here rather than taken from the tokens, so every preview shows its own look whichever
 * look is active; colors come from the current theme.
 */
const PAPER_GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='60'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3CfeColorMatrix values='0 0 0 0 0.3 0 0 0 0 0.25 0 0 0 0 0.15 0 0 0 0.25 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23g)'/%3E%3C/svg%3E\")";

const LOOK_PREVIEW: Record<
  Look,
  { frame: string; rail: string; panel: string; card: string; frameStyle?: CSSProperties }
> = {
  soft: {
    frame: "rounded-lg bg-muted",
    rail: "rounded-[3px] bg-background/70",
    panel: "",
    card: "rounded-[5px] bg-background shadow-[0_1px_3px_oklch(0_0_0/0.12)]",
  },
  glass: {
    frame: "rounded-lg bg-muted",
    frameStyle: {
      backgroundImage:
        "radial-gradient(circle at 0% 0%, var(--brand), transparent 65%), radial-gradient(circle at 100% 100%, var(--brand-2), transparent 65%)",
    },
    rail: "rounded-[5px] border border-white/40 bg-background/35 dark:border-white/10",
    panel: "",
    card: "rounded-[6px] border border-white/50 bg-background/50 shadow-[0_2px_6px_oklch(0_0_0/0.12)] backdrop-blur-[2px] dark:border-white/10",
  },
  bold: {
    frame: "rounded-md border-2 border-foreground bg-background",
    rail: "rounded-[2px] border-2 border-foreground bg-brand-subtle",
    panel: "",
    card: "rounded-[3px] border-2 border-foreground bg-background shadow-[2px_2px_0_0_var(--foreground)]",
  },
  minimal: {
    frame: "rounded-md border bg-background",
    rail: "border-r border-foreground/15",
    panel: "",
    card: "rounded-[2px] border border-foreground/15",
  },
  inset: {
    frame: "rounded-lg bg-muted",
    rail: "rounded-[3px] bg-foreground/10",
    panel:
      "rounded-[6px] border border-foreground/10 bg-background p-1 shadow-[0_1px_4px_oklch(0_0_0/0.12)]",
    card: "rounded-[3px] bg-muted",
  },
  retro: {
    frame: "rounded-none border border-foreground/60 bg-muted",
    rail: "rounded-none border-2 border-t-white/80 border-r-foreground/35 border-b-foreground/35 border-l-white/80 bg-brand-subtle dark:border-t-white/15 dark:border-l-white/15",
    panel: "",
    card: "rounded-none border-2 border-t-white/80 border-r-foreground/35 border-b-foreground/35 border-l-white/80 bg-background dark:border-t-white/15 dark:border-l-white/15",
  },
  neon: {
    frame: "rounded-lg bg-[oklch(0.17_0.03_285)]",
    frameStyle: {
      backgroundImage:
        "linear-gradient(color-mix(in oklch, var(--brand) 25%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklch, var(--brand) 25%, transparent) 1px, transparent 1px)",
      backgroundSize: "8px 8px",
    },
    rail: "rounded-[4px] border border-brand/70 shadow-[0_0_6px_var(--brand)]",
    panel: "",
    card: "rounded-[5px] border border-brand bg-[oklch(0.17_0.03_285)] shadow-[0_0_8px_var(--brand)]",
  },
  cyberpunk: {
    frame: "rounded-none bg-muted",
    frameStyle: {
      backgroundImage:
        "repeating-linear-gradient(135deg, color-mix(in oklch, var(--foreground) 10%, transparent) 0 1px, transparent 1px 5px)",
    },
    rail: "rounded-none border-l-2 border-l-brand-2 bg-foreground/80",
    panel: "",
    card: "rounded-none border border-l-[3px] border-brand/50 border-l-brand-2 bg-background [clip-path:polygon(0_0,100%_0,100%_calc(100%_-_5px),calc(100%_-_5px)_100%,0_100%)]",
  },
  vaporwave: {
    frame: "rounded-md",
    frameStyle: {
      backgroundImage:
        "radial-gradient(circle at 80% 45%, color-mix(in oklch, var(--brand-2) 60%, transparent) 0 9px, transparent 9px), linear-gradient(180deg, color-mix(in oklch, var(--brand) 35%, transparent), color-mix(in oklch, var(--brand-2) 35%, transparent))",
    },
    rail: "rounded-[2px] border border-brand/40 bg-background/70",
    panel: "",
    card: "rounded-[3px] border border-brand/50 bg-background shadow-[2px_2px_0_0_var(--brand-2),4px_4px_0_0_color-mix(in_oklch,var(--brand)_45%,transparent)]",
  },
  paper: {
    frame: "rounded-sm bg-muted",
    frameStyle: { backgroundImage: PAPER_GRAIN, backgroundSize: "60px 60px" },
    rail: "rounded-none border-r-[3px] border-double border-r-brand/50",
    panel: "",
    card: "rounded-[2px] bg-background shadow-[0_1px_1px_oklch(0_0_0/0.1),0_6px_6px_-5px_oklch(0_0_0/0.3)]",
  },
  puffy: {
    frame: "rounded-xl bg-muted",
    rail: "rounded-[8px] bg-background shadow-[inset_1px_1px_2px_oklch(1_0_0/0.8),inset_-1px_-1px_2px_oklch(0_0_0/0.12)]",
    panel: "",
    card: "rounded-[8px] bg-background shadow-[inset_1px_1px_2px_oklch(1_0_0/0.8),inset_-2px_-2px_3px_oklch(0_0_0/0.12),0_3px_6px_-2px_oklch(0_0_0/0.2)]",
  },
};

function LookPreview({ look }: { look: Look }) {
  const style = LOOK_PREVIEW[look];
  return (
    <span
      className={cn("flex h-14 w-24 shrink-0 gap-1 overflow-hidden p-1", style.frame)}
      style={style.frameStyle}
      aria-hidden="true"
    >
      <span className={cn("w-4 shrink-0", style.rail)} />
      <span className={cn("flex min-w-0 flex-1 flex-col gap-1", style.panel)}>
        <span className={cn("h-3.5 shrink-0", style.card)} />
        <span className="flex flex-1 gap-1">
          <span className={cn("flex-1", style.card)} />
          <span className={cn("flex-1", style.card)} />
        </span>
      </span>
    </span>
  );
}

function PaletteSelector() {
  const palette = usePalette();

  if (!palette) return <OptionsSkeleton label="Loading color themes…" count={PALETTES.length} />;

  return (
    <fieldset>
      <legend className="sr-only">Color theme</legend>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {PALETTES.map((option) => (
          <OptionCard
            key={option.value}
            name="palette"
            checked={palette === option.value}
            onSelect={() => setPalette(option.value)}
            label={option.label}
            description={option.description}
            preview={
              <span className="flex -space-x-1.5" aria-hidden="true">
                {option.swatch.map((color) => (
                  <span
                    key={color}
                    className="size-6 rounded-full border border-foreground/10 shadow-elevation-1"
                    style={{ backgroundColor: color }}
                  />
                ))}
              </span>
            }
          />
        ))}
      </div>
    </fieldset>
  );
}

function FontSelector() {
  const font = useAppFont();

  if (!font) return <OptionsSkeleton label="Loading fonts…" count={FONTS.length} />;

  return (
    <fieldset>
      <legend className="sr-only">Font</legend>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {FONTS.map((option) => {
          const style: CSSProperties = {
            fontFamily: option.family ? `var(${option.family})` : "system-ui",
          };
          return (
            <OptionCard
              key={option.value}
              name="font"
              checked={font === option.value}
              onSelect={() => setAppFont(option.value)}
              label={option.label}
              description={option.description}
              labelStyle={style}
              preview={
                <span
                  className="flex size-8 items-center justify-center rounded-md border bg-background text-base font-medium"
                  style={style}
                  aria-hidden="true"
                >
                  Aa
                </span>
              }
            />
          );
        })}
      </div>
    </fieldset>
  );
}

function DensitySelector() {
  const density = useDensity();

  if (!density)
    return <OptionsSkeleton label="Loading density options…" count={DENSITIES.length} />;

  return (
    <fieldset>
      <legend className="sr-only">Density</legend>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {DENSITIES.map((option) => (
          <OptionCard
            key={option.value}
            name="density"
            checked={density === option.value}
            onSelect={() => setDensity(option.value)}
            label={option.label}
            description={option.description}
            preview={<DensityPreview density={option.value} />}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** Three mock rows, spaced the way the density spaces real list rows. */
function DensityPreview({ density }: { density: Density }) {
  const compact = density === "compact";
  return (
    <span
      className={cn(
        "flex h-8 w-14 flex-col justify-center rounded-md border bg-background px-1.5",
        compact ? "gap-0.5" : "gap-1.5",
      )}
      aria-hidden="true"
    >
      {[0, 1, 2].map((row) => (
        <span key={row} className="flex items-center gap-1">
          <span className="size-1 shrink-0 rounded-full bg-muted-foreground/60" />
          <span className="h-0.5 flex-1 rounded-full bg-muted-foreground/40" />
        </span>
      ))}
    </span>
  );
}

/** A radio styled as a card, matching the mode options in ThemeSelector. */
function OptionCard({
  name,
  checked,
  onSelect,
  label,
  description,
  preview,
  labelStyle,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  label: string;
  description: string;
  preview: ReactNode;
  labelStyle?: CSSProperties;
}) {
  return (
    <label className="group relative flex cursor-pointer flex-col gap-3 rounded-lg border bg-card p-4 shadow-elevation-1 transition-[border-color,box-shadow] duration-150 select-none hover:border-foreground/20 has-checked:border-brand has-checked:ring-1 has-checked:ring-brand has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background">
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="sr-only" />
      <span className="flex items-center justify-between">
        {preview}
        <Check
          className="size-4 text-brand opacity-0 transition-opacity duration-150 group-has-checked:opacity-100"
          aria-hidden="true"
        />
      </span>
      <span className="space-y-0.5">
        <span className="block text-sm font-medium" style={labelStyle}>
          {label}
        </span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}

function OptionsSkeleton({ label, count }: { label: string; count: number }) {
  return (
    <div aria-busy="true" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-[6.5rem] rounded-lg" />
      ))}
    </div>
  );
}
