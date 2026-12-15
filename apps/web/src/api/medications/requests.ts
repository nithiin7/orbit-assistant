import type {
  CreateMedicationRequest,
  LogMedicationDoseRequest,
  MedicationDay,
  MedicationDose,
  MedicationHistory,
  Medications,
  MedicationSummary,
  UpdateMedicationRequest,
} from "@orbit/contracts";

import { request, type Signal, workspacePath } from "../client";

function medicationsPath(workspaceId: string): string {
  return workspacePath(workspaceId, "/medications");
}

function medicationPath(workspaceId: string, medicationId: string): string {
  return `${medicationsPath(workspaceId)}/${encodeURIComponent(medicationId)}`;
}

/** Your medications: stopped ones only when `archived`, otherwise the others. */
export function listMedications(
  token: string,
  workspaceId: string,
  { archived = false, signal }: Signal & { archived?: boolean } = {},
): Promise<Medications> {
  const query = archived ? "?archived=true" : "";
  return request<Medications>(`${medicationsPath(workspaceId)}${query}`, { token, signal });
}

/** A day's scheduled doses by time, and the as-needed medications with that day's doses. */
export function getMedicationDay(
  token: string,
  workspaceId: string,
  day: string,
  { signal }: Signal = {},
): Promise<MedicationDay> {
  return request<MedicationDay>(
    `${medicationsPath(workspaceId)}/day?date=${encodeURIComponent(day)}`,
    { token, signal },
  );
}

/** Adherence per day from `start` to `end` (inclusive), and the doses logged. */
export function getMedicationHistory(
  token: string,
  workspaceId: string,
  start: string,
  end: string,
  { signal }: Signal = {},
): Promise<MedicationHistory> {
  const query = `?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`;
  return request<MedicationHistory>(`${medicationsPath(workspaceId)}/history${query}`, {
    token,
    signal,
  });
}

export function createMedication(
  token: string,
  workspaceId: string,
  body: CreateMedicationRequest,
): Promise<MedicationSummary> {
  return request<MedicationSummary>(medicationsPath(workspaceId), {
    method: "POST",
    body,
    token,
  });
}

export function updateMedication(
  token: string,
  workspaceId: string,
  medicationId: string,
  body: UpdateMedicationRequest,
): Promise<MedicationSummary> {
  return request<MedicationSummary>(medicationPath(workspaceId, medicationId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteMedication(token: string, workspaceId: string, medicationId: string) {
  return request<void>(medicationPath(workspaceId, medicationId), { method: "DELETE", token });
}

export function refillMedication(
  token: string,
  workspaceId: string,
  medicationId: string,
  amountMilli: number,
): Promise<MedicationSummary> {
  return request<MedicationSummary>(`${medicationPath(workspaceId, medicationId)}/refill`, {
    method: "POST",
    body: { amount_milli: amountMilli },
    token,
  });
}

/** Log a dose taken or skipped; logging a scheduled dose again replaces the earlier log. */
export function logMedicationDose(
  token: string,
  workspaceId: string,
  medicationId: string,
  body: LogMedicationDoseRequest,
): Promise<MedicationDose> {
  return request<MedicationDose>(`${medicationPath(workspaceId, medicationId)}/doses`, {
    method: "POST",
    body,
    token,
  });
}

/** Undo a logged dose: a taken one goes back into stock. */
export function deleteMedicationDose(
  token: string,
  workspaceId: string,
  medicationId: string,
  doseId: string,
) {
  return request<void>(
    `${medicationPath(workspaceId, medicationId)}/doses/${encodeURIComponent(doseId)}`,
    { method: "DELETE", token },
  );
}
