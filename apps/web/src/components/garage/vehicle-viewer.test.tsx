import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { VehicleViewer } from "./vehicle-viewer";

describe("VehicleViewer", () => {
  it("shows the flat silhouette, without turn buttons, where WebGL isn't available", async () => {
    const { container } = render(
      <VehicleViewer bodyStyle="sedan" colour="#c81e1e" plate="KA01AB1234" />,
    );
    // The effect settles on the fallback; nothing is drawn with WebGL.
    await screen.findByText((_, element) => element?.tagName.toLowerCase() === "svg");
    expect(container.querySelector("canvas")).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn left" })).not.toBeInTheDocument();
  });
});
