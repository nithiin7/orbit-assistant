import { describe, expect, it } from "vitest";

import { packingItem } from "@/test/trips";

import { groupPacking, packedShare, PACKING_TEMPLATES, parseQuickAdd } from "./packing";

describe("parseQuickAdd", () => {
  it.each([
    ["5 socks", { label: "socks", quantity: 5 }],
    ["socks x5", { label: "socks", quantity: 5 }],
    ["socks ×2", { label: "socks", quantity: 2 }],
    ["  sun   cream ", { label: "sun cream", quantity: 1 }],
    ["0 socks", { label: "0 socks", quantity: 1 }],
    ["100 socks", { label: "100 socks", quantity: 1 }],
    ["Passport", { label: "Passport", quantity: 1 }],
  ])("reads %j", (text, expected) => {
    expect(parseQuickAdd(text)).toEqual(expected);
  });
});

describe("groupPacking", () => {
  it("groups by category with what's left to pack first", () => {
    const groups = groupPacking([
      packingItem({ id: "a", label: "Shirt", packed: true }),
      packingItem({ id: "b", label: "Socks" }),
      packingItem({ id: "c", label: "Passport", category: "documents", packed: true }),
    ]);
    expect(groups.map((group) => group.category)).toEqual([
      "documents",
      "clothes",
      "toiletries",
      "electronics",
      "health",
      "other",
    ]);
    const clothes = groups.find((group) => group.category === "clothes");
    expect(clothes?.items.map((item) => item.label)).toEqual(["Socks", "Shirt"]);
    expect(clothes?.packed).toBe(1);
  });
});

describe("packedShare", () => {
  it("is 0 for an empty list", () => {
    expect(packedShare(0, 0)).toBe(0);
    expect(packedShare(1, 4)).toBe(0.25);
  });
});

describe("PACKING_TEMPLATES", () => {
  it("has no repeated names within a list", () => {
    for (const template of PACKING_TEMPLATES) {
      const names = template.items.map((item) => item.label.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
