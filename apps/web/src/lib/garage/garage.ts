import type {
  CreateVehicleFuelRequest,
  CreateVehiclePaperRequest,
  CreateVehicleRequest,
  CreateVehicleServiceRequest,
  Currency,
  CurrentVehiclePaper,
  GarageFinanceRecord,
  Vehicle,
  VehicleBodyStyle,
  VehicleFuel,
  VehicleFuelType,
  VehicleFuelUnit,
  VehicleInsuranceType,
  VehicleNextService,
  VehiclePaper,
  VehiclePaperKind,
  VehicleService,
  VehicleSummary,
} from "@orbit/contracts";
import { boolean, type InferType, mixed, object, string } from "yup";

import { CURRENCIES, parseAmount, toDecimalString } from "@/lib/finance";
import { type Option } from "@/utils/common";
import { addDays, addMonths, localDateString } from "@/utils/dates";
import { multiLineText, singleLineText } from "@/utils/validation";

// Limits, matching the API.
export const NAME_MAX_LENGTH = 60;
export const PROVIDER_MAX_LENGTH = 120;
export const NUMBER_MAX_LENGTH = 60;
export const IDENTIFIER_MAX_LENGTH = 32;
export const NOTES_MAX_LENGTH = 2000;
export const MAX_ODOMETER_KM = 9_999_999;
export const MAX_REMIND_DAYS = 90;
export const DEFAULT_REMIND_DAYS = 30;
export const DEFAULT_COLOUR = "#9ca3af";

/** Common paint colours to pick from; any other is typed as a hex colour. */
export const PAINT_COLOURS: readonly Option<string>[] = [
  { value: "#f5f5f4", label: "White" },
  { value: "#c0c4c8", label: "Silver" },
  { value: "#6b7280", label: "Grey" },
  { value: "#1f2937", label: "Black" },
  { value: "#c81e1e", label: "Red" },
  { value: "#7f1d1d", label: "Maroon" },
  { value: "#1d4ed8", label: "Blue" },
  { value: "#1e3a5f", label: "Navy" },
  { value: "#166534", label: "Green" },
  { value: "#7c4a2d", label: "Brown" },
  { value: "#d6c7a1", label: "Beige" },
  { value: "#ea580c", label: "Orange" },
  { value: "#eab308", label: "Yellow" },
];

// Views of one vehicle, in the side rail.

export type VehicleView = "overview" | "papers" | "service" | "fuel";

export const VEHICLE_VIEWS: readonly Option<VehicleView>[] = [
  { value: "overview", label: "Overview" },
  { value: "papers", label: "Papers" },
  { value: "service", label: "Service" },
  { value: "fuel", label: "Fuel" },
];

export function parseVehicleView(params: URLSearchParams): VehicleView {
  const view = params.get("view");
  return VEHICLE_VIEWS.find((option) => option.value === view)?.value ?? "overview";
}

/** A link to the garage, or to one vehicle's view. */
export function garageHref(vehicleId?: string, view: VehicleView = "overview"): string {
  if (!vehicleId) return "/garage";
  const base = `/garage/${encodeURIComponent(vehicleId)}`;
  return view === "overview" ? base : `${base}?view=${view}`;
}

// Labels

export const BODY_STYLE_OPTIONS: readonly Option<VehicleBodyStyle>[] = [
  { value: "hatchback", label: "Hatchback" },
  { value: "sedan", label: "Sedan" },
  { value: "suv", label: "SUV" },
  { value: "muv", label: "MUV" },
  { value: "pickup", label: "Pickup" },
  { value: "van", label: "Van" },
  { value: "motorbike", label: "Motorbike" },
  { value: "scooter", label: "Scooter" },
];
const BODY_STYLES = BODY_STYLE_OPTIONS.map((option) => option.value);

export const FUEL_TYPE_OPTIONS: readonly Option<VehicleFuelType>[] = [
  { value: "petrol", label: "Petrol" },
  { value: "diesel", label: "Diesel" },
  { value: "cng", label: "CNG" },
  { value: "electric", label: "Electric" },
  { value: "hybrid", label: "Hybrid" },
  { value: "lpg", label: "LPG" },
];
const FUEL_TYPES = FUEL_TYPE_OPTIONS.map((option) => option.value);

