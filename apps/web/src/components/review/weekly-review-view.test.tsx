import type { WeeklyReview, WeekPlan } from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { reviewTask, taskList, weeklyReview, weekPlan } from "@/test/review";
import { renderSignedIn } from "@/test/session";

import { WeeklyReviewView } from "./weekly-review-view";

let search = new URLSearchParams();
const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/review",
  useSearchParams: () => search,
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const WS = `/api/v1/workspaces/${personal.id}`;

function atStep(step: string) {
  search = new URLSearchParams({ step });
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
  search = new URLSearchParams();
  push.mockReset();
});

describe("WeeklyReviewView", () => {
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

    renderSignedIn(<WeeklyReviewView />);

    expect(
      await screen.findByRole("heading", { name: "Look back on your week" }),
    ).toBeInTheDocument();
    const numbers = screen.getByRole("list", { name: "Your week in numbers" });
    expect(within(numbers).getByText("1h 30m")).toBeInTheDocument();
    expect(within(numbers).getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("Ship the release")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Look back" })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("link", { name: /Next: Clean up/ })).toHaveAttribute(
      "href",
      "/review?step=clean",
    );
  });

  it("says when there's nothing to clean up", async () => {
    atStep("clean");
    mockApi({ ...session, ...reviewRoute(weeklyReview()).route });

    renderSignedIn(<WeeklyReviewView />);

    expect(await screen.findByText("Nothing to clean up")).toBeInTheDocument();
  });

  it("completes an overdue task in one tap", async () => {
    const user = userEvent.setup();
    atStep("clean");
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

    renderSignedIn(<WeeklyReviewView />);
    await user.click(await screen.findByRole("button", { name: "Done: “File taxes”" }));

    await waitFor(() => expect(completed).toEqual(["t1"]));
    expect(await screen.findByText("Nothing to clean up")).toBeInTheDocument();
  });

  it("brings a task back when completing it fails", async () => {
    const user = userEvent.setup();
    atStep("clean");
    const late = reviewTask("t1", { title: "File taxes" });
    mockApi({
      ...session,
      ...reviewRoute(weeklyReview({ clean_up: { overdue: taskList(late), snoozed: taskList() } }))
        .route,
      [`POST ${WS}/tasks/t1/complete`]: () =>
        Response.json({ detail: "Task not found." }, { status: 404 }),
    });

    renderSignedIn(<WeeklyReviewView />);
    await user.click(await screen.findByRole("button", { name: "Done: “File taxes”" }));

    expect(await screen.findByText("Task not found.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done: “File taxes”" })).toBeInTheDocument();
  });

  it("plans the week from tasks and your own words, then finishes", async () => {
    const user = userEvent.setup();
    atStep("plan");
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

    renderSignedIn(<WeeklyReviewView />);
    await user.click(await screen.findByRole("button", { name: "Make “Book flights” a priority" }));
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Name the priority.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Your own"), "Go for three runs");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Finish review" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/review?step=done"));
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
    atStep("plan");
    const priorities = ["One", "Two", "Three"].map((title) => ({
      title,
      task_id: null,
      done: false,
    }));
    mockApi({
      ...session,
      ...reviewRoute(weeklyReview({ plan: weekPlan({ priorities }) })).route,
    });

    renderSignedIn(<WeeklyReviewView />);

    expect(await screen.findByLabelText("Your own")).toBeDisabled();
    expect(screen.getByText(/Three is plenty/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove “Two”" }));
    expect(screen.getByLabelText("Your own")).toBeEnabled();
  });

  it("writes an AI summary when asked, once AI is on", async () => {
    const user = userEvent.setup();
    atStep("done");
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

    renderSignedIn(<WeeklyReviewView />);
    expect(
      await screen.findByRole("heading", { name: "Your week is planned" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Rest")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Summarize my week" }));

    expect(await screen.findByText("A steady week")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write it again" })).toBeInTheDocument();
  });

  it("offers no summary with AI off", async () => {
    atStep("done");
    mockApi({
      ...session,
      ...reviewRoute(weeklyReview()).route,
      "GET /api/v1/me/ai/settings": json(aiSettings(false)),
    });

    renderSignedIn(<WeeklyReviewView />);

    expect(
      await screen.findByRole("heading", { name: "Your week is planned" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Summarize my week" })).not.toBeInTheDocument();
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

    renderSignedIn(<WeeklyReviewView />);
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { name: "Look back on your week" }),
    ).toBeInTheDocument();
  });
});
