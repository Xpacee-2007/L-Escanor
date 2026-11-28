import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { LEscanorChat } from "@/components/l-escanor-chat";

describe("SolarEclipseLogo", () => {
  it("renders full lockup with SOLAR SOVEREIGN identity", () => {
    const { container } = render(<SolarEclipseLogo variant="full" />);
    expect(screen.getByText("L-ESCANOR")).toBeInTheDocument();
    expect(screen.getByText("SOLAR SOVEREIGN")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("renders standalone symbol and compact icon variants as accessible SVGs", () => {
    const { rerender, container } = render(<SolarEclipseLogo variant="symbol" size="lg" />);
    const symbolSvg = container.querySelector("svg");
    expect(symbolSvg).toBeInTheDocument();
    expect(symbolSvg?.getAttribute("width")).toBe("64");

    rerender(<SolarEclipseLogo variant="icon" size="xs" />);
    const iconSvg = container.querySelector("svg");
    expect(iconSvg).toBeInTheDocument();
    expect(iconSvg?.getAttribute("width")).toBe("20");
  });
});

describe("ThemeProvider & ThemeToggle", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove("dark");
  });

  it("defaults to Obsidian dark theme, switches to Pearl Ivory light theme, and persists", () => {
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );

    expect(document.documentElement.classList.contains("dark")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^Light$/i }));

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem("l-escanor-theme-v1")).toBe("light");

    fireEvent.click(screen.getByRole("button", { name: /^Dark$/i }));

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("l-escanor-theme-v1")).toBe("dark");
  });
});

describe("Phase 1 SOLAR SOVEREIGN Chat UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove("dark");
    if (typeof window.ResizeObserver === "undefined") {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    }
  });

  it("renders SOLAR SOVEREIGN empty state, disables empty submit, and preserves prompt tools", async () => {
    render(
      <ThemeProvider>
        <LEscanorChat threadId="phase1-ui-test" />
      </ThemeProvider>,
    );

    const chatInput = await screen.findByPlaceholderText("Address L-Escanor...");
    expect(chatInput).toBeInTheDocument();
    expect(screen.getAllByText("SOLAR SOVEREIGN").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: /prompt builder/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /prompt rechecker/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cost advisor/i })).toBeInTheDocument();

    const submitButton = screen.getByRole("button", { name: /submit/i });
    expect(submitButton).toBeDisabled();

    fireEvent.change(chatInput, { target: { value: "2 + 2" } });
    expect(submitButton).not.toBeDisabled();
  });

  it("opens accessible mobile navigation dialog when menu button is clicked", async () => {
    render(
      <ThemeProvider>
        <LEscanorChat threadId="phase1-mobile-nav-test" />
      </ThemeProvider>,
    );

    await screen.findByPlaceholderText("Address L-Escanor...");
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
