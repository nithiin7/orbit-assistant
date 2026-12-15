import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";
import { destination, trip } from "@/test/trips";

import { TripsWidget } from "./trips-widget";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const TRIPS = `/api/v1/workspaces/${personal.id}/trips`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 3, 1, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TripsWidget", () => {
  it("shows the next trip with its countdown and packing, and the ones after it", async () => {
    mockApi({
      ...session,
      [`GET ${TRIPS}`]: json({
        trips: [
          trip({
            id: "t1",
            name: "Japan",
            start_on: "2027-04-04",
            end_on: "2027-04-10",
            destinations: [destination({ name: "Kyoto" })],
            packing_total: 10,
            packing_packed: 4,
          }),
          trip({ id: "t2", name: "Lisbon", start_on: "2027-06-01", end_on: "2027-06-05" }),
          trip({ id: "t3", name: "Someday", start_on: null, end_on: null }),
        ],
      }),
    });

    await renderSignedIn(<TripsWidget />);

    const next = await screen.findByRole("link", { name: /Japan/ });
    expect(next).toHaveAttribute("href", "/trips/t1");
    expect(within(next).getByText("In 3 days")).toBeInTheDocument();
    expect(within(next).getByText("Kyoto")).toBeInTheDocument();
    expect(within(next).getByRole("meter", { name: "Packed" })).toHaveAttribute(
      "aria-valuenow",
      "4",
    );
    const after = screen.getByRole("list", { name: "After that" });
    expect(within(after).getByText("Lisbon")).toBeInTheDocument();
    expect(screen.queryByText("Someday")).not.toBeInTheDocument();
  });

  it("invites planning a trip when none is ahead", async () => {
    mockApi({ ...session, [`GET ${TRIPS}`]: json({ trips: [] }) });

    await renderSignedIn(<TripsWidget />);

    expect(await screen.findByRole("link", { name: "Plan a trip" })).toHaveAttribute(
      "href",
      "/trips",
    );
  });
});
