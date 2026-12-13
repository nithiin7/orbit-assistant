import type { Activity } from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { ActivityRingsWidget } from "./activity-widget";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const WS = `/api/v1/workspaces/${personal.id}/fitness`;
const TODAY = "2030-01-14";

function activity(overrides: Partial<Activity>): Activity {
  return {
    id: "a1",
    day: TODAY,
    kind: "steps",
    steps: null,
    distance_m: null,
    duration_s: null,
    note: "",
    source: "manual",
    ...overrides,
  };
}

function routes(activities: Activity[], extra: Record<string, () => Response> = {}) {
  return {
    "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
    "GET /api/v1/me": json({ ...ada, timezone: "UTC" }),
    "GET /api/v1/me/avatar": status(204),
    "GET /api/v1/workspaces": json({ workspaces: [personal] }),
    // Goals fall back to 10,000 steps, 30 active minutes, and 8 hours of sleep.
    [`GET ${WS}/profile`]: status(500),
    [`GET ${WS}/activities`]: json({ activities }),
    ...extra,
  };
}

/** The bodies sent to `method path`, oldest first. */
function sent(api: ReturnType<typeof mockApi>, method: string, path: string): unknown[] {
  return api.mock.calls
    .filter(([input, init]) => (init?.method ?? "GET") === method && String(input).endsWith(path))
    .map(([, init]) => (typeof init?.body === "string" ? JSON.parse(init.body) : undefined));
}

beforeEach(() => {
  // Only the clock is faked, so user events still run on real timers. 08:00 is morning in UTC.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T08:00:00Z`));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ActivityRingsWidget", () => {
  it("shows today's rings and asks for last night's sleep in the morning", async () => {
    mockApi(
      routes([
        activity({ id: "a1", steps: 5000 }),
        activity({ id: "a2", kind: "walk", duration_s: 30 * 60 }),
        activity({ id: "a3", day: "2030-01-13", kind: "steps", steps: 12000 }),
      ]),
    );
    await renderSignedIn(<ActivityRingsWidget />);

    expect(
      await screen.findByRole("img", { name: "Active 100%, Steps 50%, Sleep 0%" }),
    ).toBeInTheDocument();
    expect(screen.getByText("How did you sleep? Add last night’s hours.")).toBeInTheDocument();
    expect(screen.getByText("5,000")).toBeInTheDocument();
    expect(screen.getByText("2-day streak of closing a ring")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open activity/ })).toHaveAttribute(
      "href",
      "/health?view=activity",
    );
  });

  it("sets today's steps by changing the latest entry by the difference", async () => {
    const user = userEvent.setup();
    const api = mockApi(
      routes([activity({ id: "late", steps: 3000 }), activity({ id: "early", steps: 1000 })], {
        [`PUT ${WS}/activities/late`]: () => Response.json(activity({ id: "late", steps: 5500 })),
      }),
    );
    await renderSignedIn(<ActivityRingsWidget />);

    await user.click(await screen.findByRole("button", { name: "Update steps" }));
    const field = screen.getByRole("textbox", { name: "Steps today" });
    expect(field).toHaveValue("4000");
    await user.clear(field);
    await user.type(field, "6,500");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent(api, "PUT", "/activities/late")).toEqual([
        {
          day: TODAY,
          kind: "steps",
          steps: 5500,
          distance_m: null,
          duration_s: null,
          note: "",
        },
      ]),
    );
    expect(await screen.findByRole("button", { name: "Update steps" })).toBeInTheDocument();
  });

  it("adds today's first sleep entry in hours", async () => {
    const user = userEvent.setup();
    const api = mockApi(
      routes([], {
        [`POST ${WS}/activities`]: () =>
          Response.json(activity({ id: "s1", kind: "sleep", duration_s: 27000 }), {
            status: 201,
          }),
      }),
    );
    await renderSignedIn(<ActivityRingsWidget />);

    await user.click(await screen.findByRole("button", { name: "Update sleep" }));
    await user.type(screen.getByRole("textbox", { name: "Hours slept" }), "7.5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent(api, "POST", "/activities")).toEqual([
        {
          day: TODAY,
          kind: "sleep",
          steps: null,
          distance_m: null,
          duration_s: 27000,
          note: "",
        },
      ]),
    );
  });

  it("explains, without saving, when earlier entries already pass the new total", async () => {
    const user = userEvent.setup();
    const api = mockApi(
      routes([activity({ id: "late", steps: 3000 }), activity({ id: "early", steps: 4000 })]),
    );
    await renderSignedIn(<ActivityRingsWidget />);

    await user.click(await screen.findByRole("button", { name: "Update steps" }));
    const field = screen.getByRole("textbox", { name: "Steps today" });
    await user.clear(field);
    await user.type(field, "2000");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/Earlier entries today already add up to 4,000 steps/),
    ).toBeInTheDocument();
    expect(sent(api, "PUT", "/activities/late")).toEqual([]);
    expect(sent(api, "POST", "/activities")).toEqual([]);
  });

  it("adds active minutes as a walk in one tap", async () => {
    const user = userEvent.setup();
    const api = mockApi(
      routes([], {
        [`POST ${WS}/activities`]: () =>
          Response.json(activity({ id: "w1", kind: "walk", duration_s: 900 }), { status: 201 }),
      }),
    );
    await renderSignedIn(<ActivityRingsWidget />);

    const group = await screen.findByRole("group", { name: "Add active minutes" });
    await user.click(within(group).getByRole("button", { name: "Add a 15 minute walk" }));

    await waitFor(() =>
      expect(sent(api, "POST", "/activities")).toEqual([
        {
          day: TODAY,
          kind: "walk",
          steps: null,
          distance_m: null,
          duration_s: 900,
          note: "",
        },
      ]),
    );
    expect(await screen.findByText("Added a 15 minute walk.")).toBeInTheDocument();
  });
});
