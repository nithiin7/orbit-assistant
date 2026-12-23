import type { Metadata } from "next";
import { Suspense } from "react";

import { BooksPanel } from "@/components/books/books-view";

export const metadata: Metadata = {
  title: "Books",
  description: "Books you want to read, what you're reading now, and your highlights.",
};

/** The view lives in the URL, read on the client. The header lives in the panel, whose actions
 * open the page's dialogs. */
export default function BooksPage() {
  return (
    <Suspense>
      <BooksPanel />
    </Suspense>
  );
}
