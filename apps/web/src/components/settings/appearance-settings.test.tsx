import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DENSITY_STORAGE_KEY,
  FONT_STORAGE_KEY,
  LOOK_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
} from "@/lib/appearance-preference";

import { AppearanceSettings } from "./appearance-settings";

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "system", setTheme: vi.fn() }),
}));

const root = document.documentElement;

afterEach(() => {
  delete root.dataset.look;
  delete root.dataset.palette;
  delete root.dataset.font;
  delete root.dataset.density;
  localStorage.clear();
});

describe("AppearanceSettings", () => {
  it("offers the matching color theme for a look and applies it", async () => {
    const user = userEvent.setup();
    render(<AppearanceSettings />);

    // Soft is the default and has no pairing.
    expect(screen.queryByRole("button", { name: /Use / })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /^Neon/ }));
    expect(screen.getByText("Neon pairs well with the Synthwave color theme.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use Synthwave" }));

    expect(root.dataset.palette).toBe("synthwave");
    expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe("synthwave");
    expect(screen.getByRole("radio", { name: /^Synthwave/ })).toBeChecked();
    const used = screen.getByRole("button", { name: "Using Synthwave" });
    expect(used).toHaveAttribute("aria-pressed", "true");
    expect(used).toHaveFocus();
  });

  it("offers every look", () => {
    render(<AppearanceSettings />);

    const looks = screen.getByRole("group", { name: "Look" });
    for (const name of [
      "Soft",
      "Glass",
      "Bold",
      "Minimal",
      "Inset",
      "Retro",
      "Neon",
      "Cyberpunk",
      "Vaporwave",
      "Paper",
      "Puffy",
    ]) {
      expect(
        within(looks).getByRole("radio", { name: new RegExp(`^${name}`) }),
      ).toBeInTheDocument();
    }
  });

  it("applies and saves a new look", async () => {
    const user = userEvent.setup();
    render(<AppearanceSettings />);

    await user.click(screen.getByRole("radio", { name: /Glass/ }));
    expect(screen.getByRole("radio", { name: /Glass/ })).toBeChecked();
    expect(root.dataset.look).toBe("glass");
    expect(localStorage.getItem(LOOK_STORAGE_KEY)).toBe("glass");

    await user.click(screen.getByRole("radio", { name: /^Soft/ }));
    expect(root.dataset.look).toBeUndefined();
    expect(localStorage.getItem(LOOK_STORAGE_KEY)).toBeNull();
  });

  it("shows mode, color theme, and font, with the defaults selected", () => {
    render(<AppearanceSettings />);

    expect(screen.getByRole("group", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Look" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Color theme" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Font" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Density" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Soft/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Studio/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Inter Tight/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Comfortable/ })).toBeChecked();
  });

  it("reflects a saved choice", () => {
    root.dataset.palette = "clay";
    root.dataset.font = "geist";
    render(<AppearanceSettings />);

    expect(screen.getByRole("radio", { name: /Clay/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Geist/ })).toBeChecked();
  });

  it("applies and saves a new color theme and font", async () => {
    const user = userEvent.setup();
    render(<AppearanceSettings />);

    await user.click(screen.getByRole("radio", { name: /Sage/ }));
    expect(screen.getByRole("radio", { name: /Sage/ })).toBeChecked();
    expect(root.dataset.palette).toBe("sage");
    expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe("sage");

    await user.click(screen.getByRole("radio", { name: /Source Serif/ }));
    expect(screen.getByRole("radio", { name: /Source Serif/ })).toBeChecked();
    expect(root.dataset.font).toBe("serif");
    expect(localStorage.getItem(FONT_STORAGE_KEY)).toBe("serif");
  });

  it("returns to the default by clearing the saved choice", async () => {
    root.dataset.palette = "plum";
    const user = userEvent.setup();
    render(<AppearanceSettings />);

    await user.click(screen.getByRole("radio", { name: /Studio/ }));
    expect(root.dataset.palette).toBeUndefined();
    expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBeNull();
  });

  it("applies and saves compact density, and clears it for comfortable", async () => {
    const user = userEvent.setup();
    render(<AppearanceSettings />);

    await user.click(screen.getByRole("radio", { name: /^Compact/ }));
    expect(screen.getByRole("radio", { name: /^Compact/ })).toBeChecked();
    expect(root.dataset.density).toBe("compact");
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBe("compact");

    await user.click(screen.getByRole("radio", { name: /Comfortable/ }));
    expect(root.dataset.density).toBeUndefined();
    expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBeNull();
  });
});
