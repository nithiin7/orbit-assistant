import type { Place, Trip } from "@orbit/contracts";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { chooseOption } from "@/test/controls";
import { renderSignedIn } from "@/test/session";
import { destination, itineraryItem, trip } from "@/test/trips";

import { TripPanel } from "./trip-view";

const push = vi.fn();
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/trips/t1",
  useSearchParams: () => search,
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const WS = `/api/v1/workspaces/${personal.id}`;
const TRIP = `${WS}/trips/t1`;

const kyoto: Place = {
  id: "p2",
  name: "Kyoto",
  locality: "",
  country_code: "JP",
  location: null,
  status: "want_to_visit",
  visited_on: null,
  favorite: false,
  note: "",
  created_at: "2026-11-01T09:00:00Z",
  updated_at: "2026-11-01T09:00:00Z",
};
const tokyo: Place = { ...kyoto, id: "p1", name: "Tokyo" };

function mockTrip(current: () => Trip, extra: Record<string, unknown> = {}) {
  mockApi({
    ...session,
    [`GET ${TRIP}`]: () => Response.json(current()),
    [`GET ${TRIP}/itinerary`]: json({ items: [] }),
    [`GET ${WS}/places/items`]: json({ places: [tokyo, kyoto] }),
    [`GET ${WS}/places/settings`]: json({
      online_maps: false,
      online_maps_allowed: true,
      map_style_url: null,
    }),
    [`GET ${WS}/trips`]: json({ trips: [current()] }),
    ...extra,
  });
}

afterEach(() => {
  push.mockReset();
  search = new URLSearchParams();
});

describe("TripPanel", () => {
  it("adds one of your places as a destination", async () => {
    const user = userEvent.setup();
    let current = trip({
      destinations: [destination({ id: "d1", place_id: "p1", name: "Tokyo" })],
    });
    const sent: unknown[] = [];
    mockTrip(() => current, {
      [`POST ${TRIP}/destinations`]: (request: MockRequest) => {
        sent.push(request.body);
        current = {
          ...current,
          destinations: [...current.destinations, destination({ id: "d2", place_id: "p2" })],
        };
        return Response.json(current, { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(await screen.findByRole("heading", { name: "Japan" })).toBeInTheDocument();
    expect(screen.getByText("Tokyo")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Add destination" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Add a destination" });
    // Places already on the trip aren't offered again.
    await user.click(within(dialog).getByRole("combobox", { name: "Place" }));
    expect(screen.queryByRole("option", { name: /Tokyo/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await chooseOption(user, within(dialog).getByRole("combobox", { name: "Place" }), /Kyoto/);
    await user.click(within(dialog).getByRole("button", { name: "Add" }));

    await vi.waitFor(() => expect(sent).toEqual([{ place_id: "p2" }]));
    expect(await screen.findByText("Kyoto")).toBeInTheDocument();
  });

  it("reorders and removes destinations", async () => {
    const user = userEvent.setup();
    const current = trip({
      destinations: [
        destination({ id: "d1", place_id: "p1", name: "Tokyo" }),
        destination({ id: "d2", place_id: "p2", name: "Kyoto" }),
      ],
    });
    const orders: unknown[] = [];
    const removed: string[] = [];
    mockTrip(() => current, {
      [`PUT ${TRIP}/destinations/order`]: (request: MockRequest) => {
        orders.push(request.body);
        return Response.json(current);
      },
      [`DELETE ${TRIP}/destinations/d1`]: () => {
        removed.push("d1");
        return Response.json(current);
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(await screen.findByRole("button", { name: "Move Tokyo earlier" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move Kyoto earlier" }));
    await vi.waitFor(() => expect(orders).toEqual([{ destination_ids: ["d2", "d1"] }]));

    await user.click(screen.getByRole("button", { name: "Remove Tokyo from this trip" }));
    await vi.waitFor(() => expect(removed).toEqual(["d1"]));
  });

  it("plans the itinerary day by day", async () => {
    search = new URLSearchParams("view=itinerary");
    const user = userEvent.setup();
    let items = [
      itineraryItem({
        id: "i1",
        day: "2099-04-02",
        title: "Fushimi Inari",
        start_time: "09:00:00",
      }),
    ];
    const sent: unknown[] = [];
    mockTrip(() => trip(), {
      [`GET ${TRIP}/itinerary`]: () => Response.json({ items }),
      [`POST ${TRIP}/itinerary`]: (request: MockRequest) => {
        sent.push(request.body);
        const created = itineraryItem({ id: "i2", day: "2099-04-03", title: "Tea ceremony" });
        items = [...items, created];
        return Response.json(created, { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    const dayTwo = await screen.findByRole("region", { name: /Day 2/ });
    expect(within(dayTwo).getByText("Fushimi Inari")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: /Day 1/ })).getByText("Nothing planned yet."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add to day 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Add to the itinerary" });
    await user.type(
      within(dialog).getByRole("textbox", { name: "What’s planned" }),
      "Tea ceremony",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(sent).toEqual([
        {
          day: "2099-04-03",
          title: "Tea ceremony",
          start_time: null,
          end_time: null,
          location: "",
          note: "",
        },
      ]),
    );
    expect(
      await within(screen.getByRole("region", { name: /Day 3/ })).findByText("Tea ceremony"),
    ).toBeInTheDocument();
  });

  it("asks for dates before planning a trip without them", async () => {
    search = new URLSearchParams("view=itinerary");
    mockTrip(() => trip({ start_on: null, end_on: null }));

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(
      await screen.findByText("Set the trip’s dates to plan it day by day."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add to itinerary" })).not.toBeInTheDocument();
  });

  it("deletes the trip after confirming", async () => {
    const user = userEvent.setup();
    const deleted: string[] = [];
    mockTrip(() => trip(), {
      [`DELETE ${TRIP}`]: () => {
        deleted.push("t1");
        return new Response(null, { status: 204 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    await user.click(await screen.findByRole("button", { name: "More for Japan" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Japan?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/trips"));
    expect(deleted).toEqual(["t1"]);
  });
});
