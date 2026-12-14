import type { CurrentVehiclePaper, Vehicle, VehiclePaper, VehicleSummary } from "@orbit/contracts";
import { describe, expect, it } from "vitest";

import {
  attentionItems,
  daysLeftText,
  formatMileage,
  formatPlate,
  formatQuantity,
  fuelRequestOf,
  garageHref,
  maskIdentifier,
  missingPapers,
  newFuelValues,
  newPaperValues,
  newVehicleValues,
  paperRequestOf,
  paperSchema,
  parseKm,
  parseQuantity,
  parseVehicleView,
  readiness,
  renewalValues,
  unitForFuel,
  vehicleDatesBetween,
  vehicleRequestOf,
  vehicleSchema,
  withoutCreateOnly,
} from "./garage";

const vehicle: Vehicle = {
  id: "v1",
  body_style: "hatchback",
  fuel_type: "petrol",
  make: "Maruti",
  model: "Swift",
  variant: "",
  nickname: "",
  year: 2022,
  registration_number: "KA01AB1234",
  colour: "#c81e1e",
  purchased_on: null,
  purchase_price: null,
  currency: "INR",
  odometer_km: null,
  chassis_number: "",
  engine_number: "",
  notes: "",
  reminder_time: "09:00:00",
  timezone: "UTC",
  archived_at: null,
  created_at: "2030-01-01T00:00:00Z",
  updated_at: "2030-01-01T00:00:00Z",
};

function paper(overrides: Partial<VehiclePaper> = {}): VehiclePaper {
  return {
    id: "p1",
    vehicle_id: "v1",
    kind: "insurance",
    label: "",
    provider: "Acko",
    number: "POL-1",
    starts_on: "2030-01-01",
    expires_on: "2030-12-31",
    cost: 1_200_000,
    currency: "INR",
    insurance_type: "comprehensive",
    insured_value: null,
    no_claim_bonus: 20,
    document_id: null,
    remind_days_before: 30,
    notes: "",
    transaction_id: null,
    created_at: "2030-01-01T00:00:00Z",
    updated_at: "2030-01-01T00:00:00Z",
    ...overrides,
  };
}

function current(
  status: CurrentVehiclePaper["status"],
  daysLeft: number | null,
  overrides: Partial<VehiclePaper> = {},
): CurrentVehiclePaper {
  return { paper: paper(overrides), status, days_left: daysLeft };
}

function summary(overrides: Partial<VehicleSummary> = {}): VehicleSummary {
  return {
    vehicle,
    papers: [],
    odometer_km: null,
    next_service: null,
    mileage: { latest_milli: null, average_milli: null, cost_per_km: null, unit: null },
    ...overrides,
  };
}

