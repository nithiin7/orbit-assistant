import type {
  CreateTripPackingItemRequest,
  TripPackingCategory,
  TripPackingItem,
} from "@orbit/contracts";
import { type InferType, mixed, number, object } from "yup";

import { type Option } from "@/utils/common";
import { singleLineText } from "@/utils/validation";

// Limits, matching the API.
export const LABEL_MAX_LENGTH = 120;
export const MAX_QUANTITY = 99;

/** In the order the list shows them. */
export const PACKING_CATEGORIES: readonly Option<TripPackingCategory>[] = [
  { value: "documents", label: "Documents" },
  { value: "clothes", label: "Clothes" },
  { value: "toiletries", label: "Toiletries" },
  { value: "electronics", label: "Electronics" },
  { value: "health", label: "Health" },
  { value: "other", label: "Other" },
];

export function categoryLabel(category: TripPackingCategory): string {
  return PACKING_CATEGORIES.find((option) => option.value === category)?.label ?? "Other";
}

export type PackingGroup = {
  category: TripPackingCategory;
  label: string;
  items: TripPackingItem[];
  packed: number;
};

/** Every category, in order, with its items (unpacked first, then in the list's order). */
export function groupPacking(items: readonly TripPackingItem[]): PackingGroup[] {
  return PACKING_CATEGORIES.map(({ value, label }) => {
    const inCategory = items.filter((item) => item.category === value);
    return {
      category: value,
      label,
      items: [
        ...inCategory.filter((item) => !item.packed),
        ...inCategory.filter((item) => item.packed),
      ],
      packed: inCategory.filter((item) => item.packed).length,
    };
  });
}

/** The share packed, 0–1; 0 for an empty list. */
export function packedShare(packed: number, total: number): number {
  return total === 0 ? 0 : packed / total;
}

/**
 * A quick-add line with an optional count: "5 socks", "socks x5", or "socks ×5". Counts outside
 * 1–99 stay part of the name.
 */
export function parseQuickAdd(text: string): { label: string; quantity: number } {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const leading = /^(\d{1,2})\s+(.+)$/.exec(trimmed);
  const trailing = /^(.+?)\s*[x×]\s*(\d{1,2})$/i.exec(trimmed);
  const [label, count] = leading
    ? [leading[2] ?? "", Number(leading[1])]
    : trailing
      ? [trailing[1] ?? "", Number(trailing[2])]
      : [trimmed, 1];
  if (count < 1 || count > MAX_QUANTITY || !label) return { label: trimmed, quantity: 1 };
  return { label, quantity: count };
}

// Starter lists

export type PackingTemplate = {
  id: string;
  name: string;
  description: string;
  items: readonly CreateTripPackingItemRequest[];
};

function items(
  category: TripPackingCategory,
  ...labels: (string | [string, number])[]
): CreateTripPackingItemRequest[] {
  return labels.map((entry) =>
    typeof entry === "string"
      ? { label: entry, category, quantity: 1 }
      : { label: entry[0], category, quantity: entry[1] },
  );
}

export const PACKING_TEMPLATES: readonly PackingTemplate[] = [
  {
    id: "essentials",
    name: "Essentials",
    description: "What every trip needs",
    items: [
      ...items("documents", "Passport or ID", "Tickets", "Wallet and cards", "Travel insurance"),
      ...items("clothes", ["Underwear", 4], ["Socks", 4], ["T-shirts", 3], "Sleepwear"),
      ...items("toiletries", "Toothbrush", "Toothpaste", "Deodorant", "Shampoo"),
      ...items("electronics", "Phone charger", "Power bank", "Earphones"),
      ...items("health", "Medicines", "Pain relief", "Plasters"),
      ...items("other", "Water bottle", "House keys"),
    ],
  },
  {
    id: "beach",
    name: "Beach",
    description: "Sun, sand, and water",
    items: [
      ...items("clothes", "Swimwear", "Flip-flops", "Sun hat", "Cover-up"),
      ...items("toiletries", "Sunscreen", "After-sun lotion", "Lip balm with SPF"),
      ...items("other", "Sunglasses", "Beach towel", "Dry bag"),
    ],
  },
  {
    id: "cold",
    name: "Cold weather",
    description: "Snow, mountains, and winter cities",
    items: [
      ...items("clothes", "Warm jacket", "Thermal layers", "Gloves", "Beanie", "Scarf"),
      ...items("clothes", ["Wool socks", 3], "Waterproof boots"),
      ...items("toiletries", "Moisturiser", "Lip balm"),
      ...items("other", "Hand warmers"),
    ],
  },
  {
    id: "business",
    name: "Business",
    description: "Meetings and conferences",
    items: [
      ...items("clothes", "Formal shirts", "Blazer", "Formal shoes", "Belt"),
      ...items("electronics", "Laptop", "Laptop charger", "Travel adapter", "Presentation clicker"),
      ...items("documents", "Business cards", "Meeting notes"),
    ],
  },
  {
    id: "outdoors",
    name: "Hiking and camping",
    description: "Trails and nights outside",
    items: [
      ...items("clothes", "Hiking boots", "Rain jacket", "Quick-dry trousers"),
      ...items("health", "First-aid kit", "Insect repellent", "Blister plasters"),
      ...items("electronics", "Headlamp", "Spare batteries"),
      ...items("other", "Backpack", "Tent", "Sleeping bag", "Reusable cutlery", "Map"),
    ],
  },
  {
    id: "baby",
    name: "With a baby",
    description: "For the littlest traveller",
    items: [
      ...items("clothes", ["Baby outfits", 6], ["Bibs", 4]),
      ...items("toiletries", "Nappies", "Wipes", "Nappy cream"),
      ...items("health", "Baby medicines", "Thermometer"),
      ...items(
        "other",
        "Bottles",
        "Formula or snacks",
        "Favourite toy",
        "Stroller",
        "Baby carrier",
      ),
    ],
  },
];

// Edit form

export const packingSchema = object({
  label: singleLineText(LABEL_MAX_LENGTH).required("Name it."),
  category: mixed<TripPackingCategory>()
    .oneOf(PACKING_CATEGORIES.map((option) => option.value))
    .defined(),
  quantity: number()
    .typeError("Enter a number.")
    .integer("Enter a whole number.")
    .min(1, "At least 1.")
    .max(MAX_QUANTITY, `At most ${MAX_QUANTITY}.`)
    .defined(),
});

export type PackingValues = InferType<typeof packingSchema>;

export function packingValues(item: TripPackingItem): PackingValues {
  return { label: item.label, category: item.category, quantity: item.quantity };
}
