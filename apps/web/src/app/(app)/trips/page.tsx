import type { Metadata } from "next";
import { Suspense } from "react";

import { TripsPanel } from "@/components/trips/trips-view";

export const metadata: Metadata = {
  title: "Trips",
  description: "Plan where you’re going, day by day.",
};

/** The header lives in the panel, whose action opens the page's dialog. */
export default function TripsPage() {
  return (
    <Suspense>
      <TripsPanel />
    </Suspense>
  );
}
