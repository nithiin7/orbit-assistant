import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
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

  it("says when the vehicle can't be found", async () => {
    mockApi({ ...session, [`GET ${VEHICLE}`]: json({ detail: "Vehicle not found." }, 404) });
    await renderSignedIn(<VehiclePanel vehicleId="v1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Vehicle not found.");
  });
});