export const PAPER_KIND_OPTIONS: readonly Option<VehiclePaperKind>[] = [
  { value: "insurance", label: "Insurance" },
  { value: "puc", label: "Pollution certificate (PUC)" },
  { value: "registration", label: "Registration (RC)" },
  { value: "road_tax", label: "Road tax" },
  { value: "fitness", label: "Fitness certificate" },
  { value: "permit", label: "Permit" },
  { value: "warranty", label: "Extended warranty" },
  { value: "roadside_assistance", label: "Roadside assistance" },
  { value: "other", label: "Other" },
];
const PAPER_KINDS = PAPER_KIND_OPTIONS.map((option) => option.value);

/** Short names for chips and cards. */
const PAPER_SHORT_NAMES: Record<VehiclePaperKind, string> = {
  insurance: "Insurance",
  puc: "PUC",
  registration: "RC",
  road_tax: "Road tax",
  fitness: "Fitness",
  permit: "Permit",
  warranty: "Warranty",
  roadside_assistance: "Roadside",
  other: "Other",
};

/** The papers most vehicles need, shown as missing until added. */
export const ESSENTIAL_PAPERS: readonly VehiclePaperKind[] = ["insurance", "puc", "registration"];

export const INSURANCE_TYPE_OPTIONS: readonly Option<VehicleInsuranceType>[] = [
  { value: "comprehensive", label: "Comprehensive" },
  { value: "third_party", label: "Third party" },
  { value: "own_damage", label: "Own damage" },
];
const INSURANCE_TYPES = INSURANCE_TYPE_OPTIONS.map((option) => option.value);

export const FUEL_UNIT_OPTIONS: readonly Option<VehicleFuelUnit>[] = [
  { value: "litre", label: "Litres" },
  { value: "kg", label: "Kilograms" },
  { value: "kwh", label: "kWh" },
];
const FUEL_UNITS = FUEL_UNIT_OPTIONS.map((option) => option.value);

const UNIT_SHORT: Record<VehicleFuelUnit, string> = { litre: "L", kg: "kg", kwh: "kWh" };
const MILEAGE_UNIT: Record<VehicleFuelUnit, string> = { litre: "km/l", kg: "km/kg", kwh: "km/kWh" };

