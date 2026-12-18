import type {
  FinanceAccount,
  Place,
  Trip,
  TripBooking,
  TripExpense,
  TripSpending,
} from "@orbit/contracts";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { chooseOption } from "@/test/controls";
import { renderSignedIn } from "@/test/session";
import {
  booking,
  destination,
  expense,
  itineraryItem,
  packingItem,
  spending,
  trip,
} from "@/test/trips";

import { TripPanel } from "./trip-view";

const push = vi.fn();
let search = new URLSearchParams();

// MapLibre doesn't run in jsdom; the map's label says what it shows.
vi.mock("@/components/places/world-map", () => ({
  WorldMap: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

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
const bank: FinanceAccount = {
  id: "a1",
  workspace_id: personal.id,
  name: "HDFC Savings",
  type: "bank",
  account_class: "asset",
  currency: "INR",
  opening_balance: 0,
  balance: 0,
  notes: "",
  is_default: true,
  archived: false,
  archived_at: null,
  created_at: "2026-11-01T09:00:00Z",
  updated_at: "2026-11-01T09:00:00Z",
};
const ticketDocument = {
  id: "doc1",
  title: "Gracery voucher",
};

function mockTrip(current: () => Trip, extra: Record<string, unknown> = {}) {
  mockApi({
    ...session,
    [`GET ${TRIP}`]: () => Response.json(current()),
    [`GET ${TRIP}/itinerary`]: json({ items: [] }),
    [`GET ${TRIP}/packing`]: json({ items: [] }),
    [`GET ${TRIP}/bookings`]: json({ bookings: [] }),
    [`GET ${WS}/links/trip/t1`]: json({ records: [] }),
    [`GET ${WS}/documents`]: json({
      documents: [{ ...ticketDocument }],
      total: 1,
    }),
    [`GET ${WS}/places/items`]: json({ places: [tokyo, kyoto] }),
    [`GET ${WS}/places/settings`]: json({
      online_maps: false,
      online_maps_allowed: true,
      map_style_url: null,
    }),
    [`GET ${WS}/trips`]: json({ trips: [current()] }),
    [`GET ${TRIP}/spending`]: json(spending()),
    [`GET ${WS}/finance/accounts`]: json({ accounts: [bank], totals: [] }),
    [`GET ${WS}/finance/categories`]: json({ categories: [] }),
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
    const route = screen.getByRole("region", { name: "Destinations" });
    expect(within(route).getByText("Tokyo")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Add destination" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Add a destination" });
    // Places already on the trip aren't offered again.
    await user.click(within(dialog).getByRole("combobox", { name: "Place" }));
    expect(screen.queryByRole("option", { name: /Tokyo/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await chooseOption(user, within(dialog).getByRole("combobox", { name: "Place" }), /Kyoto/);
    await user.click(within(dialog).getByRole("button", { name: "Add" }));

    await vi.waitFor(() => expect(sent).toEqual([{ place_id: "p2" }]));
    expect(await within(route).findByText("Kyoto")).toBeInTheDocument();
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
      within(screen.getByRole("region", { name: /Day 1/ })).queryAllByRole("listitem"),
    ).toEqual([]);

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
  it("starts a packing list from a starter list or by typing", async () => {
    search = new URLSearchParams("view=packing");
    const user = userEvent.setup();
    let items: ReturnType<typeof packingItem>[] = [];
    const bulk: unknown[] = [];
    const added: unknown[] = [];
    mockTrip(() => trip(), {
      [`GET ${TRIP}/packing`]: () => Response.json({ items }),
      [`POST ${TRIP}/packing/bulk`]: (request: MockRequest) => {
        bulk.push(request.body);
        items = [packingItem({ id: "k1", label: "Passport", category: "documents" })];
        return Response.json({ items });
      },
      [`POST ${TRIP}/packing`]: (request: MockRequest) => {
        added.push(request.body);
        const created = packingItem({ id: "k2", label: "t-shirts", quantity: 3 });
        items = [...items, created];
        return Response.json(created, { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    await user.click(await screen.findByRole("button", { name: /Essentials/ }));
    await vi.waitFor(() => expect(bulk).toHaveLength(1));
    expect(bulk[0]).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ label: "Passport or ID", category: "documents" }),
      ]),
    });
    expect(await screen.findByRole("checkbox", { name: /Passport/ })).toBeInTheDocument();

    const clothes = screen.getByRole("region", { name: "Clothes" });
    await user.type(
      within(clothes).getByRole("textbox", { name: "Add to clothes" }),
      "3 t-shirts{Enter}",
    );
    await vi.waitFor(() =>
      expect(added).toEqual([{ label: "t-shirts", category: "clothes", quantity: 3 }]),
    );
    expect(await screen.findByRole("checkbox", { name: /t-shirts/ })).toBeInTheDocument();
  });

  it("ticks things off as they're packed", async () => {
    search = new URLSearchParams("view=packing");
    const user = userEvent.setup();
    const changes: unknown[] = [];
    let socks = packingItem({ id: "k1", label: "Socks", quantity: 5 });
    const charger = packingItem({
      id: "k2",
      label: "Charger",
      category: "electronics",
      packed: true,
    });
    mockTrip(() => trip({ packing_total: 2 }), {
      [`GET ${TRIP}/packing`]: () => Response.json({ items: [socks, charger] }),
      [`PATCH ${TRIP}/packing/k1`]: (request: MockRequest) => {
        changes.push(request.body);
        socks = { ...socks, packed: true };
        return Response.json(socks);
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    const progress = await screen.findByRole("region", { name: "Packing progress" });
    expect(within(progress).getByText("1 of 2 packed")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Charger/ })).toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: /Socks/ }));
    await vi.waitFor(() => expect(changes).toEqual([{ packed: true }]));
    expect(screen.getByRole("checkbox", { name: /Socks/ })).toBeChecked();
  });
  it("adds a booking with its confirmation and ticket", async () => {
    search = new URLSearchParams("view=bookings");
    const user = userEvent.setup();
    let bookings: TripBooking[] = [];
    const sent: unknown[] = [];
    mockTrip(() => trip(), {
      [`GET ${TRIP}/bookings`]: () => Response.json({ bookings }),
      [`POST ${TRIP}/bookings`]: (request: MockRequest) => {
        sent.push(request.body);
        const created = booking({
          id: "b1",
          kind: "stay",
          title: "Hotel Gracery",
          start_time: "15:00:00",
          reference: "ABC123",
          document_id: "doc1",
        });
        bookings = [created];
        return Response.json(created, { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(await screen.findByText("Keep every booking in one place")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add a booking: Stay" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a booking" });
    await user.type(within(dialog).getByRole("textbox", { name: "What it is" }), "Hotel Gracery");
    await user.type(within(dialog).getByLabelText(/^Check-in at/), "15:00");
    await user.type(within(dialog).getByRole("textbox", { name: /Confirmation code/ }), "ABC123");
    await chooseOption(
      user,
      within(dialog).getByRole("combobox", { name: "Ticket or voucher in Documents" }),
      "Gracery voucher",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(sent).toEqual([
        {
          kind: "stay",
          title: "Hotel Gracery",
          starts_on: "2099-04-01",
          start_time: "15:00",
          ends_on: null,
          end_time: null,
          provider: "",
          reference: "ABC123",
          location: "",
          note: "",
          document_id: "doc1",
        },
      ]),
    );
    const day = await screen.findByRole("region", { name: /Day 1/ });
    expect(within(day).getByText("Hotel Gracery")).toBeInTheDocument();
    expect(within(day).getByText("ABC123")).toBeInTheDocument();
    expect(within(day).getByRole("link", { name: /Open the ticket/ })).toHaveAttribute(
      "href",
      "/documents?document=doc1",
    );
  });

  it("deletes a booking after confirming", async () => {
    search = new URLSearchParams("view=bookings");
    const user = userEvent.setup();
    const deleted: string[] = [];
    mockTrip(() => trip(), {
      [`GET ${TRIP}/bookings`]: json({ bookings: [booking({ starts_on: "2099-03-31" })] }),
      [`DELETE ${TRIP}/bookings/b1`]: () => {
        deleted.push("b1");
        return new Response(null, { status: 204 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    // The night before the trip.
    expect(await screen.findByText("Before the trip")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More for AI 302 to Tokyo" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete AI 302 to Tokyo?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(deleted).toEqual(["b1"]));
  });

  it("shows the next booking on the overview and bookings on their itinerary day", async () => {
    const list = [booking({ start_time: "09:00:00" })];
    mockTrip(() => trip({ booking_count: 1 }), {
      [`GET ${TRIP}/bookings`]: json({ bookings: list }),
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    const card = await screen.findByRole("region", { name: "Bookings" });
    expect(await within(card).findByText("AI 302 to Tokyo")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Bookings/ })).toHaveTextContent("1");
  });

  it("records an expense against the budget", async () => {
    search = new URLSearchParams("view=budget");
    const user = userEvent.setup();
    let current = spending({ budget: 50_000_00, budget_currency: "INR" });
    const sent: unknown[] = [];
    mockTrip(() => trip({ budget: 50_000_00, budget_currency: "INR" }), {
      [`GET ${TRIP}/spending`]: () => Response.json(current),
      [`POST ${TRIP}/spending`]: (request: MockRequest) => {
        sent.push(request.body);
        current = {
          ...current,
          totals: [{ currency: "INR", spent: 4_500_00 }],
          categories: [{ category_id: null, name: null, spent: 4_500_00 }],
          expenses: [expense()],
        };
        return Response.json(current, { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(await screen.findByText("Track what the trip costs")).toBeInTheDocument();
    expect(screen.getByText(/₹50,000\.00 left/)).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Record expense" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Record an expense" });
    await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Ramen");
    await user.type(within(dialog).getByRole("textbox", { name: /Amount/ }), "4500");
    await user.click(within(dialog).getByRole("button", { name: "Record" }));

    await vi.waitFor(() =>
      expect(sent).toEqual([
        {
          account_id: "a1",
          amount: 4_500_00,
          occurred_on: "2099-04-01",
          description: "Ramen",
          category_id: null,
          notes: "",
        },
      ]),
    );
    expect(await screen.findByText(/₹45,500\.00 left/)).toBeInTheDocument();
    const list = screen.getByRole("region", { name: "Expenses" });
    expect(within(list).getByText("Ramen")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Budget spent" })).toHaveAttribute(
      "aria-valuenow",
      "9",
    );
  });

  it("adds expenses from Finance and removes one", async () => {
    search = new URLSearchParams("view=budget");
    const user = userEvent.setup();
    const taxi = expense({ transaction_id: "x2", description: "Airport taxi", amount: 1_000_00 });
    const ramen = expense();
    let linked: TripExpense[] = [];
    const summary = (): TripSpending =>
      spending({
        totals: linked.length
          ? [{ currency: "INR", spent: linked.reduce((sum, item) => sum + item.amount, 0) }]
          : [],
        expenses: linked,
      });
    const added: unknown[] = [];
    mockTrip(() => trip(), {
      [`GET ${TRIP}/spending`]: () => Response.json(summary()),
      [`GET ${TRIP}/spending/suggestions`]: () =>
        Response.json({ expenses: [ramen, taxi].filter((item) => !linked.includes(item)) }),
      [`POST ${TRIP}/spending/expenses`]: (request: MockRequest) => {
        added.push(request.body);
        linked = [ramen];
        return Response.json(summary());
      },
      [`DELETE ${TRIP}/spending/x1`]: () => {
        linked = [];
        return Response.json(summary());
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    await user.click(await screen.findByRole("button", { name: "Add from Finance" }));
    const dialog = await screen.findByRole("dialog", { name: "Add from Finance" });
    await user.click(await within(dialog).findByRole("checkbox", { name: /Ramen/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add 1" }));

    await vi.waitFor(() => expect(added).toEqual([{ transaction_ids: ["x1"] }]));
    const list = await screen.findByRole("region", { name: "Expenses" });
    expect(within(list).getByText("Ramen")).toBeInTheDocument();
    expect(screen.getByText("₹4,500.00 spent")).toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: "More for Ramen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove from trip" }));
    expect(await screen.findByText("Track what the trip costs")).toBeInTheDocument();
  });

  it("draws the route on a map once destinations have a position", async () => {
    const located = { latitude: 35.0, longitude: 135.7 };
    mockTrip(() =>
      trip({
        destinations: [
          destination({ id: "d1", name: "Tokyo", location: located }),
          destination({ id: "d2", name: "Kyoto", location: located }),
        ],
      }),
    );

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(
      await screen.findByRole("img", { name: "Map of the route: Tokyo, then Kyoto" }),
    ).toBeInTheDocument();
  });

  it("adds the packing ideas you keep from AI", async () => {
    search = new URLSearchParams("view=packing");
    const user = userEvent.setup();
    let items = [packingItem({ id: "k1", label: "Passport", category: "documents" })];
    const bulk: unknown[] = [];
    mockTrip(() => trip(), {
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["trips"] }),
      [`GET ${TRIP}/packing`]: () => Response.json({ items }),
      [`POST ${WS}/ai/trips/t1/packing`]: json({
        items: [
          { label: "Rain jacket", category: "clothes", quantity: 1, reason: "April showers." },
          { label: "Socks", category: "clothes", quantity: 5, reason: "" },
        ],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
      [`POST ${TRIP}/packing/bulk`]: (request: MockRequest) => {
        bulk.push(request.body);
        items = [...items, packingItem({ id: "k2", label: "Rain jacket", category: "clothes" })];
        return Response.json({ items });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    await user.click(await screen.findByRole("button", { name: "Suggest with AI" }));
    const dialog = await screen.findByRole("dialog", { name: "Packing ideas" });
    expect(await within(dialog).findByText("April showers.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /Socks/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add 1" }));

    await vi.waitFor(() =>
      expect(bulk).toEqual([
        { items: [{ label: "Rain jacket", category: "clothes", quantity: 1 }] },
      ]),
    );
    expect(await screen.findByRole("checkbox", { name: /Rain jacket/ })).toBeInTheDocument();
  });

  it("offers AI packing ideas only when AI may read Trips", async () => {
    search = new URLSearchParams("view=packing");
    mockTrip(() => trip(), {
      "GET /api/v1/me/ai/settings": json(aiSettings(true)),
      [`GET ${TRIP}/packing`]: json({ items: [packingItem()] }),
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    expect(await screen.findByRole("button", { name: "List tools" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest with AI" })).not.toBeInTheDocument();
  });
  it("adds the itinerary ideas you keep from AI", async () => {
    const user = userEvent.setup();
    const added: unknown[] = [];
    let asked: unknown = null;
    mockTrip(() => trip(), {
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["trips"] }),
      [`POST ${WS}/ai/trips/t1/itinerary`]: (request: MockRequest) => {
        asked = request.body;
        return Response.json({
          items: [
            {
              day: "2099-04-01",
              start_time: "09:00:00",
              end_time: "11:00:00",
              title: "Fushimi Inari",
              location: "Kyoto",
              note: "Go early.",
            },
            {
              day: "2099-04-02",
              start_time: null,
              end_time: null,
              title: "Nishiki Market",
              location: "",
              note: "",
            },
          ],
          provider_name: "Local",
          model: "llama3",
          processing: "local",
        });
      },
      [`POST ${TRIP}/itinerary`]: (request: MockRequest) => {
        added.push(request.body);
        return Response.json(itineraryItem({ id: "i1" }), { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    await user.click(await screen.findByRole("button", { name: /^More for / }));
    await user.click(await screen.findByRole("menuitem", { name: "Plan with AI" }));
    const dialog = await screen.findByRole("dialog", { name: "Plan with AI" });
    await user.click(within(dialog).getByRole("radio", { name: /Relaxed/ }));
    await user.type(within(dialog).getByRole("textbox", { name: /What matters/ }), "Food");
    await user.click(within(dialog).getByRole("button", { name: "Suggest a plan" }));

    expect(await within(dialog).findByText("Kyoto · Go early.")).toBeInTheDocument();
    expect(asked).toEqual({ pace: "relaxed", focus: "Food" });
    await user.click(within(dialog).getByRole("checkbox", { name: /Nishiki Market/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add 1" }));

    await vi.waitFor(() =>
      expect(added).toEqual([
        {
          day: "2099-04-01",
          title: "Fushimi Inari",
          start_time: "09:00:00",
          end_time: "11:00:00",
          location: "Kyoto",
          note: "Go early.",
        },
      ]),
    );
  });

  it("checks the trip with AI on the overview", async () => {
    const user = userEvent.setup();
    mockTrip(() => trip(), {
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["trips"] }),
      [`POST ${WS}/ai/trips/t1/brief`]: json({
        summary: "Flights are booked; two nights still need a stay.",
        points: [
          { tone: "good", text: "Flights booked." },
          { tone: "attention", text: "No stay for 2 nights." },
        ],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    const card = await screen.findByRole("region", { name: "Trip check" });
    await user.click(within(card).getByRole("button", { name: "Check my trip" }));
    expect(
      await within(card).findByText("Flights are booked; two nights still need a stay."),
    ).toBeInTheDocument();
    expect(within(card).getByText("No stay for 2 nights.")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Write a recap" })).not.toBeInTheDocument();
  });

  it("writes a recap of a past trip and keeps it as a note", async () => {
    const user = userEvent.setup();
    const notes: unknown[] = [];
    const past = () => trip({ start_on: "2020-04-01", end_on: "2020-04-03" });
    mockTrip(past, {
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["trips"] }),
      [`POST ${WS}/ai/trips/t1/recap`]: json({
        title: "Japan: recap",
        markdown: "## Highlights\n\nTemples and ramen.",
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
      [`POST ${WS}/notes`]: (request: MockRequest) => {
        notes.push(request.body);
        return Response.json({ id: "n1" }, { status: 201 });
      },
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    const card = await screen.findByRole("region", { name: "Look back" });
    expect(screen.queryByRole("menuitem", { name: "Plan with AI" })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Write a recap" }));
    const dialog = await screen.findByRole("dialog", { name: "Trip recap" });
    await user.click(within(dialog).getByRole("button", { name: "Write recap" }));
    expect(await within(dialog).findByText("Temples and ramen.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save as note" }));

    await vi.waitFor(() => expect(notes).toHaveLength(1));
    expect(notes[0]).toMatchObject({ title: "Japan: recap", note_type: "note" });
  });

  it("fills a new booking from a pasted confirmation", async () => {
    search = new URLSearchParams("view=bookings");
    const user = userEvent.setup();
    mockTrip(() => trip(), {
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["trips"] }),
      [`POST ${WS}/ai/trips/t1/booking-draft`]: json({
        kind: "flight",
        title: "BLR to NRT",
        provider: "ANA",
        reference: "XY7Q2Z",
        starts_on: "2099-04-01",
        start_time: "08:30:00",
        ends_on: null,
        end_time: null,
        location: "Kempegowda Airport",
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
    });

    await renderSignedIn(<TripPanel tripId="t1" />);

    await user.click(await screen.findByRole("button", { name: "Add booking" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a booking" });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Paste a confirmation" }),
      "Your ANA booking XY7Q2Z",
    );
    await user.click(within(dialog).getByRole("button", { name: "Fill in with AI" }));

    await vi.waitFor(() =>
      expect(within(dialog).getByRole("textbox", { name: "What it is" })).toHaveValue("BLR to NRT"),
    );
    expect(within(dialog).getByRole("textbox", { name: /Confirmation code/ })).toHaveValue(
      "XY7Q2Z",
    );
  });
});
