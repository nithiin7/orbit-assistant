import type { Metadata } from "next";
import { Suspense } from "react";

import { GaragePanel } from "@/components/garage/garage-view";

export const metadata: Metadata = {
  title: "Garage",
  description: "Your vehicles, their papers and renewals, services, and fuel.",
};

export default function GaragePage() {
  return (
    <Suspense>
      <GaragePanel />
    </Suspense>
  );
}
