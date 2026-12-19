import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { detail, paper, summary } from "@/test/garage";
import { renderSignedIn } from "@/test/session";

import { VehiclePanel } from "./vehicle-view";

const push = vi.fn();
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/garage/v1",
  useSearchParams: () => search,
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const WS = `/api/v1/workspaces/${personal.id}`;
const VEHICLE = `${WS}/garage/vehicles/v1`;
const dialogData = {
  [`GET ${WS}/finance/accounts`]: json({ accounts: [] }),
  [`GET ${WS}/finance/categories`]: json({ categories: [] }),
  [`GET ${WS}/documents`]: json({ documents: [], total: 0 }),
};

afterEach(() => {
  push.mockReset();
  search = new URLSearchParams();
});

describe("VehiclePanel", () => {
  it("shows the overview with the side rail", async () => {
    mockApi({ ...session, [`GET ${VEHICLE}`]: json(detail()) });

    await renderSignedIn(<VehiclePanel vehicleId="v1" />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Maruti Swift" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Overview" })).toBeInTheDocument();
    const rail = screen.getByRole("navigation", { name: "Vehicle views" });
    expect(within(rail).getByRole("link", { name: /Fuel/ })).toHaveAttribute(
      "href",
      "/garage/v1?view=fuel",
    );
    expect(screen.getByRole("link", { name: "Garage" })).toHaveAttribute("href", "/garage");
  });

  it("logs a fill-up", async () => {
    search = new URLSearchParams("view=fuel");
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      ...dialogData,
      [`GET ${VEHICLE}`]: json(detail()),
      [`POST ${VEHICLE}/fuel`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(detail(), { status: 201 });
      },
    });

    await renderSignedIn(<VehiclePanel vehicleId="v1" />);

    await user.click(await screen.findByRole("button", { name: "Log fill-up" }));
    expect(screen.getByRole("heading", { level: 2, name: "Fuel" })).toBeInTheDocument();
    const dialog = await screen.findByRole("dialog", { name: "Log a fill-up" });
    await user.type(within(dialog).getByRole("textbox", { name: "Filled" }), "32.5");
    await user.type(within(dialog).getByRole("textbox", { name: "Odometer (km)" }), "45210");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual(
      expect.objectContaining({
        quantity_milli: 32_500,
        unit: "litre",
        odometer_km: 45_210,
        full_tank: true,
        cost: null,
        record_in_finance: null,
      }),
    );
  });

  it("renews a paper from the day after it runs out", async () => {
    search = new URLSearchParams("view=papers");
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const insurance = paper();
    mockApi({
      ...session,
      ...dialogData,
      [`GET ${VEHICLE}`]: json(
        detail({
          summary: summary({ papers: [{ paper: insurance, status: "expiring", days_left: 12 }] }),
          papers: [insurance],
        }),
      ),
      [`POST ${VEHICLE}/papers`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(detail(), { status: 201 });
      },
    });

    await renderSignedIn(<VehiclePanel vehicleId="v1" />);

    await user.click(await screen.findByRole("button", { name: "Renew Insurance" }));
    const dialog = await screen.findByRole("dialog", { name: "Renew Insurance" });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual(
      expect.objectContaining({
        kind: "insurance",
        provider: "Acko",
        starts_on: "2031-01-01",
        expires_on: "2031-12-31",
      }),
    );
  });

  it("checks the vehicle and explains its running costs with AI", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["garage"] }),
      [`GET ${VEHICLE}`]: json(detail()),
      [`POST ${WS}/ai/garage/vehicles/v1/check`]: json({
        summary: "Service is due in a month.",
        points: [{ tone: "attention", text: "PUC has expired." }],
        next_steps: ["Renew the PUC"],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
      [`POST ${WS}/ai/garage/vehicles/v1/costs`]: json({
        currency: "INR",
        start: "2026-01-01",
        end: "2026-12-31",
        fuel: 600000,
        service: 450000,
        papers: 1200000,
        total: 2250000,
        distance_km: 800,
        per_km: 2813,
        summary: "Papers were the biggest part.",
        points: [],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
    });

    await renderSignedIn(<VehiclePanel vehicleId="v1" />);

    const check = await screen.findByRole("region", { name: "Vehicle check" });
    await user.click(within(check).getByRole("button", { name: "Check it" }));
    expect(await within(check).findByText("Service is due in a month.")).toBeInTheDocument();
    expect(within(check).getByText("PUC has expired.")).toBeInTheDocument();

    const costs = screen.getByRole("region", { name: "Running costs" });
    await user.click(within(costs).getByRole("button", { name: "Explain my costs" }));
    expect(await within(costs).findByText("Papers were the biggest part.")).toBeInTheDocument();
    expect(within(costs).getByText(/22,500/)).toBeInTheDocument();
  });

  it("turns the maintenance plan items you keep into reminders", async () => {
    const user = userEvent.setup();
    const reminders: unknown[] = [];
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["garage"] }),
      [`GET ${VEHICLE}`]: json(detail()),
      [`POST ${WS}/ai/garage/vehicles/v1/service-plan`]: json({
        items: [
          { title: "Oil change", due_on: "2099-02-01", due_km: 20000, reason: "Every 10,000 km" },
          { title: "New tyres", due_on: "2099-06-01", due_km: null, reason: "" },
        ],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
      [`POST ${WS}/reminders`]: (request: MockRequest) => {
        reminders.push(request.body);
        return Response.json({ id: "r1" }, { status: 201 });
      },
    });

    await renderSignedIn(<VehiclePanel vehicleId="v1" />);

    const check = await screen.findByRole("region", { name: "Vehicle check" });
    await user.click(within(check).getByRole("button", { name: "Plan maintenance" }));
    const dialog = await screen.findByRole("dialog", { name: "Maintenance plan for Maruti Swift" });
    expect(await within(dialog).findByText("Every 10,000 km")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /New tyres/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add 1 reminder" }));

    await vi.waitFor(() => expect(reminders).toHaveLength(1));
    expect(reminders[0]).toEqual({
      title: "Maruti Swift: Oil change",
      description: `Every 10,000 km Or at ${(20000).toLocaleString()} km.`,
      enabled: true,
      start_date: "2099-02-01",
      time_of_day: "09:00",
      timezone: "UTC",
    });
  });

  it("says when the vehicle can't be found", async () => {
    mockApi({ ...session, [`GET ${VEHICLE}`]: json({ detail: "Vehicle not found." }, 404) });
    await renderSignedIn(<VehiclePanel vehicleId="v1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Vehicle not found.");
  });
});
