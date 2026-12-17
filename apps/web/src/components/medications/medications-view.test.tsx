import type {
  Medication,
  MedicationDay,
  MedicationDose,
  MedicationSlot,
  MedicationSummary,
} from "@orbit/contracts";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { renderSignedIn } from "@/test/session";

import { MedicationsView } from "./medications-view";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/health",
  useSearchParams: () => new URLSearchParams("view=medications"),
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const MA = `/api/v1/workspaces/${personal.id}/medications`;
const AI = `/api/v1/workspaces/${personal.id}/ai/medications`;
const healthAi = json({ ...aiSettings(true), modules: ["health"] });
const provenance = { provider_name: "Local", model: "llama3", processing: "local" as const };
const TODAY = "2026-03-04";

function medication(fields: Partial<Medication> = {}): Medication {
  return {
    id: "m1",
    name: "Metformin",
    strength: "500 mg",
    unit: "tablet",
    dose_milli: 1000,
    instructions: "after food",
    notes: "",
    kind: "scheduled",
    times: ["08:00:00", "20:00:00"],
    weekdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    max_per_day: null,
    start_on: "2026-01-01",
    end_on: null,
    stock_milli: null,
    refill_days: 7,
    reminders: true,
    show_name: false,
    timezone: "UTC",
    archived_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...fields,
  };
}

function summary(
  fields: Partial<Medication> = {},
  extra: Partial<MedicationSummary> = {},
): MedicationSummary {
  return {
    medication: medication(fields),
    active: true,
    days_left: null,
    low_stock: false,
    next_dose_at: null,
    taken_today: 0,
    ...extra,
  };
}

function dose(fields: Partial<MedicationDose> = {}): MedicationDose {
  return {
    id: "d1",
    medication_id: "m1",
    status: "taken",
    scheduled_on: TODAY,
    scheduled_time: "08:00:00",
    taken_at: `${TODAY}T08:05:00Z`,
    amount_milli: 1000,
    note: "",
    created_at: `${TODAY}T08:05:00Z`,
    ...fields,
  };
}

function slot(fields: Partial<MedicationSlot> = {}): MedicationSlot {
  return {
    medication_id: "m1",
    scheduled_on: TODAY,
    scheduled_time: "08:00:00",
    at: `${TODAY}T08:00:00Z`,
    status: "due",
    dose: null,
    ...fields,
  };
}

function day(fields: Partial<MedicationDay> = {}): MedicationDay {
  return { date: TODAY, slots: [], as_needed: [], extra_doses: [], ...fields };
}

function render() {
  return renderSignedIn(
    <MedicationsView workspaceId={personal.id} today={TODAY} timeZone="Asia/Kolkata" />,
  );
}