describe("garage", () => {
  it("links to the garage and a vehicle's views", () => {
    expect(garageHref()).toBe("/garage");
    expect(garageHref("v1")).toBe("/garage/v1");
    expect(garageHref("v1", "fuel")).toBe("/garage/v1?view=fuel");
    expect(parseVehicleView(new URLSearchParams("view=papers"))).toBe("papers");
    expect(parseVehicleView(new URLSearchParams("view=nope"))).toBe("overview");
  });

  it("formats plates, masked numbers, and quantities", () => {
    expect(formatPlate("KA01AB1234")).toBe("KA 01 AB 1234");
    expect(formatPlate("22BH1234AA")).toBe("22BH1234AA");
    expect(maskIdentifier("MA3EWB12345")).toBe("•••• 2345");
    expect(maskIdentifier("ABC")).toBe("ABC");
    expect(formatQuantity(32_500, "litre")).toBe("32.5 L");
    expect(formatMileage(18_250, "litre")).toBe("18.25 km/l");
    expect(formatMileage(7_000, "kwh")).toBe("7 km/kWh");
    expect(unitForFuel("electric")).toBe("kwh");
    expect(unitForFuel("cng")).toBe("kg");
  });

  it("says how long a paper has left", () => {
    expect(daysLeftText(null)).toBe("No expiry");
    expect(daysLeftText(0)).toBe("Expires today");
    expect(daysLeftText(1)).toBe("Expires tomorrow");
    expect(daysLeftText(12)).toBe("12 days left");
    expect(daysLeftText(-1)).toBe("Expired 1 day ago");
    expect(daysLeftText(200)).toBe("7 months left");
  });

  it("parses kilometres and quantities", () => {
    expect(parseKm("45,210")).toBe(45_210);
    expect(parseKm("12.5")).toBeNull();
    expect(parseKm("99999999")).toBeNull();
    expect(parseQuantity("32.5")).toBe(32_500);
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("1.2345")).toBeNull();
  });

  it("counts papers in order and the essentials missing", () => {
    const papers = [
      current("valid", 200),
      current("none", null, { id: "p2", kind: "road_tax" }),
      current("expired", -3, { id: "p3", kind: "puc" }),
    ];
    expect(readiness(summary({ papers }))).toEqual({ ready: 2, total: 3 });
    expect(missingPapers(summary({ papers }))).toEqual(["registration"]);
    expect(missingPapers(summary())).toEqual(["insurance", "puc", "registration"]);
  });

  it("lists what needs attention, most urgent first", () => {
    const items = attentionItems([
      summary({
        papers: [
          current("expiring", 12),
          current("expired", -3, { id: "p3", kind: "puc" }),
          current("valid", 200, { id: "p4", kind: "registration" }),
        ],
        next_service: {
          due_on: null,
          due_km: 20_000,
          status: "due_soon",
          days_left: null,
          km_left: 400,
        },
      }),
    ]);
    expect(items.map((item) => [item.label, item.detail, item.view])).toEqual([
      ["Maruti Swift: Pollution certificate (PUC)", "Expired 3 days ago", "papers"],
      ["Maruti Swift: Service", "Service due in 400 km", "service"],
      ["Maruti Swift: Insurance", "12 days left", "papers"],
    ]);
  });

  it("builds a vehicle request from what was typed", async () => {
    const values = await vehicleSchema.validate({
      ...newVehicleValues(),
      make: " Maruti ",
      model: "Swift",
      registration: "ka 01 ab 1234",
      year: "2022",
      odometer: "45,210",
      purchasePrice: "7,50,000",
    });
    expect(vehicleRequestOf(values)).toMatchObject({
      make: "Maruti",
      registration_number: "ka 01 ab 1234",
      year: 2022,
      odometer_km: 45_210,
      purchase_price: 75_000_000,
      purchased_on: null,
    });
    await expect(
      vehicleSchema.validate({ ...newVehicleValues(), make: "M", model: "S", year: "22" }),
    ).rejects.toThrow("Enter a year such as 2022.");
  });

  it("builds paper requests, insurance fields only for insurance", async () => {
    const values = await paperSchema.validate({
      ...newPaperValues("puc"),
      expiresOn: "2030-06-30",
      cost: "100",
      insuranceType: "comprehensive",
    });
    expect(paperRequestOf(values)).toMatchObject({
      kind: "puc",
      expires_on: "2030-06-30",
      cost: 10_000,
      insurance_type: null,
      remind_days_before: 30,
      record_in_finance: null,
    });
    await expect(
      paperSchema.validate({ ...newPaperValues(), record: true, accountId: "a1" }),
    ).rejects.toThrow("Add a cost to record it in Finance.");
    await expect(
      paperSchema.validate({
        ...newPaperValues(),
        startsOn: "2030-02-01",
        expiresOn: "2030-01-01",
      }),
    ).rejects.toThrow("The expiry must be on or after the start date.");
  });

  it("renews a paper for a year from the day after it lapses", () => {
    const renewal = renewalValues(paper());
    expect(renewal).toMatchObject({
      kind: "insurance",
      provider: "Acko",
      number: "",
      startsOn: "2031-01-01",
      expiresOn: "2031-12-31",
      cost: "",
      noClaimBonus: "20",
    });
  });

  it("builds fuel requests, with Finance only when asked", () => {
    const values = {
      ...newFuelValues("litre"),
      filledOn: "2030-01-05",
      quantity: "32.5",
      cost: "3,200",
      odometer: "45210",
    };
    expect(fuelRequestOf(values)).toMatchObject({
      quantity_milli: 32_500,
      cost: 320_000,
      odometer_km: 45_210,
      record_in_finance: null,
    });
    const recorded = fuelRequestOf({ ...values, record: true, accountId: "a1" });
    expect(recorded.record_in_finance).toEqual({ account_id: "a1", category_id: null });
    expect(withoutCreateOnly(recorded)).not.toHaveProperty("record_in_finance");
  });
});

describe("vehicleDatesBetween", () => {
  it("lists papers running out and services due in the range, skipping archived vehicles", () => {
    const due = {
      due_on: "2030-06-10",
      due_km: null,
      status: "due_soon" as const,
      days_left: 9,
      km_left: null,
    };
    const active = summary({
      papers: [
        current("expiring", 4, { id: "p1", expires_on: "2030-06-05" }),
        current("valid", 30, { id: "p2", kind: "puc", expires_on: "2030-07-01" }),
      ],
      next_service: due,
    });
    const sold = summary({
      vehicle: { ...vehicle, id: "v2", archived_at: "2030-01-01T00:00:00Z" },
      papers: [current("expiring", 4, { id: "p3", vehicle_id: "v2", expires_on: "2030-06-05" })],
    });

    expect(vehicleDatesBetween([active, sold], "2030-06-01", "2030-07-01")).toEqual([
      {
        vehicleId: "v1",
        kind: "paper",
        title: "Maruti Swift: Insurance expires",
        day: "2030-06-05",
        href: "/garage/v1?view=papers",
      },
      {
        vehicleId: "v1",
        kind: "service",
        title: "Maruti Swift: service due",
        day: "2030-06-10",
        href: "/garage/v1?view=service",
      },
    ]);
  });
});
