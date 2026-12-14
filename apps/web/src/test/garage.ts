import type { Vehicle, VehicleDetail, VehiclePaper, VehicleSummary } from "@orbit/contracts";

/** Test data for the Garage views. */
export function vehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  return {
    id: "v1",
    body_style: "hatchback",
    fuel_type: "petrol",
    make: "Maruti",
    model: "Swift",
    variant: "VXi",
    nickname: "",
    year: 2022,
    registration_number: "KA01AB1234",
    colour: "#c81e1e",
    purchased_on: null,
    purchase_price: null,
    currency: "INR",
    odometer_km: null,
    chassis_number: "MA3EWB12345",
    engine_number: "",
    notes: "",
    reminder_time: "09:00:00",
    timezone: "UTC",
    archived_at: null,
    created_at: "2030-01-01T00:00:00Z",
    updated_at: "2030-01-01T00:00:00Z",
    ...overrides,
  };
}

export function paper(overrides: Partial<VehiclePaper> = {}): VehiclePaper {
  return {
    id: "p1",
    vehicle_id: "v1",
    kind: "insurance",
    label: "",
    provider: "Acko",
    number: "POL-1",
    starts_on: "2030-01-01",
    expires_on: "2030-12-31",
    cost: null,
    currency: "INR",
    insurance_type: "comprehensive",
    insured_value: null,
    no_claim_bonus: null,
    document_id: null,
    remind_days_before: 30,
    notes: "",
    transaction_id: null,
    created_at: "2030-01-01T00:00:00Z",
    updated_at: "2030-01-01T00:00:00Z",
    ...overrides,
  };
}

export function summary(overrides: Partial<VehicleSummary> = {}): VehicleSummary {
  return {
    vehicle: vehicle(),
    papers: [],
    odometer_km: null,
    next_service: null,
    mileage: { latest_milli: null, average_milli: null, cost_per_km: null, unit: null },
    ...overrides,
  };
}

export function detail(overrides: Partial<VehicleDetail> = {}): VehicleDetail {
  return { summary: summary(), papers: [], services: [], fuel: [], ...overrides };
}
