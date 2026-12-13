import type { FinanceCategory, FinanceTransaction } from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { CategorizeDialog } from "./categorize-dialog";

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
const WS = `/api/v1/workspaces/${personal.id}`;
const STAMP = "2030-02-01T09:00:00Z";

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
  overrides: Partial<FinanceTransaction> & Pick<FinanceTransaction, "id">,
): FinanceTransaction {
  return {
    workspace_id: personal.id,
    type: "expense",
    amount: 45_000,
    currency: "INR",
    occurred_on: "2030-01-20",
    description: "UPI/SWIGGY/ybl",
    category_id: null,
    account_id: "bank",
    to_account_id: null,
    notes: "",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

const food = category("food", "Food and dining", "expense");
const salary = category("salary", "Salary", "income");
const meal = transaction({ id: "t1" });
const pay = transaction({ id: "t2", type: "income", amount: 9_000_000, description: "NEFT ACME" });

describe("CategorizeDialog", () => {
  it("suggests, ticks the confident ones, and applies only what's ticked", async () => {
    const user = userEvent.setup();
    const asked: unknown[] = [];
    const applied: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${WS}/finance/transactions`]: json({ transactions: [meal, pay], total: 2 }),
      [`POST ${WS}/ai/finance/categorize`]: (request: MockRequest) => {
        asked.push(request.body);
        return Response.json({
          suggestions: [
            { key: "t1", category_id: food.id, confidence: 0.9, source: "learned" },
            { key: "t2", category_id: salary.id, confidence: 0.4, source: "ai" },
          ],
          provider_name: "Ollama",
          model: "llama3",
          processing: "local",
        });
      },
      [`POST ${WS}/finance/transactions/categories`]: (request: MockRequest) => {
        applied.push(request.body);
        return Response.json({ transactions: [], total: 2 });
      },
    });
    const onAnnounce = vi.fn();
    const onClose = vi.fn();

    await renderSignedIn(
      <CategorizeDialog
        workspaceId={personal.id}
        categories={[food, salary]}
        onAnnounce={onAnnounce}
        onClose={onClose}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Categorize transactions" });
    expect(await within(dialog).findByText("2 transactions have no category.")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Suggest categories" }));

    expect(await within(dialog).findByText(/Suggestions for 2 transactions\./)).toBeVisible();
    expect(asked).toEqual([
      {
        include_amounts: true,
        items: [
          expect.objectContaining({ key: "t1", direction: "out", type: "expense" }) as unknown,
          expect.objectContaining({ key: "t2", direction: "in", type: "income" }) as unknown,
        ],
      },
    ]);
    const mealBox = within(dialog).getByRole("checkbox", { name: /Apply to 2030-01-20 UPI/ });
    const payBox = within(dialog).getByRole("checkbox", { name: /Apply to 2030-01-20 NEFT/ });
    expect(mealBox).toBeChecked();
    expect(payBox).not.toBeChecked();
    expect(within(dialog).getByText("Learned · high")).toBeVisible();
    expect(within(dialog).getByText("AI · low")).toBeVisible();

    await user.click(payBox);
    await user.click(within(dialog).getByRole("button", { name: "Apply 2" }));

    await waitFor(() => expect(onAnnounce).toHaveBeenCalledWith("Filed 2 transactions."));
    expect(applied).toEqual([
      {
        items: [
          { transaction_id: "t1", category_id: food.id },
          { transaction_id: "t2", category_id: salary.id },
        ],
      },
    ]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says so when every transaction has a category", async () => {
    mockApi({
      ...session,
      [`GET ${WS}/finance/transactions`]: json({ transactions: [], total: 0 }),
    });
    await renderSignedIn(
      <CategorizeDialog
        workspaceId={personal.id}
        categories={[food]}
        onAnnounce={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByText("Every transaction has a category.")).toBeVisible();
  });

  it("shows why suggestions failed and changes nothing", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      [`GET ${WS}/finance/transactions`]: json({ transactions: [meal], total: 1 }),
      [`POST ${WS}/ai/finance/categorize`]: json(
        { detail: "AI isn't allowed to read finance. Change it in Settings → AI." },
        403,
      ),
    });
    await renderSignedIn(
      <CategorizeDialog
        workspaceId={personal.id}
        categories={[food]}
        onAnnounce={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Suggest categories" }));
    expect(await screen.findByText(/AI isn't allowed to read finance/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Apply/ })).not.toBeInTheDocument();
  });
});
