import type { Metadata } from "next";
import { Suspense } from "react";

import { VehiclePanel } from "@/components/garage/vehicle-view";

export const metadata: Metadata = {
  title: "Vehicle",
  description: "A vehicle’s papers, services, and fuel.",
};

/** The view lives in the URL (`?view=`), read on the client. */
export default async function VehiclePage(props: PageProps<"/garage/[vehicleId]">) {
  const { vehicleId } = await props.params;
  return (
    <Suspense>
      <VehiclePanel vehicleId={vehicleId} />
    </Suspense>
  );
}
