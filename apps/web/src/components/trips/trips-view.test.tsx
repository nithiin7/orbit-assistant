import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";
import { destination, trip } from "@/test/trips";

import { TripsPanel } from "./trips-view";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/trips",
  useSearchParams: () => new URLSearchParams(),
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const TRIPS = `/api/v1/workspaces/${personal.id}/trips`;

afterEach(() => push.mockReset());

describe("TripsPanel", () => {
  it("invites a first trip and plans one", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${TRIPS}`]: json({ trips: [] }),
      [`POST ${TRIPS}`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(trip({ id: "new", start_on: null, end_on: null }), { status: 201 });
      },
    });

    await renderSignedIn(<TripsPanel />);

    expect(
      await screen.findByRole("heading", { name: "Plan your first trip" }),
    ).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Plan a trip" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Plan a trip" });

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Name the trip.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Lisbon someday");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/trips/new"));
    expect(sent).toEqual([{ name: "Lisbon someday", start_on: null, end_on: null, note: "" }]);
  });

  it("groups trips into coming up, ideas, and past", async () => {
    mockApi({
      ...session,
      [`GET ${TRIPS}`]: json({
        trips: [
          trip({ id: "past", name: "Goa", start_on: "2020-01-01", end_on: "2020-01-05" }),
          trip({ id: "next", name: "Japan", destinations: [destination()] }),
          trip({ id: "idea", name: "Iceland", start_on: null, end_on: null }),
        ],
      }),
    });

    await renderSignedIn(<TripsPanel />);

    const summary = await screen.findByRole("region", { name: "Trips summary" });
    expect(within(summary).getByText("Japan")).toBeInTheDocument();
    const comingUp = screen.getByRole("region", { name: "Coming up" });
    expect(within(comingUp).getByRole("link", { name: /Japan/ })).toHaveAttribute(
      "href",
      "/trips/next",
    );
    expect(within(comingUp).getByText("Kyoto")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Ideas" })).getByText("Still an idea"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Past trips" })).getByText("Goa"),
    ).toBeInTheDocument();
  });

  it("offers a retry when trips don't load", async () => {
    mockApi({ ...session, [`GET ${TRIPS}`]: status(500) });

    await renderSignedIn(<TripsPanel />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
