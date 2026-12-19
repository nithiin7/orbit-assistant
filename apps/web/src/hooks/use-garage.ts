"use client";

import type {
  CreateReminderRequest,
  CreateVehicleFuelRequest,
  CreateVehiclePaperRequest,
  CreateVehicleRequest,
  CreateVehicleServiceRequest,
  UpdateVehicleFuelRequest,
  UpdateVehiclePaperRequest,
  UpdateVehicleRequest,
  UpdateVehicleServiceRequest,
  VehicleDetail,
  VehicleFuel,
  VehiclePaper,
  VehicleService,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { financeKeys } from "@/api/finance";
import {
  createFuel,
  createPaper,
  createService,
  createVehicle,
  deleteGarageEntry,
  deleteVehicle,
  type GarageEntryKind,
  garageKeys,
  garageOptions,
  updateFuel,
  updatePaper,
  updateService,
  updateVehicle,
  vehicleOptions,
} from "@/api/garage";
import { createReminder, reminderKeys } from "@/api/reminders";
import { queryResource } from "@/hooks/query-resource";
import { useWorkspaceNotFound } from "@/hooks/use-workspace-not-found";
import { useAuth } from "@/providers/auth";

/** Your vehicles with their current papers, next service, and mileage. */
export function useGarage(workspaceId: string, archived = false) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...garageOptions(withToken, workspaceId, archived),
    select: (data) => data.vehicles,
  });
  useWorkspaceNotFound(query.error);
  return { vehicles: queryResource(query, "Couldn’t load your garage."), reload: query.refetch };
}

/** One vehicle with its whole history. */
export function useVehicle(workspaceId: string, vehicleId: string) {
  const { withToken } = useAuth();
  const query = useQuery(vehicleOptions(withToken, workspaceId, vehicleId));
  useWorkspaceNotFound(query.error);
  return { vehicle: queryResource(query, "Couldn’t load this vehicle."), reload: query.refetch };
}

/**
 * Adding, changing, and removing vehicles and their records. Every change can move the
 * vehicle's managed reminder, and costs can be recorded in Finance, so the garage, reminders,
 * and Finance are all refreshed.
 */
export function useGarageMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: garageKeys.all(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: reminderKeys.all(workspaceId) });
  };
  const refreshWithFinance = () => {
    refresh();
    void queryClient.invalidateQueries({ queryKey: financeKeys.all(workspaceId) });
  };
  const storeDetail = (detail: VehicleDetail) => {
    queryClient.setQueryData(garageKeys.vehicle(workspaceId, detail.summary.vehicle.id), detail);
    refresh();
  };

  const addVehicle = useMutation({
    mutationFn: (body: CreateVehicleRequest) =>
      withToken((token) => createVehicle(token, workspaceId, body)),
    onSuccess: storeDetail,
  });
  const updateVehicleMutation = useMutation({
    mutationFn: ({ vehicleId, changes }: { vehicleId: string; changes: UpdateVehicleRequest }) =>
      withToken((token) => updateVehicle(token, workspaceId, vehicleId, changes)),
    onSuccess: storeDetail,
  });
  const removeVehicle = useMutation({
    mutationFn: (vehicleId: string) =>
      withToken((token) => deleteVehicle(token, workspaceId, vehicleId)),
    onSuccess: (_result, vehicleId) => {
      queryClient.removeQueries({ queryKey: garageKeys.vehicle(workspaceId, vehicleId) });
      refresh();
    },
  });

  const addPaper = useMutation({
    mutationFn: ({ vehicleId, body }: { vehicleId: string; body: CreateVehiclePaperRequest }) =>
      withToken((token) => createPaper(token, workspaceId, vehicleId, body)),
    onSuccess: refreshWithFinance,
  });
  const updatePaperMutation = useMutation({
    mutationFn: ({ paper, changes }: { paper: VehiclePaper; changes: UpdateVehiclePaperRequest }) =>
      withToken((token) => updatePaper(token, workspaceId, paper, changes)),
    onSuccess: refresh,
  });

  const addService = useMutation({
    mutationFn: ({ vehicleId, body }: { vehicleId: string; body: CreateVehicleServiceRequest }) =>
      withToken((token) => createService(token, workspaceId, vehicleId, body)),
    onSuccess: refreshWithFinance,
  });
  const updateServiceMutation = useMutation({
    mutationFn: ({
      entry,
      changes,
    }: {
      entry: VehicleService;
      changes: UpdateVehicleServiceRequest;
    }) => withToken((token) => updateService(token, workspaceId, entry, changes)),
    onSuccess: refresh,
  });

  const addFuel = useMutation({
    mutationFn: ({ vehicleId, body }: { vehicleId: string; body: CreateVehicleFuelRequest }) =>
      withToken((token) => createFuel(token, workspaceId, vehicleId, body)),
    onSuccess: refreshWithFinance,
  });
  const updateFuelMutation = useMutation({
    mutationFn: ({ entry, changes }: { entry: VehicleFuel; changes: UpdateVehicleFuelRequest }) =>
      withToken((token) => updateFuel(token, workspaceId, entry, changes)),
    onSuccess: refresh,
  });

  const removeEntry = useMutation({
    mutationFn: ({
      vehicleId,
      kind,
      entryId,
    }: {
      vehicleId: string;
      kind: GarageEntryKind;
      entryId: string;
    }) => withToken((token) => deleteGarageEntry(token, workspaceId, vehicleId, kind, entryId)),
    onSuccess: refresh,
  });

  return {
    addVehicle,
    updateVehicle: updateVehicleMutation,
    removeVehicle,
    addPaper,
    updatePaper: updatePaperMutation,
    addService,
    updateService: updateServiceMutation,
    addFuel,
    updateFuel: updateFuelMutation,
    removeEntry,
  };
}

/** Reminders for the service plan items the person kept, one per item. */
export function useAddServiceReminders(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reminders: readonly CreateReminderRequest[]) =>
      withToken(async (token) => {
        for (const body of reminders) await createReminder(token, workspaceId, body);
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: reminderKeys.all(workspaceId) });
    },
  });
}
