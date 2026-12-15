import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { WeeklyReviewView } from "@/components/review/weekly-review-view";

export const metadata: Metadata = {
  title: "Weekly review",
  description: "Look back on your week, tidy what slipped, and pick three priorities.",
};

export default function WeeklyReviewPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Weekly review"
        description="About ten minutes, once a week: look back, clean up, look ahead, and plan."
      />
      <WeeklyReviewView />
    </div>
  );
}
