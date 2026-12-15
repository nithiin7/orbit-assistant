import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { detail, paper, summary, vehicle } from "@/test/garage";
import { renderSignedIn } from "@/test/session";

import { GaragePanel } from "./garage-view";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/garage",
  useSearchParams: () => new URLSearchParams(),
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const GA = `/api/v1/workspaces/${personal.id}/garage`;

afterEach(() => push.mockReset());

describe("GaragePanel", () => {
  it("invites a first vehicle and adds one", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${GA}`]: json({ vehicles: [] }),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${GA}/vehicles`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(detail(), { status: 201 });
      },
    });

    await renderSignedIn(<GaragePanel />);

    expect(
      await screen.findByRole("heading", { name: "Park your first vehicle" }),
    ).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Add vehicle" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Add a vehicle" });

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Enter the make, such as Maruti.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "Make" }), "Maruti");
    await user.type(within(dialog).getByRole("textbox", { name: "Model" }), "Swift");
    await user.type(
      within(dialog).getByRole("textbox", { name: /Registration number/ }),
      "KA 01 AB 1234",
    );
    await user.click(within(dialog).getByRole("button", { name: "Red" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/garage/v1?view=papers"));
    expect(sent).toEqual([
      expect.objectContaining({
        make: "Maruti",
        model: "Swift",
        registration_number: "KA 01 AB 1234",
        colour: "#c81e1e",
        body_style: "hatchback",
      }),
    ]);
  });

  it("shows each vehicle and what needs attention", async () => {
    mockApi({
      ...session,
      [`GET ${GA}`]: json({
        vehicles: [
          summary({
            papers: [
              { paper: paper(), status: "expiring", days_left: 12 },
              { paper: paper({ id: "p2", kind: "puc" }), status: "expired", days_left: -3 },
            ],
            odometer_km: 45_210,
          }),
          summary({
            vehicle: vehicle({
              id: "v2",
              make: "Honda",
              model: "Activa",
              body_style: "scooter",
              registration_number: "",
            }),
          }),
        ],
      }),
    });

    await renderSignedIn(<GaragePanel />);

    expect(await screen.findByText("2 things need attention")).toBeInTheDocument();
    const attention = screen.getByRole("region", { name: "Needs attention" });
    const links = within(attention).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Maruti Swift: Pollution certificate (PUC)Expired 3 days ago",
      "Maruti Swift: Insurance12 days left",
    ]);
    expect(links[0]).toHaveAttribute("href", "/garage/v1?view=papers");

    const swift = screen.getByRole("link", { name: /Maruti Swift.*KA 01 AB 1234/ });
    expect(swift).toHaveAttribute("href", "/garage/v1");
    expect(within(swift).getByRole("progressbar", { name: "Papers in order" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    expect(within(swift).getByText("45,210 km")).toBeInTheDocument();
    expect(within(swift).getByText(/RC · not added/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Honda Activa/ })).toHaveAttribute(
      "href",
      "/garage/v2",
    );
  });

  it("shows sold and archived vehicles under the garage's own", async () => {
    const user = userEvent.setup();
    // The mock sees only the path: the list asked for after the toggle is the archived one.
    let archived = false;
    const sold = summary({ vehicle: vehicle({ id: "v9", make: "Hero", model: "Splendor" }) });
    mockApi({
      ...session,
      [`GET ${GA}`]: () => Response.json({ vehicles: archived ? [sold] : [summary()] }),
    });

    await renderSignedIn(<GaragePanel />);

    const section = await screen.findByRole("region", { name: "Vehicles" });
    archived = true;
    await user.click(within(section).getByRole("button", { name: "Show sold and archived" }));
    const list = await within(section).findByRole("region", { name: "Sold and archived" });
    expect(within(list).getByRole("link", { name: /Hero Splendor/ })).toHaveAttribute(
      "href",
      "/garage/v9",
    );
  });

  it("shows a load error with a retry", async () => {
    mockApi({ ...session, [`GET ${GA}`]: json({ detail: "Nope." }, 500) });
    await renderSignedIn(<GaragePanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
