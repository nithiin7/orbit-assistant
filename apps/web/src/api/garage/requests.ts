import type {
  CreateVehicleFuelRequest,
  CreateVehiclePaperRequest,
  CreateVehicleRequest,
  CreateVehicleServiceRequest,
  Garage,
  UpdateVehicleFuelRequest,
  UpdateVehiclePaperRequest,
  UpdateVehicleRequest,
  UpdateVehicleServiceRequest,
  VehicleDetail,
  VehicleFuel,
  VehiclePaper,
  VehicleService,
} from "@orbit/contracts";

import { request, type Signal, workspacePath } from "../client";

function garagePath(workspaceId: string): string {
  return workspacePath(workspaceId, "/garage");
}

function vehiclePath(workspaceId: string, vehicleId: string): string {
  return `${garagePath(workspaceId)}/vehicles/${encodeURIComponent(vehicleId)}`;
}

/** The kinds of record kept on a vehicle, by their path segment. */
export type GarageEntryKind = "papers" | "services" | "fuel";

function entryPath(
  workspaceId: string,
  vehicleId: string,
  kind: GarageEntryKind,
  entryId?: string,
): string {
  const base = `${vehiclePath(workspaceId, vehicleId)}/${kind}`;
  return entryId ? `${base}/${encodeURIComponent(entryId)}` : base;
}

/** Your vehicles, each with its current papers, next service, and mileage. */
export function listVehicles(
  token: string,
  workspaceId: string,
  { archived = false, signal }: Signal & { archived?: boolean } = {},
): Promise<Garage> {
  const query = archived ? "?archived=true" : "";
  return request<Garage>(`${garagePath(workspaceId)}${query}`, { token, signal });
}

export function getVehicle(
  token: string,
  workspaceId: string,
  vehicleId: string,
  { signal }: Signal = {},
): Promise<VehicleDetail> {
  return request<VehicleDetail>(vehiclePath(workspaceId, vehicleId), { token, signal });
}

export function createVehicle(
  token: string,
  workspaceId: string,
  body: CreateVehicleRequest,
): Promise<VehicleDetail> {
  return request<VehicleDetail>(`${garagePath(workspaceId)}/vehicles`, {
    method: "POST",
    body,
    token,
  });
}

export function updateVehicle(
  token: string,
  workspaceId: string,
  vehicleId: string,
  body: UpdateVehicleRequest,
): Promise<VehicleDetail> {
  return request<VehicleDetail>(vehiclePath(workspaceId, vehicleId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteVehicle(token: string, workspaceId: string, vehicleId: string) {
  return request<void>(vehiclePath(workspaceId, vehicleId), { method: "DELETE", token });
}

export function createPaper(
  token: string,
  workspaceId: string,
  vehicleId: string,
  body: CreateVehiclePaperRequest,
): Promise<VehiclePaper> {
  return request<VehiclePaper>(entryPath(workspaceId, vehicleId, "papers"), {
    method: "POST",
    body,
    token,
  });
}

export function updatePaper(
  token: string,
  workspaceId: string,
  paper: VehiclePaper,
  body: UpdateVehiclePaperRequest,
): Promise<VehiclePaper> {
  return request<VehiclePaper>(entryPath(workspaceId, paper.vehicle_id, "papers", paper.id), {
    method: "PATCH",
    body,
    token,
  });
}

export function createService(
  token: string,
  workspaceId: string,
  vehicleId: string,
  body: CreateVehicleServiceRequest,
): Promise<VehicleService> {
  return request<VehicleService>(entryPath(workspaceId, vehicleId, "services"), {
    method: "POST",
    body,
    token,
  });
}

export function updateService(
  token: string,
  workspaceId: string,
  entry: VehicleService,
  body: UpdateVehicleServiceRequest,
): Promise<VehicleService> {
  return request<VehicleService>(entryPath(workspaceId, entry.vehicle_id, "services", entry.id), {
    method: "PATCH",
    body,
    token,
  });
}

export function createFuel(
  token: string,
  workspaceId: string,
  vehicleId: string,
  body: CreateVehicleFuelRequest,
): Promise<VehicleFuel> {
  return request<VehicleFuel>(entryPath(workspaceId, vehicleId, "fuel"), {
    method: "POST",
    body,
    token,
  });
}

export function updateFuel(
  token: string,
  workspaceId: string,
  entry: VehicleFuel,
  body: UpdateVehicleFuelRequest,
): Promise<VehicleFuel> {
  return request<VehicleFuel>(entryPath(workspaceId, entry.vehicle_id, "fuel", entry.id), {
    method: "PATCH",
    body,
    token,
  });
}

/** Delete a paper, service, or fuel entry. Finance expenses recorded with it stay. */
export function deleteGarageEntry(
  token: string,
  workspaceId: string,
  vehicleId: string,
  kind: GarageEntryKind,
  entryId: string,
) {
  return request<void>(entryPath(workspaceId, vehicleId, kind, entryId), {
    method: "DELETE",
    token,
  });
}
