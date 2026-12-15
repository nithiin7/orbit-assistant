import type { Metadata } from "next";
import { Suspense } from "react";

import { TripPanel } from "@/components/trips/trip-view";

export const metadata: Metadata = {
  title: "Trip",
  description: "A trip’s destinations and day-by-day itinerary.",
};

/** The view lives in the URL (`?view=`), read on the client. */
export default async function TripPage(props: PageProps<"/trips/[tripId]">) {
  const { tripId } = await props.params;
  return (
    <Suspense>
      <TripPanel tripId={tripId} />
    </Suspense>
  );
}
