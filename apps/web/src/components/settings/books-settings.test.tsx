import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { BooksSettings } from "./books-settings";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/settings/books",
  useSearchParams: () => new URLSearchParams(),
}));

const LOOKUP = `/api/v1/workspaces/${personal.id}/books/lookup`;
const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};

describe("BooksSettings", () => {
  it("turns Open Library lookup on, explaining what that shares", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${LOOKUP}`]: json({ enabled: false }),
      [`PUT ${LOOKUP}`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json({ enabled: true });
      },
    });

    await renderSignedIn(<BooksSettings />);

    const toggle = await screen.findByRole("switch", { name: "Look books up at Open Library" });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/Opening For you also sends the author names/)).toBeInTheDocument();
    await user.click(toggle);

    await waitFor(() => expect(sent).toEqual([{ enabled: true }]));
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("explains when the setting can't load", async () => {
    mockApi({
      ...session,
      [`GET ${LOOKUP}`]: () => Response.json({ detail: "Nope" }, { status: 500 }),
    });

    await renderSignedIn(<BooksSettings />);

    expect(await screen.findByText(/Couldn’t load Books settings/)).toBeInTheDocument();
  });
});
