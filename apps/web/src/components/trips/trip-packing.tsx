"use client";

import type { Trip, TripPackingCategory, TripPackingItem } from "@orbit/contracts";
import {
  CheckCheck,
  Copy,
  FileText,
  HeartPulse,
  type LucideIcon,
  MoreHorizontal,
  Package,
  Pencil,
  Plug,
  RotateCcw,
  Shirt,
  Sparkles,
  SprayCan,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import { Menu, type MenuItem } from "@/components/ui/menu";
import {
  groupPacking,
  LABEL_MAX_LENGTH,
  packedShare,
  PACKING_TEMPLATES,
  type PackingTemplate,
} from "@/lib/trips";
import { cn } from "@/utils/common";

import { ProgressRing } from "./trip-parts";
import { QuickAdd } from "./trip-sections";

const CATEGORY_LOOK: Record<TripPackingCategory, { icon: LucideIcon; tone: IconChipTone }> = {
  documents: { icon: FileText, tone: "amber" },
  clothes: { icon: Shirt, tone: "blue" },
  toiletries: { icon: SprayCan, tone: "teal" },
  electronics: { icon: Plug, tone: "violet" },
  health: { icon: HeartPulse, tone: "rose" },
  other: { icon: Package, tone: "slate" },
};

export type PackingActions = {
  /** Throws to keep the typed text. */
  quickAdd: (category: TripPackingCategory, text: string) => Promise<void>;
  toggle: (item: TripPackingItem, packed: boolean) => void;
  edit: (item: TripPackingItem) => void;
  remove: (item: TripPackingItem) => void;
  useTemplate: (template: PackingTemplate) => void;
  copyFrom: (trip: Trip) => void;
  setAll: (packed: boolean) => void;
  /** Ask AI for ideas; absent when AI can't read Trips. */
  suggest?: () => void;
};

export function PackingView({
  items,
  otherTrips,
  actions,
}: {
  items: readonly TripPackingItem[];
  /** Trips with a list to copy from. */
  otherTrips: readonly Trip[];
  actions: PackingActions;
}) {
  if (items.length === 0) {
    return <PackingStart otherTrips={otherTrips} actions={actions} />;
  }
  const groups = groupPacking(items);
  const packed = items.filter((item) => item.packed).length;
  const done = packed === items.length;
  return (
    <div className="space-y-6">
      <PackingSummary
        packed={packed}
        total={items.length}
        done={done}
        otherTrips={otherTrips}
        actions={actions}
      />
      {/* Columns of a steady width: wide pages get more categories per row. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] items-start gap-4">
        {groups.map((group) => {
          const look = CATEGORY_LOOK[group.category];
          const headingId = `packing-${group.category}`;
          return (
            <section
              key={group.category}
              aria-labelledby={headingId}
              className={cn(
                "overflow-hidden rounded-2xl border bg-card shadow-elevation-1",
                group.items.length === 0 && "border-dashed bg-card/60 shadow-none",
              )}
            >
              <div className="flex items-center gap-2.5 px-4 pt-4 pb-2">
                <IconChip icon={look.icon} tone={look.tone} />
                <h3 id={headingId} className="flex-1 font-semibold tracking-tight">
                  {group.label}
                </h3>
                {group.items.length > 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {group.packed}/{group.items.length}
                  </span>
                ) : null}
              </div>
              {group.items.length > 0 ? (
                <ul className="px-2">
                  {group.items.map((item) => (
                    <PackingRow key={item.id} item={item} actions={actions} />
                  ))}
                </ul>
              ) : null}
              <QuickAdd
                label={`Add to ${group.label.toLowerCase()}`}
                placeholder="Add, e.g. 3 t-shirts"
                maxLength={LABEL_MAX_LENGTH}
                onAdd={(text) => actions.quickAdd(group.category, text)}
                className="pt-2"
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}

function PackingRow({ item, actions }: { item: TripPackingItem; actions: PackingActions }) {
  return (
    <li className="group flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-accent/50">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-0.5">
        <Checkbox
          shape="round"
          checked={item.packed}
          onChange={(event) => actions.toggle(item, event.target.checked)}
        />
        <span className={cn("min-w-0 flex-1 text-sm", item.packed && "text-muted-foreground")}>
          <span className="strike-sweep" data-done={item.packed ? "" : undefined}>
            {item.label}
          </span>
          {item.quantity > 1 ? (
            <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
              ×{item.quantity}
            </span>
          ) : null}
        </span>
      </label>
      <Menu
        aria-label={`More for ${item.label}`}
        variant="ghost"
        size="icon"
        chevron={false}
        align="end"
        items={[
          { id: "edit", label: "Edit", icon: Pencil, onSelect: () => actions.edit(item) },
          {
            id: "delete",
            label: "Remove",
            icon: Trash2,
            destructive: true,
            onSelect: () => actions.remove(item),
          },
        ]}
      >
        <MoreHorizontal aria-hidden="true" />
      </Menu>
    </li>
  );
}

function PackingSummary({
  packed,
  total,
  done,
  otherTrips,
  actions,
}: {
  packed: number;
  total: number;
  done: boolean;
  otherTrips: readonly Trip[];
  actions: PackingActions;
}) {
  const share = packedShare(packed, total);
  const more: MenuItem[] = [
    ...PACKING_TEMPLATES.map((template) => ({
      id: `template-${template.id}`,
      label: template.name,
      description: template.description,
      icon: Sparkles,
      group: "Add a starter list",
      onSelect: () => actions.useTemplate(template),
    })),
    ...otherTrips.map((trip) => ({
      id: `copy-${trip.id}`,
      label: trip.name,
      description: `${trip.packing_total} things`,
      icon: Copy,
      group: "Copy from a trip",
      onSelect: () => actions.copyFrom(trip),
    })),
    done
      ? {
          id: "unpack",
          label: "Clear every tick",
          description: "To pack again for the way home",
          icon: RotateCcw,
          group: "Whole list",
          onSelect: () => actions.setAll(false),
        }
      : {
          id: "pack-all",
          label: "Tick everything off",
          icon: CheckCheck,
          group: "Whole list",
          onSelect: () => actions.setAll(true),
        },
  ];
  return (
    <section
      aria-label="Packing progress"
      className={cn(
        "flex flex-wrap items-center gap-5 rounded-2xl border bg-linear-to-br via-card to-card p-5 shadow-elevation-1",
        done ? "from-success/15" : "from-event-violet/12",
      )}
    >
      <ProgressRing value={share} label="Packed" done={done} size="md">
        <span className="text-lg leading-none font-semibold tabular-nums">
          {Math.round(share * 100)}%
        </span>
      </ProgressRing>
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold tracking-tight">
          {done ? "All packed. Have a great trip!" : `${total - packed} left to pack`}
        </p>
        <p className="text-sm text-muted-foreground">
          {packed} of {total} packed
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {actions.suggest ? (
          <Button variant="ghost" onClick={actions.suggest}>
            <Sparkles aria-hidden="true" />
            Suggest with AI
          </Button>
        ) : null}
        <Menu variant="soft" align="end" items={more}>
          List tools
        </Menu>
      </div>
    </section>
  );
}

/** An empty list: start from a starter list, another trip's list, or by typing. */
function PackingStart({
  otherTrips,
  actions,
}: {
  otherTrips: readonly Trip[];
  actions: PackingActions;
}) {
  return (
    <div className="space-y-6">
      <section aria-labelledby="packing-starters" className="space-y-3">
        <div>
          <h3 id="packing-starters" className="font-semibold tracking-tight">
            Start from a list
          </h3>
          <p className="text-sm text-muted-foreground">
            Pick one or more; you can change anything after.
          </p>
        </div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
          {PACKING_TEMPLATES.map((template) => (
            <li key={template.id} className="flex">
              <button
                type="button"
                onClick={() => actions.useTemplate(template)}
                className="group flex w-full flex-col items-start gap-2 rounded-2xl border bg-card p-4 text-left shadow-elevation-1 transition-[transform,box-shadow] duration-200 outline-none hover:-translate-y-0.5 hover:shadow-elevation-2 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
              >
                <IconChip icon={Sparkles} tone="violet" />
                <span className="font-medium">{template.name}</span>
                <span className="text-xs text-muted-foreground">
                  {template.description} · {template.items.length} things
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {actions.suggest ? (
        <section className="flex flex-wrap items-center gap-3 rounded-2xl border bg-linear-to-br from-event-violet/12 via-card to-card p-4 shadow-elevation-1">
          <IconChip icon={Sparkles} tone="violet" />
          <p className="min-w-0 flex-1 text-sm">
            <span className="block font-medium">Not sure what to bring?</span>
            <span className="text-muted-foreground">
              Get ideas for where and when you’re going, and pick the ones you want.
            </span>
          </p>
          <Button variant="soft" onClick={actions.suggest}>
            Suggest with AI
          </Button>
        </section>
      ) : null}
      {otherTrips.length > 0 ? (
        <section aria-labelledby="packing-copy" className="space-y-3">
          <h3 id="packing-copy" className="font-semibold tracking-tight">
            Or copy a past list
          </h3>
          <ul className="flex flex-wrap gap-2">
            {otherTrips.map((trip) => (
              <li key={trip.id}>
                <button
                  type="button"
                  onClick={() => actions.copyFrom(trip)}
                  className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  {trip.name}
                  <span className="text-xs text-muted-foreground">{trip.packing_total}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section
        aria-labelledby="packing-own"
        className="rounded-2xl border border-dashed bg-card/60 pt-4"
      >
        <h3 id="packing-own" className="px-4 pb-2 font-semibold tracking-tight">
          Or add your own
        </h3>
        <QuickAdd
          label="Add something to pack"
          placeholder="Add, e.g. 3 t-shirts"
          maxLength={LABEL_MAX_LENGTH}
          onAdd={(text) => actions.quickAdd("other", text)}
        />
      </section>
    </div>
  );
}
