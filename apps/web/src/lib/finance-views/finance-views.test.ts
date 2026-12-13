import { describe, expect, it } from "vitest";

import {
  FINANCE_VIEW_GROUPS,
  FINANCE_VIEWS,
  financeViewHref,
  financeViewLabel,
  groupOf,
  parseFinanceView,
  railViewOf,
  viewsInGroup,
} from "./finance-views";

describe("parseFinanceView", () => {
  it("reads a known view", () => {
    expect(parseFinanceView("net-worth")).toBe("net-worth");
    expect(parseFinanceView("budgets")).toBe("budgets");
  });

  it("falls back to the overview for a missing or unknown view", () => {
    expect(parseFinanceView(null)).toBe("overview");
    expect(parseFinanceView(undefined)).toBe("overview");
    expect(parseFinanceView("")).toBe("overview");
    expect(parseFinanceView("Budgets")).toBe("overview");
    expect(parseFinanceView("toString")).toBe("overview");
  });
});

describe("financeViewHref", () => {
  it("links to the page itself for the overview", () => {
    expect(financeViewHref("overview")).toBe("/finance");
  });

  it("names any other view in the query string", () => {
    expect(financeViewHref("upcoming")).toBe("/finance?view=upcoming");
  });

  it("round-trips through parseFinanceView", () => {
    for (const { id } of FINANCE_VIEWS) {
      const query = new URL(financeViewHref(id), "http://orbit.test").searchParams;
      expect(parseFinanceView(query.get("view"))).toBe(id);
    }
  });
});

describe("groups", () => {
  it("lists every view but the overview and the tabs of Bills & loans in exactly one group", () => {
    const grouped = FINANCE_VIEW_GROUPS.flatMap((group) => viewsInGroup(group.id));
    expect(grouped).toHaveLength(FINANCE_VIEWS.length - 4);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(grouped).not.toContain("loans");
    expect(viewsInGroup(null)).toEqual(["overview"]);
  });

  it("puts loans, subscriptions, and bills under Bills & loans", () => {
    expect(railViewOf("loans")).toBe("upcoming");
    expect(railViewOf("subscriptions")).toBe("upcoming");
    expect(railViewOf("bills")).toBe("upcoming");
    expect(railViewOf("upcoming")).toBe("upcoming");
    expect(railViewOf("budgets")).toBe("budgets");
    expect(financeViewLabel("upcoming")).toBe("Bills & loans");
  });

  it("knows each view's group and label", () => {
    expect(groupOf("bills")).toBe("spending");
    expect(groupOf("overview")).toBeNull();
    expect(financeViewLabel("net-worth")).toBe("Net worth");
  });
});