describe("MedicationsView", () => {
  it("invites a first medication and adds one", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(day()),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${MA}`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(summary(), { status: 201 });
      },
    });

    await render();

    expect(
      await screen.findByText("No medications yet. Add one to see its doses here."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add your first medication" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a medication" });

    await user.click(within(dialog).getByRole("button", { name: "Add medication" }));
    expect(await within(dialog).findByText("Name the medication.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Metformin");
    await user.type(within(dialog).getByRole("textbox", { name: /Strength/ }), "500 mg");
    await user.click(within(dialog).getByRole("button", { name: "Add a time" }));
    await user.click(within(dialog).getByRole("button", { name: "Sat" }));
    await user.click(within(dialog).getByRole("switch", { name: "Track how many I have" }));
    await user.type(within(dialog).getByRole("textbox", { name: "On hand" }), "30");
    await user.click(within(dialog).getByRole("button", { name: "Add medication" }));

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual(
      expect.objectContaining({
        name: "Metformin",
        strength: "500 mg",
        unit: "tablet",
        dose_milli: 1000,
        kind: "scheduled",
        times: ["08:00", "20:00"],
        weekdays: ["mon", "tue", "wed", "thu", "fri", "sun"],
        max_per_day: null,
        start_on: TODAY,
        end_on: null,
        stock_milli: 30_000,
        refill_days: 7,
        reminders: true,
        show_name: false,
        timezone: "Asia/Kolkata",
      }),
    );
  });

  it("logs, skips, and undoes the day's doses", async () => {
    const user = userEvent.setup();
    const logged: unknown[] = [];
    const undone: string[] = [];
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(
        day({
          slots: [
            slot({ status: "taken", dose: dose() }),
            slot({ scheduled_time: "20:00:00", at: `${TODAY}T20:00:00Z`, status: "upcoming" }),
          ],
        }),
      ),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${MA}/m1/doses`]: (request: MockRequest) => {
        logged.push(request.body);
        return Response.json(dose({ scheduled_time: "20:00:00" }), { status: 201 });
      },
      [`DELETE ${MA}/m1/doses/d1`]: (request: MockRequest) => {
        undone.push(request.path);
        return new Response(null, { status: 204 });
      },
    });

    await render();

    const doses = await screen.findByRole("region", { name: "Today’s doses" });
    expect(
      await within(doses).findByRole("button", { name: "Undo Metformin 500 mg at 08:00" }),
    ).toBeInTheDocument();
    expect(within(doses).getAllByText("Metformin 500 mg")).toHaveLength(2);

    await user.click(within(doses).getByRole("button", { name: "Took Metformin 500 mg at 20:00" }));
    await vi.waitFor(() => expect(logged).toHaveLength(1));
    expect(logged[0]).toEqual({
      status: "taken",
      scheduled_on: TODAY,
      scheduled_time: "20:00:00",
      taken_at: null,
      amount_milli: null,
      note: "",
    });

    await user.click(within(doses).getByRole("button", { name: "Skip Metformin 500 mg at 20:00" }));
    await vi.waitFor(() => expect(logged).toHaveLength(2));
    expect(logged[1]).toEqual(expect.objectContaining({ status: "skipped" }));

    await user.click(within(doses).getByRole("button", { name: "Undo Metformin 500 mg at 08:00" }));
    await vi.waitFor(() => expect(undone).toHaveLength(1));
  });

  it("logs a dose off the schedule and shows it as an extra", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T15:00:00Z`) });
    const logged: unknown[] = [];
    const undone: string[] = [];
    let extras: MedicationDose[] = [];
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: () =>
        Response.json(
          day({
            slots: [
              slot({ status: "taken", dose: dose() }),
              slot({ scheduled_time: "20:00:00", at: `${TODAY}T20:00:00Z`, status: "upcoming" }),
            ],
            extra_doses: extras,
          }),
        ),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${MA}/m1/doses`]: (request: MockRequest) => {
        logged.push(request.body);
        const extra = dose({
          id: "x1",
          scheduled_on: null,
          scheduled_time: null,
          taken_at: `${TODAY}T14:00:00Z`,
        });
        extras = [extra];
        return Response.json(extra, { status: 201 });
      },
      [`DELETE ${MA}/m1/doses/x1`]: (request: MockRequest) => {
        undone.push(request.path);
        extras = [];
        return new Response(null, { status: 204 });
      },
    });

    try {
      await render();
      expect(
        await screen.findByRole("heading", { name: "Next: Metformin 500 mg at 20:00" }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Log a dose" }));
      const dialog = await screen.findByRole("dialog", { name: "Log a dose" });
      // The open evening dose is the likely one; this time it's an extra.
      expect(within(dialog).getByRole("radio", { name: /20:00 dose/ })).toBeChecked();
      await user.click(within(dialog).getByRole("radio", { name: /An extra dose/ }));
      const time = within(dialog).getByLabelText("Taken at");
      await user.clear(time);
      await user.type(time, "16:00");
      await user.click(within(dialog).getByRole("button", { name: "Log dose" }));
      expect(await within(dialog).findByText("Choose a time that has passed.")).toBeInTheDocument();
      await user.clear(time);
      await user.type(time, "14:00");
      await user.click(within(dialog).getByRole("button", { name: "Log dose" }));
      await vi.waitFor(() => expect(logged).toHaveLength(1));
      expect(logged[0]).toEqual({
        status: "taken",
        scheduled_on: null,
        scheduled_time: null,
        taken_at: `${TODAY}T14:00:00.000Z`,
        amount_milli: null,
        note: "",
      });

      const doses = screen.getByRole("region", { name: "Today’s doses" });
      await user.click(
        await within(doses).findByRole("button", {
          name: "Undo the extra Metformin 500 mg at 14:00",
        }),
      );
      await vi.waitFor(() => expect(undone).toHaveLength(1));
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a later dose early from the log dialog", async () => {
    const user = userEvent.setup();
    const logged: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(
        day({
          date: "2026-03-03",
          slots: [slot({ scheduled_on: "2026-03-03", status: "missed" })],
        }),
      ),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${MA}/m1/doses`]: (request: MockRequest) => {
        logged.push(request.body);
        return Response.json(dose(), { status: 201 });
      },
    });

    await render();
    await user.click(await screen.findByRole("button", { name: "Previous day" }));
    await user.click(await screen.findByRole("button", { name: "Log a dose" }));
    const dialog = await screen.findByRole("dialog", { name: "Log a dose" });
    expect(within(dialog).getByRole("radio", { name: /08:00 dose/ })).toBeChecked();
    expect(within(dialog).getByLabelText("Taken at")).toHaveValue("08:00");
    await user.click(within(dialog).getByRole("button", { name: "Log dose" }));
    await vi.waitFor(() => expect(logged).toHaveLength(1));
    expect(logged[0]).toEqual(
      expect.objectContaining({
        scheduled_on: "2026-03-03",
        scheduled_time: "08:00:00",
        taken_at: "2026-03-03T08:00:00.000Z",
      }),
    );
  });

  it("fills in a new medication from plain words with AI", async () => {
    const user = userEvent.setup();
    const drafts: unknown[] = [];
    const added: unknown[] = [];
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": healthAi,
      [`GET ${MA}`]: json({ medications: [] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(day()),
      [`POST ${AI}/draft`]: (request: MockRequest) => {
        drafts.push(request.body);
        return Response.json({
          name: "Metformin",
          strength: "500 mg",
          unit: "tablet",
          dose_milli: 1000,
          kind: "scheduled",
          times: ["08:00:00", "20:00:00"],
          weekdays: [],
          max_per_day: null,
          stock_milli: 60000,
          instructions: "after food",
          end_on: null,
          ...provenance,
        });
      },
      [`POST ${MA}`]: (request: MockRequest) => {
        added.push(request.body);
        return Response.json(summary(), { status: 201 });
      },
    });

    await render();
    await user.click(await screen.findByRole("button", { name: "Add your first medication" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a medication" });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Describe it" }),
      "Metformin 500mg twice a day after food, 60 tablets",
    );
    await user.click(within(dialog).getByRole("button", { name: "Fill in with AI" }));
    expect(await within(dialog).findByText(/Filled in by Local/)).toBeInTheDocument();
    expect(drafts[0]).toEqual({
      text: "Metformin 500mg twice a day after food, 60 tablets",
      today: TODAY,
    });
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("Metformin");
    expect(within(dialog).getByRole("textbox", { name: "On hand" })).toHaveValue("60");

    await user.click(within(dialog).getByRole("button", { name: "Add medication" }));
    await vi.waitFor(() => expect(added).toHaveLength(1));
    expect(added[0]).toEqual(
      expect.objectContaining({
        name: "Metformin",
        strength: "500 mg",
        times: ["08:00", "20:00"],
        stock_milli: 60000,
        instructions: "after food",
      }),
    );
  });

  it("reviews the last 30 days with AI", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": healthAi,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({
        days: [{ date: TODAY, scheduled: 2, taken: 1, skipped: 0, missed: 1 }],
        doses: [],
      }),
      [`GET ${MA}/day`]: json(day()),
      [`POST ${AI}/review`]: json({
        start: "2026-02-03",
        end: TODAY,
        summary: "You take your morning dose reliably.",
        points: [
          { tone: "good", text: "Mornings are steady." },
          { tone: "attention", text: "Evenings slip on weekends." },
        ],
        ...provenance,
      }),
    });

    await render();
    const history = await screen.findByRole("region", { name: "Last 30 days" });
    await user.click(within(history).getByRole("button", { name: "Review with AI" }));
    const review = await within(history).findByRole("region", { name: "AI review" });
    expect(within(review).getByText("You take your morning dose reliably.")).toBeInTheDocument();
    expect(within(review).getByText(/Worth a look:/)).toBeInTheDocument();
    await user.click(within(review).getByRole("button", { name: "Close the review" }));
    expect(within(history).queryByRole("region", { name: "AI review" })).not.toBeInTheDocument();
  });

  it("writes a visit summary and keeps it as a note", async () => {
    const user = userEvent.setup();
    const asked: unknown[] = [];
    const notes: unknown[] = [];
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": healthAi,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(day()),
      [`POST ${AI}/visit-summary`]: (request: MockRequest) => {
        asked.push(request.body);
        return Response.json({
          start: "2026-02-03",
          end: TODAY,
          title: "Medications for Dr. Rao",
          markdown: "## Current medications\n\n- Metformin 500 mg",
          ...provenance,
        });
      },
      [`POST /api/v1/workspaces/${personal.id}/notes`]: (request: MockRequest) => {
        notes.push(request.body);
        return Response.json({ id: "n1", title: "Medications for Dr. Rao" }, { status: 201 });
      },
    });

    await render();
    await user.click(await screen.findByRole("button", { name: "Visit summary" }));
    const dialog = await screen.findByRole("dialog", { name: "Summary for an appointment" });
    await user.type(
      within(dialog).getByRole("textbox", { name: /Things to mention/ }),
      "Dizzy mornings",
    );
    await user.click(within(dialog).getByRole("button", { name: "Write summary" }));
    expect(await within(dialog).findByText("Medications for Dr. Rao")).toBeInTheDocument();
    expect(asked[0]).toEqual({ days: 30, focus: "Dizzy mornings" });

    await user.click(within(dialog).getByRole("button", { name: "Save as note" }));
    await vi.waitFor(() => expect(notes).toHaveLength(1));
    expect(notes[0]).toEqual(
      expect.objectContaining({ title: "Medications for Dr. Rao", note_type: "note" }),
    );
    expect(JSON.stringify(notes[0])).toContain("Current medications");
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(push).toHaveBeenCalledWith("/notes?note=n1");
  });

  it("logs as-needed doses against their daily guide", async () => {
    const user = userEvent.setup();
    const logged: unknown[] = [];
    const paracetamol = summary({
      id: "m2",
      name: "Paracetamol",
      strength: "",
      kind: "as_needed",
      times: [],
      weekdays: [],
      max_per_day: 2,
    });
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [paracetamol] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(
        day({
          as_needed: [
            {
              summary: paracetamol,
              doses: [dose({ id: "d2", medication_id: "m2", scheduled_on: null })],
            },
          ],
        }),
      ),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${MA}/m2/doses`]: (request: MockRequest) => {
        logged.push(request.body);
        return Response.json(dose({ id: "d3", medication_id: "m2" }), { status: 201 });
      },
    });

    await render();

    expect(await screen.findByText(/As needed: 1 dose of up to 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Log a dose of Paracetamol" }));
    await vi.waitFor(() => expect(logged).toHaveLength(1));
    expect(logged[0]).toEqual(
      expect.objectContaining({ status: "taken", scheduled_on: null, scheduled_time: null }),
    );
    expect(screen.getByText("As needed, up to 2 a day", { exact: false })).toBeInTheDocument();
  });

  it("flags low stock and refills", async () => {
    const user = userEvent.setup();
    const refills: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${MA}`]: json({
        medications: [summary({ stock_milli: 4000 }, { days_left: 2, low_stock: true })],
      }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(day()),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`POST ${MA}/m1/refill`]: (request: MockRequest) => {
        refills.push(request.body);
        return Response.json(summary({ stock_milli: 34_000 }, { days_left: 17 }));
      },
    });

    await render();

    expect(await screen.findByText("Refill soon")).toBeInTheDocument();
    expect(screen.getByText("4 tablets left, about 2 days")).toBeInTheDocument();
    expect(screen.getByText("Daily at 08:00 and 20:00", { exact: false })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More actions for Metformin 500 mg" }));
    await user.click(screen.getByRole("menuitem", { name: "Refill" }));
    const dialog = await screen.findByRole("dialog", { name: "Refill Metformin 500 mg" });
    await user.type(within(dialog).getByRole("textbox", { name: "Adding" }), "30");
    await user.click(within(dialog).getByRole("button", { name: "Add to stock" }));

    await vi.waitFor(() => expect(refills).toEqual([{ amount_milli: 30_000 }]));
  });

  it("shows the last 30 days of adherence", async () => {
    const days = Array.from({ length: 30 }, (_, index) => {
      const date = `2026-02-${String(index + 3).padStart(2, "0")}`;
      return { date, scheduled: 2, taken: 2, skipped: 0, missed: 0 };
    });
    days[27] = { date: "2026-03-02", scheduled: 2, taken: 1, skipped: 0, missed: 1 };
    days[28] = { date: "2026-03-03", scheduled: 2, taken: 2, skipped: 0, missed: 0 };
    days[29] = { date: TODAY, scheduled: 2, taken: 1, skipped: 0, missed: 0 };
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({ days, doses: [] }),
      [`GET ${MA}/day`]: json(day()),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
    });

    await render();

    const history = await screen.findByRole("region", { name: "Last 30 days" });
    // 58 taken of 59 known: today's second dose is still to come.
    expect(await within(history).findByText("98%")).toBeInTheDocument();
    // One day in a row (yesterday) and one missed dose (the day before).
    expect(within(history).getAllByText("1", { selector: "dd" })).toHaveLength(2);
    const cells = within(history).getByRole("list", { name: "Doses per day" });
    expect(within(cells).getAllByRole("listitem")).toHaveLength(30);
    expect(within(cells).getByText(/Missed a dose, 1 of 2 taken/)).toBeInTheDocument();
    expect(within(cells).getByText(/Doses still to come, 1 of 2 taken/)).toBeInTheDocument();
  });

  it("asks before deleting a medication", async () => {
    const user = userEvent.setup();
    const deleted: string[] = [];
    mockApi({
      ...session,
      [`GET ${MA}`]: json({ medications: [summary()] }),
      [`GET ${MA}/history`]: json({ days: [], doses: [] }),
      [`GET ${MA}/day`]: json(day()),
      [`GET /api/v1/workspaces/${personal.id}/reminders`]: json({ reminders: [] }),
      [`DELETE ${MA}/m1`]: (request: MockRequest) => {
        deleted.push(request.path);
        return new Response(null, { status: 204 });
      },
    });

    await render();

    await user.click(
      await screen.findByRole("button", { name: "More actions for Metformin 500 mg" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Metformin 500 mg?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(deleted).toHaveLength(1));
  });
});
