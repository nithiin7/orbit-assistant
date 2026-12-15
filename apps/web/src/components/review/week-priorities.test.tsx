import type { PinnedPlan } from "@orbit/contracts";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { REVIEW_TODAY, REVIEW_WEEK, weekPlan } from "@/test/review";
import { renderSignedIn } from "@/test/session";

import { WeekPriorities } from "./week-priorities";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const WS = `/api/v1/workspaces/${personal.id}`;

function pinnedRoute(initial: PinnedPlan) {
  let current = initial;
  return {
    set: (next: PinnedPlan) => {
      current = next;
    },
    route: { [`GET ${WS}/reviews/pinned`]: () => Response.json(current) },
  };
}

describe("WeekPriorities", () => {
  it("ticks off your own priority on the plan", async () => {
    const user = userEvent.setup();
    const plan = weekPlan({
      priorities: [{ title: "Rest more", task_id: null, done: false }],
      completed_at: "2030-06-16T19:00:00Z",
    });
    const store = pinnedRoute({ plan });
    const sent: MockRequest["body"][] = [];
    mockApi({
      ...session,
      ...store.route,
      [`PUT ${WS}/reviews/plan`]: (request: MockRequest) => {
        sent.push(request.body);
        const saved = { ...plan, priorities: [{ ...plan.priorities[0]!, done: true }] };
        store.set({ plan: saved });
        return Response.json(saved);
      },
    });

    renderSignedIn(<WeekPriorities today={REVIEW_TODAY} onReview={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox", { name: "Rest more" }));

    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Rest more" })).toBeChecked());
    expect(sent).toEqual([
      {
        week_start: REVIEW_WEEK,
        priorities: [{ title: "Rest more", task_id: null, done: true }],
        completed: true,
        timezone: expect.any(String) as string,
      },
    ]);
    // The coming week is planned, so there's no nudge.
    expect(screen.queryByRole("button", { name: /Plan next week/ })).not.toBeInTheDocument();
  });

  it("completes a task priority's task", async () => {
    const user = userEvent.setup();
    const completed: string[] = [];
    mockApi({
      ...session,
      ...pinnedRoute({
        plan: weekPlan({
          priorities: [{ title: "Write the proposal", task_id: "t1", done: false }],
        }),
      }).route,
      [`POST ${WS}/tasks/t1/complete`]: () => {
        completed.push("t1");
        return Response.json({});
      },
    });

    renderSignedIn(<WeekPriorities today={REVIEW_TODAY} onReview={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox", { name: "Write the proposal" }));

    await waitFor(() => expect(completed).toEqual(["t1"]));
  });

  it("holds its place with a skeleton while the priorities load", async () => {
    mockApi({
      ...session,
      [`GET ${WS}/reviews/pinned`]: () => new Promise<Response>(() => undefined),
    });

    renderSignedIn(<WeekPriorities today={REVIEW_TODAY} onReview={vi.fn()} />);

    expect(await screen.findByText("Loading this week’s priorities…")).toBeInTheDocument();
  });

  it("nudges to plan when the coming week has no plan", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    mockApi({ ...session, ...pinnedRoute({ plan: null }).route });

    renderSignedIn(<WeekPriorities today={REVIEW_TODAY} onReview={onReview} />);

    await user.click(await screen.findByRole("button", { name: /Plan next week/ }));
    expect(onReview).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("heading", { name: "This week’s priorities" }),
    ).not.toBeInTheDocument();
  });
});
