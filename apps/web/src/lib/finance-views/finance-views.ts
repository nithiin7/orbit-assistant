/** The Finance page's views, in the order the navigation lists them. */
export const FINANCE_VIEWS = [
  { id: "overview", label: "Overview", group: null },
  { id: "transactions", label: "Transactions", group: "spending" },
  { id: "budgets", label: "Budgets", group: "spending" },
  { id: "plan", label: "Month plan", group: "spending" },
  { id: "upcoming", label: "Bills & loans", group: "spending" },
  { id: "loans", label: "Loans", group: "spending" },
  { id: "subscriptions", label: "Subscriptions", group: "spending" },
  { id: "bills", label: "Bills", group: "spending" },
  { id: "net-worth", label: "Net worth", group: "wealth" },
  { id: "accounts", label: "Accounts", group: "wealth" },
  { id: "investments", label: "Investments", group: "wealth" },
  { id: "assets", label: "Assets", group: "wealth" },
  { id: "goals", label: "Goals", group: "wealth" },
] as const satisfies readonly { id: string; label: string; group: string | null }[];

export type FinanceView = (typeof FINANCE_VIEWS)[number]["id"];
export type FinanceViewGroup = NonNullable<(typeof FINANCE_VIEWS)[number]["group"]>;

/**
 * The groups the views sit in, under Overview, which summarizes them all: where money goes, what
 * is due included, and what you own and owe (accounts and goals included, as money kept).
 */
export const FINANCE_VIEW_GROUPS: readonly { id: FinanceViewGroup; label: string }[] = [
  { id: "spending", label: "Spending" },
  { id: "wealth", label: "Wealth" },
];

/**
 * Views the rail doesn't list, each reached from the view it sits under: loans, subscriptions,
 * and bills are tabs of Bills & loans, and the month plan a tab of Budgets. They keep their own
 * ids, so links to them still work.
 */
const SUBVIEW_PARENTS: Partial<Record<FinanceView, FinanceView>> = {
  loans: "upcoming",
  subscriptions: "upcoming",
  bills: "upcoming",
  plan: "budgets",
};

export const DEFAULT_FINANCE_VIEW: FinanceView = "overview";

/** The search parameter that holds the view, so it survives reloads and can be linked to. */
export const FINANCE_VIEW_PARAM = "view";

const VIEW_IDS: ReadonlySet<string> = new Set(FINANCE_VIEWS.map((view) => view.id));

function isFinanceView(value: string): value is FinanceView {
  return VIEW_IDS.has(value);
}

/** The view a search parameter names, or Overview for a missing or unknown one. */
export function parseFinanceView(value: string | null | undefined): FinanceView {
  return value && isFinanceView(value) ? value : DEFAULT_FINANCE_VIEW;
}

/** The link to a view. Overview is the page itself, without a parameter. */
export function financeViewHref(view: FinanceView): string {
  return view === DEFAULT_FINANCE_VIEW ? "/finance" : `/finance?${FINANCE_VIEW_PARAM}=${view}`;
}

export function financeViewLabel(view: FinanceView): string {
  return FINANCE_VIEWS.find((entry) => entry.id === view)?.label ?? "Overview";
}

/** The rail's entry for a view: the view itself, or the one it sits under. */
export function railViewOf(view: FinanceView): FinanceView {
  return SUBVIEW_PARENTS[view] ?? view;
}

/**
 * The tabs of the rail entry a view belongs to, that entry first; empty when the entry has none.
 */
export function subviewsOf(view: FinanceView): FinanceView[] {
  const parent = railViewOf(view);
  const children = FINANCE_VIEWS.filter((entry) => SUBVIEW_PARENTS[entry.id] === parent).map(
    (entry) => entry.id,
  );
  return children.length === 0 ? [] : [parent, ...children];
}

/** The views the rail lists in a group, or just Overview for `null`. */
export function viewsInGroup(group: FinanceViewGroup | null): FinanceView[] {
  return FINANCE_VIEWS.filter(
    (view) => view.group === group && railViewOf(view.id) === view.id,
  ).map((view) => view.id);
}

export function groupOf(view: FinanceView): FinanceViewGroup | null {
  return FINANCE_VIEWS.find((entry) => entry.id === view)?.group ?? null;
}
