import type {
  FinanceAccount,
  FinanceCategory,
  FinanceTransaction,
  MonthCashFlow,
} from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { chooseOption } from "@/test/controls";
import { renderSignedIn } from "@/test/session";
import { localMonthString, shiftMonth } from "@/utils/dates";

import { FinancePanel } from "./finance-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/finance",
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const FINANCE = `/api/v1/workspaces/${personal.id}/finance`;
const STAMP = "2026-02-01T09:00:00Z";

function account(overrides: Partial<FinanceAccount> & Pick<FinanceAccount, "id" | "name">) {
  return {
    workspace_id: personal.id,
    type: "bank",
    account_class: "asset",
    currency: "INR",
    opening_balance: 0,
    balance: 0,
    notes: "",
    is_default: false,
    archived: false,
    archived_at: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  } satisfies FinanceAccount;
}

function category(id: string, name: string, type: FinanceCategory["type"]): FinanceCategory {
  return {
    id,
    workspace_id: personal.id,
    name,
    type,
    is_default: true,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

function transaction(
  overrides: Partial<FinanceTransaction> & Pick<FinanceTransaction, "id" | "description">,
): FinanceTransaction {
  return {
    workspace_id: personal.id,
    type: "expense",
    amount: 100,
    currency: "INR",
    occurred_on: "2026-02-10",
    category_id: null,
    account_id: "acc-bank",
    to_account_id: null,
    notes: "",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

const bank = account({ id: "acc-bank", name: "HDFC Savings", balance: 4_500_000 });
const card = account({
  id: "acc-card",
  name: "Amex",
  type: "credit_card",
  account_class: "liability",
  balance: -300_000,
});
const groceries = category("cat-groceries", "Groceries", "expense");
const rent = category("cat-rent", "Rent", "expense");
const salary = category("cat-salary", "Salary", "income");

const emptyMonth = (month: string): MonthCashFlow => ({
  month,
  income: 0,
  expenses: 0,
  refunds: 0,
  net_expenses: 0,
  net: 0,
  transactions: 0,
});

/** A workspace without budgets: the overview shows no budget card. */
const emptyBudgetMonth = {
  month: "2026-02",
  currency: "INR",
  total: null,
  basis: null,
  spent: 0,
  remaining: null,
  utilization_percent: null,
  status: null,
  budgets_counted: 0,
  budgets_within: 0,
  unbudgeted: null,
  categories: [],
  budgets: [],
};

/** Accounts, categories, and an empty month, which every test starts from. */
function finance(accounts: FinanceAccount[] = [bank, card]) {
  return {
    [`GET ${FINANCE}/accounts`]: json({
      accounts,
      totals: [{ currency: "INR", assets: 4_500_000, liabilities: 300_000 }],
    }),
    [`GET ${FINANCE}/categories`]: json({ categories: [salary, groceries, rent] }),
    [`GET ${FINANCE}/summary`]: json({ ...emptyMonth("2026-02"), currency: "INR" }),
    [`GET ${FINANCE}/trend`]: json({ currency: "INR", months: [emptyMonth("2026-02")] }),
    [`GET ${FINANCE}/spending`]: json({
      month: "2026-02",
      currency: "INR",
      total: 0,
      categories: [],
    }),
    [`GET ${FINANCE}/transactions`]: json({ transactions: [], total: 0 }),
    [`GET ${FINANCE}/commitments/summary`]: json(emptySummary),
    [`GET ${FINANCE}/budgets/overview`]: json(emptyBudgetMonth),
    [`GET ${FINANCE}/savings-goals`]: json({ goals: [] }),
  };
}

/** A workspace without loans, subscriptions, or bills: the overview shows no commitments. */
const emptySummary = {
  currency: "INR",
  today: "2026-02-10",
  loans_outstanding: 0,
  active_loans: 0,
  monthly_emi: 0,
  monthly_subscriptions: 0,
  annual_subscriptions: 0,
  active_subscriptions: 0,
  upcoming_bills: { count: 0, amount: 0 },
  due_this_month: { count: 0, amount: 0 },
  overdue: { count: 0, amount: 0 },
};

/** Query strings of every transaction-history request, in order. */
function historyQueries(api: ReturnType<typeof mockApi>): URLSearchParams[] {
  return api.mock.calls
    .map(([input, init]) => ({ url: new URL(String(input)), method: init?.method ?? "GET" }))
    .filter(({ url, method }) => method === "GET" && url.pathname === `${FINANCE}/transactions`)
    .map(({ url }) => url.searchParams);
}

/** Opens the page's Record menu and picks a kind of transaction. */
async function record(user: ReturnType<typeof userEvent.setup>, kind: string) {
  await user.click(await screen.findByRole("button", { name: "Record" }));
  await user.click(screen.getByRole("menuitem", { name: kind }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("FinancePanel", () => {
  it("asks for an account before anything can be recorded", async () => {
    mockApi({ ...session, ...finance([]) });

    await renderSignedIn(<FinancePanel />);

    expect(
      await screen.findByRole("heading", { name: "Add an account to get started" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expense" })).not.toBeInTheDocument();
  });

  it("shows the month's figures from the API, with balances in Accounts and net worth", async () => {
    mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/summary`]: json({
        month: "2026-02",
        currency: "INR",
        income: 9_000_000,
        expenses: 2_550_000,
        refunds: 50_000,
        net_expenses: 2_500_000,
        net: 6_500_000,
        transactions: 4,
      }),
      [`GET ${FINANCE}/spending`]: json({
        month: "2026-02",
        currency: "INR",
        total: 2_500_000,
        categories: [{ category_id: rent.id, expenses: 2_500_000, refunds: 0, net: 2_500_000 }],
      }),
      [`GET ${FINANCE}/net-worth`]: json({
        currency: "INR",
        net_worth: 9_700_000,
        assets: 10_000_000,
        liabilities: 300_000,
      }),
    });
    const user = userEvent.setup();

    await renderSignedIn(<FinancePanel />);

    const income = (await screen.findByText("Income", { selector: "dt" })).parentElement!;
    expect(income).toHaveTextContent("₹90,000.00");
    const spending = screen.getByText("Spending", { selector: "dt" }).parentElement!;
    expect(spending).toHaveTextContent("₹25,000.00");
    expect(spending).toHaveTextContent("₹25,500.00 spent, ₹500.00 refunded");
    const net = screen.getByText("Net cash flow", { selector: "dt" }).parentElement!;
    expect(net).toHaveTextContent("+₹65,000.00");
    expect(net).toHaveTextContent("Saved 72% of income");

    expect(screen.getByRole("region", { name: "Spending by category" })).toHaveTextContent(
      /Rent₹25,000.00100%/,
    );

    // Balances aren't cash flow: net worth has a card of its own, and Accounts lists them.
    const worth = await screen.findByRole("button", { name: "Net worth: ₹97,000.00" });
    expect(worth).toHaveAccessibleDescription("₹1,00,000.00 owned · ₹3,000.00 owed");
    const rail = screen.getByRole("navigation", { name: "Finance views" });
    await user.click(within(rail).getByRole("button", { name: "Accounts" }));
    const amex = await screen.findByRole("button", { name: "Edit “Amex”" });
    expect(amex.closest("li")).toHaveTextContent(/Owed₹3,000.00/);
  });

  it("compares the month's spending with the months before it", async () => {
    // The overview opens on this month.
    const now = localMonthString();
    const month = (key: string, spent: number) => ({
      ...emptyMonth(key),
      expenses: spent,
      net_expenses: spent,
      net: -spent,
      transactions: 1,
    });
    mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/summary`]: json({ ...month(now, 1_200_000), currency: "INR" }),
      [`GET ${FINANCE}/trend`]: json({
        currency: "INR",
        months: [
          month(shiftMonth(now, -2), 1_000_000),
          month(shiftMonth(now, -1), 1_000_000),
          month(now, 1_200_000),
        ],
      }),
    });

    await renderSignedIn(<FinancePanel />);

    const spending = (await screen.findByText("Spending", { selector: "dt" })).parentElement!;
    expect(spending).toHaveTextContent("20% above your ₹10,000.00 average");
  });

  it("hides loan accounts on the accounts tab until asked for", async () => {
    const loan = account({
      id: "acc-loan",
      name: "Home loan",
      type: "loan",
      account_class: "liability",
      balance: -5_000_000,
    });
    mockApi({ ...session, ...finance([bank, card, loan]) });
    const user = userEvent.setup();

    await renderSignedIn(<FinancePanel />);
    await user.click(await screen.findByRole("button", { name: "Accounts" }));

    const list = await screen.findByRole("region", { name: "Active accounts" });
    expect(within(list).getByText("HDFC Savings")).toBeInTheDocument();
    expect(within(list).getByText("Amex")).toBeInTheDocument();
    expect(within(list).queryByText("Home loan")).not.toBeInTheDocument();

    const toggle = screen.getByRole("checkbox", { name: "Show loan accounts (1)" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(within(list).getByText("Home loan")).toBeInTheDocument();

    await user.click(toggle);
    expect(within(list).queryByText("Home loan")).not.toBeInTheDocument();
  });

  it("shows each account's balance and its share of the total on the accounts tab", async () => {
    const cash = account({ id: "acc-cash", name: "Pocket cash", type: "cash", balance: 500_000 });
    mockApi({
      ...session,
      ...finance([bank, cash, card]),
      [`GET ${FINANCE}/accounts`]: json({
        accounts: [bank, cash, card],
        totals: [{ currency: "INR", assets: 5_000_000, liabilities: 300_000 }],
      }),
    });
    const user = userEvent.setup();

    await renderSignedIn(<FinancePanel />);
    await user.click(await screen.findByRole("button", { name: "Accounts" }));

    const banks = await screen.findByRole("list", { name: "Bank and cash" });
    const [savings, pocket] = within(banks).getAllByRole("listitem");
    expect(savings).toHaveTextContent(/HDFC Savings.*Balance₹45,000.00.*90% of your money/);
    expect(pocket).toHaveTextContent(/Pocket cash.*Balance₹5,000.00.*10% of your money/);
    expect(screen.getByRole("list", { name: "Cards" })).toHaveTextContent(
      /Amex.*Owed₹3,000.00.*100% of everything you owe/,
    );
  });

  it("starts new transactions on the default account", async () => {
    const user = userEvent.setup();
    const posted: unknown[] = [];
    const cash = account({ id: "acc-cash", name: "Pocket cash", type: "cash", is_default: true });
    mockApi({
      ...session,
      ...finance([bank, cash, card]),
      [`POST ${FINANCE}/transactions`]: ({ body }: MockRequest) => {
        posted.push(body);
        return Response.json(transaction({ id: "t-new", description: "Tea" }), { status: 201 });
      },
    });
    await renderSignedIn(<FinancePanel />);

    await record(user, "Expense");
    const dialog = screen.getByRole("dialog", { name: "Record a transaction" });
    await user.type(within(dialog).getByRole("textbox", { name: "Amount (INR)" }), "20");
    await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Tea");
    await chooseOption(
      user,
      within(dialog).getByRole("combobox", { name: "Category" }),
      "Groceries",
    );
    await user.click(within(dialog).getByRole("button", { name: "Record" }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ account_id: cash.id });
  });

  it("makes an account the default from its menu", async () => {
    const user = userEvent.setup();
    const made: string[] = [];
    mockApi({
      ...session,
      ...finance(),
      [`POST ${FINANCE}/accounts/acc-bank/default`]: () => {
        made.push("acc-bank");
        return Response.json({ ...bank, is_default: true });
      },
    });
    await renderSignedIn(<FinancePanel />);
    await user.click(await screen.findByRole("button", { name: "Accounts" }));

    const banks = await screen.findByRole("list", { name: "Bank and cash" });
    await user.click(
      within(banks).getByRole("button", { name: "More actions for “HDFC Savings”" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: /Make default/ }));

    await waitFor(() => expect(made).toEqual(["acc-bank"]));
    expect(screen.getByRole("status")).toHaveTextContent(
      "“HDFC Savings” is now the default account.",
    );
  });

  it("records an expense in exact paise", async () => {
    const user = userEvent.setup();
    const posted: unknown[] = [];
    mockApi({
      ...session,
      ...finance(),
      [`POST ${FINANCE}/transactions`]: ({ body }: MockRequest) => {
        posted.push(body);
        return Response.json(transaction({ id: "t-new", description: "Weekly shop" }), {
          status: 201,
        });
      },
    });
    await renderSignedIn(<FinancePanel />);

    await record(user, "Expense");
    const dialog = screen.getByRole("dialog", { name: "Record a transaction" });
    await user.type(within(dialog).getByRole("textbox", { name: "Amount (INR)" }), "1,250.10");
    await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Weekly shop");
    await chooseOption(
      user,
      within(dialog).getByRole("combobox", { name: "Category" }),
      "Groceries",
    );
    await user.click(within(dialog).getByRole("button", { name: "Record" }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      type: "expense",
      amount: 125_010,
      description: "Weekly shop",
      account_id: bank.id,
      to_account_id: null,
      category_id: groceries.id,
      notes: "",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Record a transaction" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Recorded “Weekly shop”.");
  });

  it("rejects an amount with more decimals than the currency has", async () => {
    const user = userEvent.setup();
    const api = mockApi({ ...session, ...finance() });
    await renderSignedIn(<FinancePanel />);

    await record(user, "Income");
    const dialog = screen.getByRole("dialog", { name: "Record a transaction" });
    const amount = within(dialog).getByRole("textbox", { name: "Amount (INR)" });
    await user.type(amount, "12.345");
    await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Interest");
    await user.click(within(dialog).getByRole("button", { name: "Record" }));

    expect(amount).toHaveAccessibleDescription(/Enter an amount/);
    expect(api.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("pays a card bill as a transfer, without a category", async () => {
    const user = userEvent.setup();
    const posted: unknown[] = [];
    mockApi({
      ...session,
      ...finance(),
      [`POST ${FINANCE}/transactions`]: ({ body }: MockRequest) => {
        posted.push(body);
        return Response.json(
          transaction({ id: "t-bill", description: "Card bill", type: "transfer" }),
          { status: 201 },
        );
      },
    });
    await renderSignedIn(<FinancePanel />);

    await record(user, "Transfer");
    const dialog = screen.getByRole("dialog", { name: "Record a transaction" });
    expect(within(dialog).queryByRole("combobox", { name: "Category" })).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "Amount (INR)" }), "3000");
    await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Card bill");
    await user.click(within(dialog).getByRole("button", { name: "Record" }));
    expect(
      within(dialog).getByRole("combobox", { name: "To account" }),
    ).toHaveAccessibleDescription("Choose the account the money goes to.");
    await chooseOption(user, within(dialog).getByRole("combobox", { name: "To account" }), "Amex");
    await user.click(within(dialog).getByRole("button", { name: "Record" }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      type: "transfer",
      amount: 300_000,
      account_id: bank.id,
      to_account_id: card.id,
      category_id: null,
    });
  });

  it("opens the transaction a link names, from search", async () => {
    window.history.replaceState(null, "", "/finance?view=transactions&transaction=t-rent");
    mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/transactions/t-rent`]: json(
        transaction({ id: "t-rent", description: "February rent", category_id: rent.id }),
      ),
    });

    await renderSignedIn(<FinancePanel />);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("February rent")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("transaction")).toBeNull();
    window.history.replaceState(null, "", "/");
  });

  it("filters and searches the transaction history", async () => {
    const user = userEvent.setup();
    const api = mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/transactions`]: json({
        transactions: [
          transaction({
            id: "t-rent",
            description: "February rent",
            amount: 2_000_000,
            category_id: rent.id,
          }),
        ],
        total: 1,
      }),
    });
    await renderSignedIn(<FinancePanel />);

    await user.click(await screen.findByRole("button", { name: "Transactions" }));
    // Grouped by day: one list per day, named by the day and its count.
    const list = await screen.findByRole("list", { name: /1 transaction$/ });
    expect(within(list).getByRole("listitem")).toHaveTextContent(
      /February rent.*Rent.*HDFC Savings.*-₹20,000\.00/,
    );

    await user.click(
      within(screen.getByRole("group", { name: "Type" })).getByRole("button", { name: "Expense" }),
    );
    await chooseOption(user, screen.getByRole("combobox", { name: "Account" }), "HDFC Savings");
    await user.type(screen.getByRole("searchbox", { name: "Search transactions" }), "rent");

    await waitFor(() => {
      const last = historyQueries(api).at(-1);
      expect(last?.get("q")).toBe("rent");
    });
    const last = historyQueries(api).at(-1)!;
    expect(last.getAll("type")).toEqual(["expense"]);
    expect(last.get("account_id")).toBe(bank.id);
    expect(last.get("offset")).toBe("0");
  });

  it("manages categories in a dialog from the transaction history", async () => {
    const user = userEvent.setup();
    const posted: unknown[] = [];
    const pets = { ...category("cat-pets", "Pets", "expense"), is_default: false };
    let categories = [salary, groceries, rent];
    mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/categories`]: () => Response.json({ categories }),
      [`POST ${FINANCE}/categories`]: ({ body }: MockRequest) => {
        posted.push(body);
        categories = [...categories, pets];
        return Response.json(pets, { status: 201 });
      },
    });
    await renderSignedIn(<FinancePanel />);

    await user.click(await screen.findByRole("button", { name: "Transactions" }));
    await user.click(await screen.findByRole("button", { name: "Categories" }));
    const dialog = screen.getByRole("dialog", { name: "Categories" });
    // Built-in categories can't be deleted.
    expect(within(dialog).getByRole("list", { name: "Expense categories" })).toHaveTextContent(
      /Groceries.*Rent/,
    );
    expect(within(dialog).queryByRole("button", { name: /Delete the category/ })).toBeNull();

    await user.type(within(dialog).getByRole("textbox", { name: "New category name" }), "Pets");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(posted).toEqual([{ name: "Pets", type: "expense" }]));
    expect(
      await within(dialog).findByRole("button", { name: "Delete the category “Pets”" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Added the category “Pets”.");

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Categories" })).not.toBeInTheDocument();
  });

  it("deletes a transaction only after confirmation", async () => {
    const user = userEvent.setup();
    const deleted: string[] = [];
    let transactions = [transaction({ id: "t-tea", description: "Tea" })];
    mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/transactions`]: () =>
        Response.json({ transactions, total: transactions.length }),
      [`DELETE ${FINANCE}/transactions/t-tea`]: ({ path }: MockRequest) => {
        deleted.push(path);
        transactions = [];
        return new Response(null, { status: 204 });
      },
    });
    await renderSignedIn(<FinancePanel />);
    await user.click(await screen.findByRole("button", { name: "Transactions" }));

    await user.click(await screen.findByRole("button", { name: "More actions for “Tea”" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(deleted).toEqual([]);
    const confirm = screen.getByRole("group", { name: "Delete “Tea”?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("heading", { name: "No transactions yet" })).toBeInTheDocument();
    expect(deleted).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Deleted “Tea”.");
  });

  it("opens a link to loans on Bills & loans, with chips for its other views", async () => {
    mockApi({
      ...session,
      ...finance(),
      [`GET ${FINANCE}/loans`]: json({ loans: [] }),
      [`GET ${FINANCE}/recurring-payments`]: json({ recurring_payments: [] }),
      [`GET ${FINANCE}/payments`]: json({ payments: [] }),
    });
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/finance?view=loans");

    await renderSignedIn(<FinancePanel />);

    const rail = await screen.findByRole("navigation", { name: "Finance views" });
    expect(within(rail).getByRole("button", { name: "Bills & loans" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const chips = screen.getByRole("navigation", { name: "Bills & loans" });
    expect(within(chips).getByRole("button", { name: "Loans" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(within(chips).getByRole("button", { name: "Bills" }));
    expect(window.location.search).toBe("?view=bills");
    expect(within(rail).getByRole("button", { name: "Bills & loans" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(within(chips).getByRole("button", { name: "Due soon" }));
    expect(window.location.search).toBe("?view=upcoming");
    expect(
      await screen.findByRole("heading", { name: "Upcoming payments", level: 2 }),
    ).toBeInTheDocument();
  });

  it("keeps the view in the URL and lists every view in groups", async () => {
    mockApi({ ...session, ...finance() });
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/finance?view=accounts");

    await renderSignedIn(<FinancePanel />);

    expect(await screen.findByRole("heading", { name: "Accounts", level: 2 })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Finance views" });
    expect(within(nav).getByRole("button", { name: "Accounts" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(nav).getByRole("group", { name: "Spending" })).toHaveTextContent(
      /Transactions.*Budgets.*Bills & loans/,
    );
    // Loans, subscriptions, and bills are tabs of Bills & loans, and the month plan a tab of
    // Budgets, not rail entries.
    expect(within(nav).queryByRole("button", { name: "Loans" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: "Month plan" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("group", { name: "Wealth" })).toHaveTextContent(
      /Net worth.*Accounts.*Investments.*Assets.*Goals/,
    );
    // Accounts isn't a monthly view, so the shared month control isn't shown.
    expect(screen.queryByRole("group", { name: "Month and currency" })).not.toBeInTheDocument();

    await user.click(within(nav).getByRole("button", { name: "Budgets" }));
    expect(window.location.search).toBe("?view=budgets");
    // Monthly views share one month control above them, which keeps its month between them.
    const period = screen.getByRole("group", { name: "Month and currency" });
    await user.click(within(period).getByRole("button", { name: "Next month" }));
    const tabs = screen.getByRole("navigation", { name: "Budgets" });
    await user.click(within(tabs).getByRole("button", { name: "Month plan" }));
    expect(window.location.search).toBe("?view=plan");
    expect(within(nav).getByRole("button", { name: "Budgets" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await screen.findByRole("heading", { name: "Month plan", level: 2 })).toBeVisible();
    expect(
      within(screen.getByRole("group", { name: "Month and currency" })).getByRole("button", {
        name: "This month",
      }),
    ).toBeInTheDocument();
    await user.click(within(nav).getByRole("button", { name: "Overview" }));
    expect(window.location.search).toBe("");

    // The narrow-screen picker lists the same views, marking the current one.
    await user.click(within(nav).getByRole("button", { name: /Switch finance view/ }));
    expect(screen.getByRole("menuitemradio", { name: "Overview" })).toBeChecked();
    await user.click(screen.getByRole("menuitemradio", { name: "Net worth" }));
    expect(window.location.search).toBe("?view=net-worth");
  });
});
