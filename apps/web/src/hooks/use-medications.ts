"use client";

import type {
  CreateMedicationRequest,
  LogMedicationDoseRequest,
  UpdateMedicationRequest,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createMedication,
  deleteMedication,
  deleteMedicationDose,
  logMedicationDose,
  medicationDayOptions,
  medicationHistoryOptions,
  medicationKeys,
  medicationsOptions,
  refillMedication,
  updateMedication,
} from "@/api/medications";
import { reminderKeys } from "@/api/reminders";
import { queryResource } from "@/hooks/query-resource";
import { useWorkspaceNotFound } from "@/hooks/use-workspace-not-found";
import { useAuth } from "@/providers/auth";

/** Your medications with their stock and next dose: stopped ones only when `archived`. */
export function useMedications(workspaceId: string, archived = false) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...medicationsOptions(withToken, workspaceId, archived),
    select: (data) => data.medications,
  });
  useWorkspaceNotFound(query.error);
  return {
    medications: queryResource(query, "Couldn’t load your medications."),
    reload: query.refetch,
  };
}

/** A day's doses: scheduled ones by time, and as-needed medications. */
export function useMedicationDay(workspaceId: string, day: string) {
  const { withToken } = useAuth();
  const query = useQuery(medicationDayOptions(withToken, workspaceId, day));
  useWorkspaceNotFound(query.error);
  return { day: queryResource(query, "Couldn’t load the day’s doses."), reload: query.refetch };
}

/** Adherence per day from `start` to `end`, and the doses logged. */
export function useMedicationHistory(workspaceId: string, start: string, end: string) {
  const { withToken } = useAuth();
  const query = useQuery(medicationHistoryOptions(withToken, workspaceId, start, end));
  useWorkspaceNotFound(query.error);
  return { history: queryResource(query, "Couldn’t load the history."), reload: query.refetch };
}

/**
 * Adding, changing, and logging medications. Every change can move a medication's managed
 * reminder and its stock, so medications and reminders are both refreshed.
 */
export function useMedicationMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: medicationKeys.all(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: reminderKeys.all(workspaceId) });
  };

  const add = useMutation({
    mutationFn: (body: CreateMedicationRequest) =>
      withToken((token) => createMedication(token, workspaceId, body)),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateMedicationRequest }) =>
      withToken((token) => updateMedication(token, workspaceId, id, changes)),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => withToken((token) => deleteMedication(token, workspaceId, id)),
    onSuccess: refresh,
  });
  const refill = useMutation({
    mutationFn: ({ id, amountMilli }: { id: string; amountMilli: number }) =>
      withToken((token) => refillMedication(token, workspaceId, id, amountMilli)),
    onSuccess: refresh,
  });
  const logDose = useMutation({
    mutationFn: ({ id, body }: { id: string; body: LogMedicationDoseRequest }) =>
      withToken((token) => logMedicationDose(token, workspaceId, id, body)),
    onSuccess: refresh,
  });
  const undoDose = useMutation({
    mutationFn: ({ id, doseId }: { id: string; doseId: string }) =>
      withToken((token) => deleteMedicationDose(token, workspaceId, id, doseId)),
    onSuccess: refresh,
  });

  return { add, update, remove, refill, logDose, undoDose };
}