export function labelOf<T extends string>(options: readonly Option<T>[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** What a vehicle usually fills with. */
export function unitForFuel(fuel: VehicleFuelType): VehicleFuelUnit {
  if (fuel === "electric") return "kwh";
  if (fuel === "cng") return "kg";
  return "litre";
}

export function isTwoWheeler(style: VehicleBodyStyle): boolean {
  return style === "motorbike" || style === "scooter";
}

export function vehicleName(vehicle: Pick<Vehicle, "nickname" | "make" | "model">): string {
  return vehicle.nickname || `${vehicle.make} ${vehicle.model}`;
}

/** `Maruti Swift VXi · 2022`, without the nickname. */
export function vehicleSubtitle(vehicle: Vehicle): string {
  const name = [vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(" ");
  return vehicle.year ? `${name} · ${vehicle.year}` : name;
}

/** An Indian plate spaced the usual way (`KA 01 AB 1234`); anything else as stored. */
export function formatPlate(plate: string): string {
  const match = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/.exec(plate);
  if (!match) return plate;
  return match.slice(1).filter(Boolean).join(" ");
}

/** A chassis or engine number with all but its last four characters hidden. */
export function maskIdentifier(value: string): string {
  if (value.length <= 4) return value;
  return `•••• ${value.slice(-4)}`;
}

export function paperName(paper: Pick<VehiclePaper, "kind" | "label">): string {
  return paper.kind === "other" ? paper.label : labelOf(PAPER_KIND_OPTIONS, paper.kind);
}

export function paperShortName(paper: Pick<VehiclePaper, "kind" | "label">): string {
  return paper.kind === "other" ? paper.label : PAPER_SHORT_NAMES[paper.kind];
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** How long a paper has left, or how long ago it lapsed. */
export function daysLeftText(daysLeft: number | null): string {
  if (daysLeft === null) return "No expiry";
  if (daysLeft === 0) return "Expires today";
  if (daysLeft === 1) return "Expires tomorrow";
  if (daysLeft < 0) return `Expired ${plural(-daysLeft, "day")} ago`;
  if (daysLeft > 60) return `${Math.round(daysLeft / 30)} months left`;
  return `${plural(daysLeft, "day")} left`;
}

/** The current papers that are in order (valid or never lapse), out of the ones on file. */
export function readiness(summary: Pick<VehicleSummary, "papers">): {
  ready: number;
  total: number;
} {
  const ready = summary.papers.filter(
    (paper) => paper.status === "valid" || paper.status === "none",
  ).length;
  return { ready, total: summary.papers.length };
}

/** The essential papers a vehicle has none of yet. */
export function missingPapers(summary: Pick<VehicleSummary, "papers">): VehiclePaperKind[] {
  const held = new Set(summary.papers.map((current) => current.paper.kind));
  return ESSENTIAL_PAPERS.filter((kind) => !held.has(kind));
}

export type AttentionItem = {
  vehicle: Vehicle;
  key: string;
  label: string;
  detail: string;
  severity: "overdue" | "soon";
  /** The vehicle view it's about. */
  view: "papers" | "service";
  /** Days until it's due; negative once past. Sorts the list. */
  days: number;
};

function serviceDetail(service: VehicleNextService): string {
  if (service.status === "overdue") return "Service overdue";
  if (service.days_left !== null) return `Service ${daysLeftText(service.days_left).toLowerCase()}`;
  return service.km_left !== null ? `Service due in ${formatKm(service.km_left)}` : "Service due";
}

/** Expired and expiring papers and due services across vehicles, most urgent first. */
export function attentionItems(summaries: readonly VehicleSummary[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const summary of summaries) {
    const name = vehicleName(summary.vehicle);
    for (const current of summary.papers) {
      if (current.status !== "expired" && current.status !== "expiring") continue;
      items.push({
        vehicle: summary.vehicle,
        key: current.paper.id,
        label: `${name}: ${paperName(current.paper)}`,
        detail: daysLeftText(current.days_left),
        severity: current.status === "expired" ? "overdue" : "soon",
        view: "papers",
        days: current.days_left ?? 0,
      });
    }
    const service = summary.next_service;
    if (service && service.status !== "ok") {
      items.push({
        vehicle: summary.vehicle,
        key: `${summary.vehicle.id}-service`,
        label: `${name}: Service`,
        detail: serviceDetail(service),
        severity: service.status === "overdue" ? "overdue" : "soon",
        view: "service",
        days: service.days_left ?? (service.status === "overdue" ? -1 : 0),
      });
    }
  }
  return items.sort((a, b) => a.days - b.days || a.label.localeCompare(b.label));
}

// Numbers

const kmFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const decimalFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

export function formatKm(km: number): string {
  return `${kmFormat.format(km)} km`;
}

/** Thousandths of a unit for display: `32500` litres is `32.5 L`. */
export function formatQuantity(milli: number, unit: VehicleFuelUnit): string {
  return `${decimalFormat.format(milli / 1000)} ${UNIT_SHORT[unit]}`;
}

/** Kilometres per unit, in thousandths, for display: `18250` is `18.25 km/l`. */
export function formatMileage(milli: number, unit: VehicleFuelUnit): string {
  return `${decimalFormat.format(milli / 1000)} ${MILEAGE_UNIT[unit]}`;
}

/** The current paper of a kind, if the vehicle has one. */
export function currentPaper(
  summary: Pick<VehicleSummary, "papers">,
  kind: VehiclePaperKind,
): CurrentVehiclePaper | null {
  return summary.papers.find((current) => current.paper.kind === kind) ?? null;
}

// Forms. Text fields hold what was typed; requests are built from them on save.

const optionalAmount = (message: string) =>
  string()
    .trim()
    .defined()
    .test("amount", message, (value, context) => {
      const parent: unknown = context.parent;
      const currency =
        typeof parent === "object" && parent !== null && "currency" in parent
          ? (parent.currency as Currency)
          : "INR";
      return value === "" || parseAmount(value, currency) !== null;
    });

const optionalKm = string()
  .trim()
  .defined()
  .test(
    "km",
    `Enter whole kilometres, up to ${kmFormat.format(MAX_ODOMETER_KM)}.`,
    (value) => value === "" || parseKm(value) !== null,
  );

/** Typed kilometres (`45,210`) as a number, or `null` when it isn't one. */
export function parseKm(text: string): number | null {
  const cleaned = text.replace(/[,\s_]/g, "");
  if (!/^\d{1,7}$/.test(cleaned)) return null;
  const km = Number(cleaned);
  return km <= MAX_ODOMETER_KM ? km : null;
}

/** Typed litres, kilograms, or kWh (`32.5`) as thousandths, or `null`. */
export function parseQuantity(text: string): number | null {
  const cleaned = text.trim().replace(/,/g, "");
  if (!/^\d{1,5}(\.\d{1,3})?$/.test(cleaned)) return null;
  const milli = Math.round(Number(cleaned) * 1000);
  return milli > 0 && milli <= 10_000_000 ? milli : null;
}

function amountOrNull(text: string, currency: Currency): number | null {
  return text.trim() === "" ? null : parseAmount(text, currency);
}

function kmOrNull(text: string): number | null {
  return text.trim() === "" ? null : parseKm(text);
}

function amountText(amount: number | null, currency: Currency): string {
  return amount === null ? "" : toDecimalString(amount, currency);
}

const financeFields = {
  record: boolean().defined(),
  accountId: string()
    .defined()
    .when("record", { is: true, then: (schema) => schema.required("Choose an account.") }),
  categoryId: string().defined(),
};

function recordOf(values: {
  record: boolean;
  accountId: string;
  categoryId: string;
}): GarageFinanceRecord | null {
  if (!values.record) return null;
  return { account_id: values.accountId, category_id: values.categoryId || null };
}

// Vehicles

export const vehicleSchema = object({
  make: singleLineText(NAME_MAX_LENGTH).required("Enter the make, such as Maruti."),
  model: singleLineText(NAME_MAX_LENGTH).required("Enter the model, such as Swift."),
  variant: singleLineText(NAME_MAX_LENGTH),
  nickname: singleLineText(NAME_MAX_LENGTH),
  bodyStyle: mixed<VehicleBodyStyle>().oneOf(BODY_STYLES).defined(),
  fuelType: mixed<VehicleFuelType>().oneOf(FUEL_TYPES).defined(),
  year: string()
    .trim()
    .defined()
    .test(
      "year",
      "Enter a year such as 2022.",
      (value) => value === "" || (/^\d{4}$/.test(value) && Number(value) >= 1900),
    ),
  registration: string()
    .trim()
    .defined()
    .test(
      "plate",
      "Use letters and digits, such as KA 01 AB 1234.",
      (value) => /^[A-Za-z0-9\s\-.]*$/.test(value) && value.replace(/[\s\-.]/g, "").length <= 20,
    ),
  colour: string()
    .defined()
    .matches(/^#[0-9a-fA-F]{6}$/, "Pick a colour."),
  purchasedOn: string().defined(),
  purchasePrice: optionalAmount("Enter a price, such as 7,50,000."),
  currency: mixed<Currency>().oneOf(CURRENCIES).defined(),
  odometer: optionalKm,
  chassis: singleLineText(IDENTIFIER_MAX_LENGTH),
  engine: singleLineText(IDENTIFIER_MAX_LENGTH),
  notes: multiLineText(NOTES_MAX_LENGTH),
});

export type VehicleValues = InferType<typeof vehicleSchema>;

export function newVehicleValues(): VehicleValues {
  return {
    make: "",
    model: "",
    variant: "",
    nickname: "",
    bodyStyle: "hatchback",
    fuelType: "petrol",
    year: "",
    registration: "",
    colour: DEFAULT_COLOUR,
    purchasedOn: "",
    purchasePrice: "",
    currency: "INR",
    odometer: "",
    chassis: "",
    engine: "",
    notes: "",
  };
}

export function vehicleValues(vehicle: Vehicle): VehicleValues {
  return {
    make: vehicle.make,
    model: vehicle.model,
    variant: vehicle.variant,
    nickname: vehicle.nickname,
    bodyStyle: vehicle.body_style,
    fuelType: vehicle.fuel_type,
    year: vehicle.year === null ? "" : String(vehicle.year),
    registration: formatPlate(vehicle.registration_number),
    colour: vehicle.colour,
    purchasedOn: vehicle.purchased_on ?? "",
    purchasePrice: amountText(vehicle.purchase_price, vehicle.currency),
    currency: vehicle.currency,
    odometer: vehicle.odometer_km === null ? "" : String(vehicle.odometer_km),
    chassis: vehicle.chassis_number,
    engine: vehicle.engine_number,
    notes: vehicle.notes,
  };
}

/** Every editable field, so the same body adds a vehicle or replaces its details. */
export function vehicleRequestOf(
  values: VehicleValues,
): Omit<CreateVehicleRequest, "reminder_time" | "timezone"> {
  return {
    make: values.make,
    model: values.model,
    variant: values.variant,
    nickname: values.nickname,
    body_style: values.bodyStyle,
    fuel_type: values.fuelType,
    year: values.year === "" ? null : Number(values.year),
    registration_number: values.registration,
    colour: values.colour,
    purchased_on: values.purchasedOn || null,
    purchase_price: amountOrNull(values.purchasePrice, values.currency),
    currency: values.currency,
    odometer_km: kmOrNull(values.odometer),
    chassis_number: values.chassis,
    engine_number: values.engine,
    notes: values.notes,
  };
}

// Papers

export const paperSchema = object({
  kind: mixed<VehiclePaperKind>().oneOf(PAPER_KINDS).defined(),
  label: singleLineText(NAME_MAX_LENGTH).when("kind", {
    is: "other",
    then: (schema) => schema.required("Name the paper, such as FASTag."),
  }),
  provider: singleLineText(PROVIDER_MAX_LENGTH),
  number: singleLineText(NUMBER_MAX_LENGTH),
  startsOn: string().defined(),
  expiresOn: string()
    .defined()
    .test("order", "The expiry must be on or after the start date.", (value, context) => {
      const parent: unknown = context.parent;
      const startsOn =
        typeof parent === "object" && parent !== null && "startsOn" in parent
          ? String(parent.startsOn)
          : "";
      return value === "" || startsOn === "" || startsOn <= value;
    }),
  cost: optionalAmount("Enter a cost, such as 12,500."),
  currency: mixed<Currency>().oneOf(CURRENCIES).defined(),
  insuranceType: mixed<VehicleInsuranceType | "">()
    .oneOf([...INSURANCE_TYPES, ""])
    .defined(),
  insuredValue: optionalAmount("Enter the insured value, such as 5,00,000."),
  noClaimBonus: string()
    .trim()
    .defined()
    .test(
      "ncb",
      "Enter a percentage from 0 to 100.",
      (value) => value === "" || (/^\d{1,3}$/.test(value) && Number(value) <= 100),
    ),
  documentId: string().defined(),
  remind: boolean().defined(),
  remindDays: string()
    .trim()
    .defined()
    .when("remind", {
      is: true,
      then: (schema) =>
        schema.test(
          "days",
          `Enter 0 to ${MAX_REMIND_DAYS} days.`,
          (value) => /^\d{1,2}$/.test(value) && Number(value) <= MAX_REMIND_DAYS,
        ),
    }),
  notes: multiLineText(NOTES_MAX_LENGTH),
  ...financeFields,
}).test("record-cost", "Add a cost to record it in Finance.", function check(values) {
  if (values.record && values.cost === "") {
    return this.createError({ path: "cost", message: "Add a cost to record it in Finance." });
  }
  return true;
});

export type PaperValues = InferType<typeof paperSchema>;

export function newPaperValues(
  kind: VehiclePaperKind = "insurance",
  currency: Currency = "INR",
): PaperValues {
  return {
    kind,
    label: "",
    provider: "",
    number: "",
    startsOn: "",
    expiresOn: "",
    cost: "",
    currency,
    insuranceType: "",
    insuredValue: "",
    noClaimBonus: "",
    documentId: "",
    remind: true,
    remindDays: String(DEFAULT_REMIND_DAYS),
    notes: "",
    record: false,
    accountId: "",
    categoryId: "",
  };
}

export function paperValues(paper: VehiclePaper): PaperValues {
  return {
    kind: paper.kind,
    label: paper.label,
    provider: paper.provider,
    number: paper.number,
    startsOn: paper.starts_on ?? "",
    expiresOn: paper.expires_on ?? "",
    cost: amountText(paper.cost, paper.currency),
    currency: paper.currency,
    insuranceType: paper.insurance_type ?? "",
    insuredValue: amountText(paper.insured_value, paper.currency),
    noClaimBonus: paper.no_claim_bonus === null ? "" : String(paper.no_claim_bonus),
    documentId: paper.document_id ?? "",
    remind: paper.remind_days_before !== null,
    remindDays: String(paper.remind_days_before ?? DEFAULT_REMIND_DAYS),
    notes: paper.notes,
    record: false,
    accountId: "",
    categoryId: "",
  };
}

/** Values for renewing a paper: the same kind, provider, and settings, with new dates that
 * start the day after it lapses. */
export function renewalValues(paper: VehiclePaper): PaperValues {
  const next = paper.expires_on ? addDays(paper.expires_on, 1) : "";
  return {
    ...paperValues(paper),
    number: "",
    startsOn: next,
    expiresOn: next ? addDays(addMonths(next, 12), -1) : "",
    cost: "",
    documentId: "",
  };
}

/** Every editable field, for adding a paper or replacing a paper's details. */
export function paperRequestOf(values: PaperValues): CreateVehiclePaperRequest {
  const insurance = values.kind === "insurance";
  return {
    kind: values.kind,
    label: values.kind === "other" ? values.label : "",
    provider: values.provider,
    number: values.number,
    starts_on: values.startsOn || null,
    expires_on: values.expiresOn || null,
    cost: amountOrNull(values.cost, values.currency),
    currency: values.currency,
    insurance_type: insurance && values.insuranceType !== "" ? values.insuranceType : null,
    insured_value: insurance ? amountOrNull(values.insuredValue, values.currency) : null,
    no_claim_bonus: insurance && values.noClaimBonus !== "" ? Number(values.noClaimBonus) : null,
    document_id: values.documentId || null,
    remind_days_before: values.remind ? Number(values.remindDays) : null,
    notes: values.notes,
    record_in_finance: recordOf(values),
  };
}

// Services

export const serviceSchema = object({
  servicedOn: string().defined().required("Choose a date."),
  workDone: multiLineText(NOTES_MAX_LENGTH).required("Say what was done."),
  odometer: optionalKm,
  garage: singleLineText(PROVIDER_MAX_LENGTH),
  cost: optionalAmount("Enter a cost, such as 4,500."),
  currency: mixed<Currency>().oneOf(CURRENCIES).defined(),
  nextDueOn: string().defined(),
  nextDueKm: optionalKm,
  ...financeFields,
}).test("record-cost", "Add a cost to record it in Finance.", function check(values) {
  if (values.record && values.cost === "") {
    return this.createError({ path: "cost", message: "Add a cost to record it in Finance." });
  }
  return true;
});

export type ServiceValues = InferType<typeof serviceSchema>;

export function newServiceValues(
  currency: Currency = "INR",
  odometer?: number | null,
): ServiceValues {
  return {
    servicedOn: localDateString(),
    workDone: "",
    odometer: odometer ? String(odometer) : "",
    garage: "",
    cost: "",
    currency,
    nextDueOn: "",
    nextDueKm: "",
    record: false,
    accountId: "",
    categoryId: "",
  };
}

export function serviceValues(entry: VehicleService): ServiceValues {
  return {
    servicedOn: entry.serviced_on,
    workDone: entry.work_done,
    odometer: entry.odometer_km === null ? "" : String(entry.odometer_km),
    garage: entry.garage,
    cost: amountText(entry.cost, entry.currency),
    currency: entry.currency,
    nextDueOn: entry.next_due_on ?? "",
    nextDueKm: entry.next_due_km === null ? "" : String(entry.next_due_km),
    record: false,
    accountId: "",
    categoryId: "",
  };
}

export function serviceRequestOf(values: ServiceValues): CreateVehicleServiceRequest {
  return {
    serviced_on: values.servicedOn,
    work_done: values.workDone,
    odometer_km: kmOrNull(values.odometer),
    garage: values.garage,
    cost: amountOrNull(values.cost, values.currency),
    currency: values.currency,
    next_due_on: values.nextDueOn || null,
    next_due_km: kmOrNull(values.nextDueKm),
    record_in_finance: recordOf(values),
  };
}

// Fuel and charging

export const fuelSchema = object({
  filledOn: string().defined().required("Choose a date."),
  quantity: string()
    .trim()
    .defined()
    .required("Enter how much, such as 32.5.")
    .test("quantity", "Enter how much, such as 32.5.", (value) => parseQuantity(value) !== null),
  unit: mixed<VehicleFuelUnit>().oneOf(FUEL_UNITS).defined(),
  odometer: optionalKm,
  cost: optionalAmount("Enter a cost, such as 3,200."),
  currency: mixed<Currency>().oneOf(CURRENCIES).defined(),
  fullTank: boolean().defined(),
  station: singleLineText(PROVIDER_MAX_LENGTH),
  ...financeFields,
}).test("record-cost", "Add a cost to record it in Finance.", function check(values) {
  if (values.record && values.cost === "") {
    return this.createError({ path: "cost", message: "Add a cost to record it in Finance." });
  }
  return true;
});

export type FuelValues = InferType<typeof fuelSchema>;

export function newFuelValues(unit: VehicleFuelUnit, currency: Currency = "INR"): FuelValues {
  return {
    filledOn: localDateString(),
    quantity: "",
    unit,
    odometer: "",
    cost: "",
    currency,
    fullTank: true,
    station: "",
    record: false,
    accountId: "",
    categoryId: "",
  };
}

export function fuelValues(entry: VehicleFuel): FuelValues {
  return {
    filledOn: entry.filled_on,
    quantity: String(entry.quantity_milli / 1000),
    unit: entry.unit,
    odometer: entry.odometer_km === null ? "" : String(entry.odometer_km),
    cost: amountText(entry.cost, entry.currency),
    currency: entry.currency,
    fullTank: entry.full_tank,
    station: entry.station,
    record: false,
    accountId: "",
    categoryId: "",
  };
}

export function fuelRequestOf(values: FuelValues): CreateVehicleFuelRequest {
  return {
    filled_on: values.filledOn,
    quantity_milli: parseQuantity(values.quantity) ?? 0,
    unit: values.unit,
    odometer_km: kmOrNull(values.odometer),
    cost: amountOrNull(values.cost, values.currency),
    currency: values.currency,
    full_tank: values.fullTank,
    station: values.station,
    record_in_finance: recordOf(values),
  };
}

/** An update body: the create body without the parts that only apply when adding. */
export function withoutCreateOnly<T extends { record_in_finance?: unknown; kind?: unknown }>(
  body: T,
): Omit<T, "record_in_finance" | "kind"> {
  const { record_in_finance: _record, kind: _kind, ...rest } = body;
  return rest;
}

// Calendar

/** A paper running out or a service falling due, as the calendar shows it on that day. */
export type CalendarVehicleDate = {
  vehicleId: string;
  kind: "paper" | "service";
  title: string;
  day: string;
  href: string;
};

/**
 * The garage's dates on local days `start` (inclusive) to `end` (exclusive), `YYYY-MM-DD`:
 * when each current paper runs out and when the next service is due. Archived vehicles have none.
 */
export function vehicleDatesBetween(
  vehicles: readonly VehicleSummary[],
  start: string,
  end: string,
): CalendarVehicleDate[] {
  const found: CalendarVehicleDate[] = [];
  const within = (day: string | null): day is string => day !== null && day >= start && day < end;
  for (const summary of vehicles) {
    const { vehicle } = summary;
    if (vehicle.archived_at) continue;
    const name = vehicleName(vehicle);
    for (const { paper } of summary.papers) {
      if (!within(paper.expires_on)) continue;
      found.push({
        vehicleId: vehicle.id,
        kind: "paper",
        title: `${name}: ${paperShortName(paper)} expires`,
        day: paper.expires_on,
        href: garageHref(vehicle.id, "papers"),
      });
    }
    const due = summary.next_service?.due_on ?? null;
    if (within(due)) {
      found.push({
        vehicleId: vehicle.id,
        kind: "service",
        title: `${name}: service due`,
        day: due,
        href: garageHref(vehicle.id, "service"),
      });
    }
  }
  return found;
}
