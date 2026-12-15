import type { WeeklyReview, WeekPlan } from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { reviewTask, taskList, weeklyReview, weekPlan } from "@/test/review";
import { renderSignedIn } from "@/test/session";

import { WeeklyReviewPanel } from "./weekly-review-view";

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

const onClose = vi.fn();

function renderPanel() {
  return renderSignedIn(<WeeklyReviewPanel onClose={onClose} />);
}

/** Jumps to a step from the step list (the Back button reuses the step names). */
async function goTo(user: ReturnType<typeof userEvent.setup>, label: string) {
  const steps = await screen.findByRole("navigation", { name: "Review steps" });
  await user.click(within(steps).getByRole("button", { name: label }));
}

/** The review as a stateful route, so changes that refetch see what they did. */
function reviewRoute(initial: WeeklyReview) {
  let current = initial;
  return {
    set: (next: WeeklyReview) => {
      current = next;
    },
    route: { [`GET ${WS}/reviews/week`]: () => Response.json(current) },
  };
}

afterEach(() => {
  onClose.mockReset();
});

describe("WeeklyReviewPanel", () => {
  it("looks back on the week", async () => {
    const base = weeklyReview();
    mockApi({
      ...session,
      ...reviewRoute(
        weeklyReview({
          look_back: {
            ...base.look_back,
            completed: taskList(reviewTask("t1", { title: "Ship the release" })),
            focus: { focused_seconds: 5_400, sessions: 3 },
            habits: {
              habits: [
                {
                  id: "h1",
                  name: "Read",
                  met: 3,
                  missed: 1,
                  current_streak: 2,
                  streak_unit: "day",
                },
              ],
              met: 3,
              missed: 1,
            },
          },
        }),
      ).route,
    });

    const user = userEvent.setup();
    renderPanel();

    expect(
      await screen.findByRole("heading", { name: "Look back on your week" }),
    ).toBeInTheDocument();
    const numbers = screen.getByRole("list", { name: "Your week in numbers" });
    expect(within(numbers).getByText("1h 30m")).toBeInTheDocument();
    expect(within(numbers).getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("Ship the release")).toBeInTheDocument();
    const steps = screen.getByRole("navigation", { name: "Review steps" });
    expect(within(steps).getByRole("button", { name: "Look back" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await user.click(screen.getByRole("button", { name: /Next: Clean up/ }));
    expect(screen.getByRole("heading", { name: "Clean up what slipped" })).toBeInTheDocument();
  });

  it("says when there's nothing to clean up", async () => {
    const user = userEvent.setup();
    mockApi({ ...session, ...reviewRoute(weeklyReview()).route });

    renderPanel();
    await goTo(user, "Clean up");

    expect(await screen.findByText("Nothing to clean up")).toBeInTheDocument();
  });

  it("completes an overdue task in one tap", async () => {
    const user = userEvent.setup();
    const late = reviewTask("t1", { title: "File taxes", due_date: "2030-06-12" });
    const store = reviewRoute(
      weeklyReview({ clean_up: { overdue: taskList(late), snoozed: taskList() } }),
    );
    const completed: string[] = [];
    mockApi({
      ...session,
      ...store.route,
      [`POST ${WS}/tasks/t1/complete`]: () => {
        completed.push("t1");
        store.set(weeklyReview());
        return Response.json({});
      },
    });

    renderPanel();
    await goTo(user, "Clean up");
    await user.click(await screen.findByRole("button", { name: "Done: “File taxes”" }));

    await waitFor(() => expect(completed).toEqual(["t1"]));
    expect(await screen.findByText("Nothing to clean up")).toBeInTheDocument();
  });

  it("brings a task back when completing it fails", async () => {
    const user = userEvent.setup();
    const late = reviewTask("t1", { title: "File taxes" });
    mockApi({
      ...session,
      ...reviewRoute(weeklyReview({ clean_up: { overdue: taskList(late), snoozed: taskList() } }))
        .route,
      [`POST ${WS}/tasks/t1/complete`]: () =>
        Response.json({ detail: "Task not found." }, { status: 404 }),
    });

    renderPanel();
    await goTo(user, "Clean up");
    await user.click(await screen.findByRole("button", { name: "Done: “File taxes”" }));

    expect(await screen.findByText("Task not found.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done: “File taxes”" })).toBeInTheDocument();
  });

  it("plans the week from tasks and your own words, then finishes", async () => {
    const user = userEvent.setup();
    const base = weeklyReview();
    const sent: MockRequest["body"][] = [];
    mockApi({
      ...session,
      ...reviewRoute(
        weeklyReview({
          look_ahead: {
            ...base.look_ahead,
            tasks: taskList(reviewTask("t2", { title: "Book flights", due_date: "2030-06-18" })),
          },
        }),
      ).route,
      [`PUT ${WS}/reviews/plan`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(weekPlan({ completed_at: "2030-06-16T19:00:00Z" }));
      },
    });

    renderPanel();
    await goTo(user, "Plan");
    await user.click(await screen.findByRole("button", { name: "Make “Book flights” a priority" }));
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Name the priority.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Your own"), "Go for three runs");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Finish review" }));

    expect(
      await screen.findByRole("heading", { name: "Your week is planned" }),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        week_start: "2030-06-17",
        priorities: [
          { title: "Book flights", task_id: "t2", done: false },
          { title: "Go for three runs", task_id: null, done: false },
        ],
        completed: true,
        timezone: expect.any(String) as string,
      },
    ]);
  });

  it("stops at three priorities", async () => {
    const user = userEvent.setup();
    const priorities = ["One", "Two", "Three"].map((title) => ({
      title,
      task_id: null,
      done: false,
    }));
    mockApi({
      ...session,
      ...reviewRoute(weeklyReview({ plan: weekPlan({ priorities }) })).route,
    });

    renderPanel();
    await goTo(user, "Plan");

    expect(await screen.findByLabelText("Your own")).toBeDisabled();
    expect(screen.getByText(/Three is plenty/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove “Two”" }));
    expect(screen.getByLabelText("Your own")).toBeEnabled();
  });

  it("writes an AI summary when asked, once AI is on", async () => {
    const user = userEvent.setup();
    const plan = weekPlan({
      priorities: [{ title: "Rest", task_id: null, done: false }],
      completed_at: "2030-06-16T19:00:00Z",
    });
    const store = reviewRoute(weeklyReview({ plan }));
    const written: WeekPlan = {
      ...plan,
      narrative: {
        headline: "A steady week",
        summary: "You kept your habits going.",
        modules: ["tasks", "habits"],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
        generated_at: "2030-06-16T19:05:00Z",
      },
    };
    mockApi({
      ...session,
      ...store.route,
      "GET /api/v1/me/ai/settings": json(aiSettings(true)),
      [`POST ${WS}/reviews/summary`]: () => {
        store.set(weeklyReview({ plan: written }));
        return Response.json(written);
      },
    });

    renderPanel();
    expect(
      await screen.findByRole("heading", { name: "Your week is planned" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Rest")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Summarize my week" }));

    expect(await screen.findByText("A steady week")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write it again" })).toBeInTheDocument();
  });

  it("offers no summary with AI off, and closes when done", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      ...reviewRoute(weeklyReview({ plan: weekPlan({ completed_at: "2030-06-16T19:00:00Z" }) }))
        .route,
      "GET /api/v1/me/ai/settings": json(aiSettings(false)),
    });

    renderPanel();

    expect(
      await screen.findByRole("heading", { name: "Your week is planned" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Summarize my week" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows an error with a way to try again", async () => {
    let calls = 0;
    mockApi({
      ...session,
      [`GET ${WS}/reviews/week`]: () => {
        calls += 1;
        return calls === 1
          ? Response.json({ detail: "Broken." }, { status: 500 })
          : Response.json(weeklyReview());
      },
    });
    const user = userEvent.setup();

    renderPanel();
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { name: "Look back on your week" }),
    ).toBeInTheDocument();
  });
});
