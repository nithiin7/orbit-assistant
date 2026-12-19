import { describe, expect, it } from "vitest";

import { booking, trip } from "@/test/trips";

import {
  applyBookingDraft,
  bookingRequestOf,
  bookingsByDay,
  bookingSchema,
  bookingValues,
  newBookingValues,
  nextBooking,
  tripDatesBetween,
} from "./bookings";

describe("booking form", () => {
  const base = { ...newBookingValues("stay", "2027-04-02"), title: "Ryokan" };

  it("needs the end on or after the start, and an end day before an end time", () => {
    expect(bookingSchema.isValidSync(base)).toBe(true);
    expect(bookingSchema.isValidSync({ ...base, endsOn: "2027-04-01" })).toBe(false);
    expect(bookingSchema.isValidSync({ ...base, endTime: "11:00" })).toBe(false);
    expect(
      bookingSchema.isValidSync({
        ...base,
        startTime: "15:00",
        endsOn: "2027-04-02",
        endTime: "11:00",
      }),
    ).toBe(false);
    expect(
      bookingSchema.isValidSync({
        ...base,
        startTime: "15:00",
        endsOn: "2027-04-05",
        endTime: "11:00",
      }),
    ).toBe(true);
  });

  it("sends empty fields as null and trims text", () => {
    expect(
      bookingRequestOf({ ...base, reference: " ABC123 ", endTime: "11:00", documentId: "" }),
    ).toEqual({
      kind: "stay",
      title: "Ryokan",
      starts_on: "2027-04-02",
      start_time: null,
      ends_on: null,
      // No end day, so no end time.
      end_time: null,
      provider: "",
      reference: "ABC123",
      location: "",
      note: "",
      document_id: null,
    });
  });

  it("round-trips the API's times through the form", () => {
    const values = bookingValues(
      booking({ start_time: "09:05:00", ends_on: "2099-04-01", end_time: "17:40:00" }),
    );
    expect(values).toMatchObject({ startTime: "09:05", endTime: "17:40" });
    expect(bookingRequestOf(values)).toMatchObject({ start_time: "09:05", end_time: "17:40" });
  });
});

describe("bookings by day", () => {
  it("groups by start day and finds the next one", () => {
    const flight = booking({ id: "a", starts_on: "2027-04-01" });
    const stay = booking({ id: "b", kind: "stay", starts_on: "2027-04-01" });
    const tour = booking({ id: "c", kind: "activity", starts_on: "2027-04-03" });
    expect(bookingsByDay([flight, stay, tour]).map((group) => group.day)).toEqual([
      "2027-04-01",
      "2027-04-03",
    ]);
    expect(nextBooking([flight, stay, tour], "2027-04-02")?.id).toBe("c");
    expect(nextBooking([flight], "2027-04-02")).toBeNull();
  });
});

describe("tripDatesBetween", () => {
  it("spans dated trips across their days and puts bookings on their start day", () => {
    const japan = trip({ id: "t1", name: "Japan", start_on: "2027-04-01", end_on: "2027-04-03" });
    const idea = trip({ id: "t2", name: "Iceland", start_on: null, end_on: null });
    const dates = tripDatesBetween(
      [japan, idea],
      [
        {
          trip_name: "Japan",
          booking: booking({ trip_id: "t1", starts_on: "2027-04-01", start_time: "09:00:00" }),
        },
        { trip_name: "Japan", booking: booking({ id: "b2", starts_on: "2027-05-01" }) },
      ],
      "2027-04-02",
      "2027-04-09",
    );
    expect(dates.map(({ kind, start, end, href }) => ({ kind, start, end, href }))).toEqual([
      { kind: "trip", start: "2027-04-01", end: "2027-04-04", href: "/trips/t1" },
    ]);

    const [, flight] = tripDatesBetween(
      [japan],
      [
        {
          trip_name: "Japan",
          booking: booking({ starts_on: "2027-04-01", start_time: "09:00:00" }),
        },
      ],
      "2027-04-01",
      "2027-04-02",
    );
    expect(flight).toMatchObject({
      kind: "booking",
      start: "2027-04-01",
      href: "/trips/t1?view=bookings",
    });
    expect(flight?.title).toMatch(/^Flight .+: AI 302 to Tokyo \(Japan\)$/);
  });
});

describe("applyBookingDraft", () => {
  it("fills the form from a draft and keeps the note and ticket", () => {
    const values = {
      ...newBookingValues("stay", "2099-04-01"),
      note: "Late check-in",
      documentId: "d1",
    };
    expect(
      applyBookingDraft(values, {
        kind: "flight",
        title: "BLR to NRT",
        provider: "ANA",
        reference: "XY7Q2Z",
        starts_on: "2099-04-02",
        start_time: "08:30:00",
        ends_on: null,
        end_time: null,
        location: "",
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
    ).toEqual({
      kind: "flight",
      title: "BLR to NRT",
      startsOn: "2099-04-02",
      startTime: "08:30",
      endsOn: "",
      endTime: "",
      provider: "ANA",
      reference: "XY7Q2Z",
      location: "",
      note: "Late check-in",
      documentId: "d1",
    });
  });
});
