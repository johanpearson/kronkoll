// @vitest-environment jsdom
// Diagram (KK-65-B): staplar, ring och linje i SVG. Läsbara för skärmläsare som en lista med värden,
// och de fylls från noll första gången de syns, utom vid minskad rörelse.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BarChart, DonutChart, LineChart, RingChart, StackedBarChart } from "./Charts.tsx";
import { CountUp } from "./CountUp.tsx";

let observed: { callback: IntersectionObserverCallback; disconnect: ReturnType<typeof vi.fn> }[] = [];
const animate = vi.fn(() => ({}) as Animation);

beforeEach(() => {
  observed = [];
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  window.IntersectionObserver = vi.fn(function (callback: IntersectionObserverCallback) {
    const entry = { callback, disconnect: vi.fn() };
    observed.push(entry);
    return { observe: vi.fn(), disconnect: entry.disconnect };
  }) as unknown as typeof IntersectionObserver;
  Element.prototype.animate = animate;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  // @ts-expect-error jsdom saknar dem, och testerna lägger till dem själva.
  delete window.matchMedia;
  // @ts-expect-error jsdom saknar IntersectionObserver
  delete window.IntersectionObserver;
  // @ts-expect-error jsdom saknar Web Animations
  delete Element.prototype.animate;
});

/** formatSek använder hårda mellanslag. */
const text = (element: Element | null | undefined) => element?.textContent.replace(/\s/gu, " ");

/** Det som händer när diagrammet scrollas in i bild. */
function scrollIntoView(visible = true) {
  act(() => {
    for (const o of observed) o.callback([{ isIntersecting: visible } as IntersectionObserverEntry], {} as IntersectionObserver);
  });
}

const BARS = [
  { label: "sep.", valueMinor: 400_000 },
  { label: "okt.", valueMinor: 200_000 },
];

describe("BarChart", () => {
  it("är en bild med namn och en dold lista med värdena", () => {
    render(<BarChart label="Utgifter per månad" bars={BARS} />);
    const chart = screen.getByRole("img", { name: "Utgifter per månad" });
    expect(chart.querySelectorAll("rect")).toHaveLength(2);
    expect(text(screen.getByRole("list", { name: "Utgifter per månad" }))).toContain("okt.: 2 000,00 kr");
  });

  it("växer från noll en gång, när den först syns", () => {
    render(<BarChart label="Utgifter" bars={BARS} />);
    expect(animate).not.toHaveBeenCalled();
    scrollIntoView(false);
    expect(animate).not.toHaveBeenCalled();
    scrollIntoView();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate).toHaveBeenCalledWith([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], expect.objectContaining({ duration: 500 }));
    expect(observed[0]?.disconnect).toHaveBeenCalled();
  });

  it("står stilla vid minskad rörelse", () => {
    window.matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
    render(<BarChart label="Utgifter" bars={BARS} />);
    scrollIntoView();
    expect(observed).toHaveLength(0);
    expect(animate).not.toHaveBeenCalled();
  });

  it("växer direkt i en webbläsare utan IntersectionObserver", () => {
    // @ts-expect-error äldre webbläsare
    delete window.IntersectionObserver;
    render(<BarChart label="Utgifter" bars={BARS} />);
    expect(animate).toHaveBeenCalledTimes(2);
  });
});

describe("RingChart", () => {
  it("visar hur stor del av målet som är nådd, med texten i mitten", () => {
    render(<RingChart label="Mat" valueMinor={300_000} totalMinor={400_000} center="75 %" />);
    const ring = screen.getByRole("img", { name: /^Mat: 3\s000,00\skr av 4\s000,00\skr$/u });
    expect(ring.querySelector(".ui-ring-value")?.getAttribute("class")).toBe("ui-ring-value");
    expect(screen.getByText("75 %")).toBeDefined();
    scrollIntoView();
    expect(animate).toHaveBeenCalledOnce();
  });

  it("blir röd när målet är passerat", () => {
    render(<RingChart label="Mat" valueMinor={500_000} totalMinor={400_000} />);
    expect(screen.getByRole("img").querySelector(".ui-ring-value")?.getAttribute("class")).toBe("ui-ring-value ui-ring-over");
  });
});

describe("StackedBarChart (KK-22-B)", () => {
  const COLUMNS = [
    { label: "SEP", parts: [{ label: "Lön", valueMinor: 300_000, color: "blue" }, { label: "Övrigt", valueMinor: 100_000, color: "gold" }] },
    { label: "OKT", parts: [{ label: "Lön", valueMinor: 0, color: "blue" }, { label: "Övrigt", valueMinor: 0, color: "gold" }] },
  ];

  it("ritar delarna ovanpå varandra i sina färger, utan tomma delar, och listar dem som text", () => {
    render(<StackedBarChart label="Netto per månad" columns={COLUMNS} />);
    const chart = screen.getByRole("img", { name: "Netto per månad" });
    expect([...chart.querySelectorAll("rect")].map((r) => r.getAttribute("class"))).toEqual(["cat-blue", "cat-gold"]);
    const [salary, other] = [...chart.querySelectorAll("rect")];
    // Lönen ligger under övrigt och tar tre fjärdedelar av höjden.
    expect(Number(salary?.getAttribute("y"))).toBeGreaterThan(Number(other?.getAttribute("y")));
    expect(Number(salary?.getAttribute("height")) / (Number(salary?.getAttribute("height")) + Number(other?.getAttribute("height")))).toBeCloseTo(0.75);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent.replace(/\s/gu, " "))).toEqual(
      expect.arrayContaining(["SEP: Lön 3 000,00 kr, Övrigt 1 000,00 kr", "OKT: ingen inkomst"]),
    );
  });

  it("har en förklaring med namnen på delarna, och staplarna växer fram när de syns", () => {
    const { container } = render(<StackedBarChart label="Netto per månad" columns={COLUMNS} />);
    expect(container.querySelector(".ui-legend")?.textContent).toBe("LönÖvrigt");
    expect(container.querySelector(".ui-chart-labels")?.textContent).toBe("SEPOKT");
    scrollIntoView();
    expect(animate).toHaveBeenCalledTimes(2);
  });
});

describe("DonutChart (KK-66-A)", () => {
  const PARTS = [
    { label: "Boende", valueMinor: 600_000, color: "blue" },
    { label: "Mat", valueMinor: 300_000, color: "green" },
    { label: "Tomt", valueMinor: 0, color: "grey" },
  ];

  it("ritar ett segment per del i dess färg, utan delar som är noll, och listar värdena för skärmläsare", () => {
    render(<DonutChart label="Utfall" parts={PARTS} center={<span>9 000 kr</span>} />);
    const chart = screen.getByRole("img", { name: "Utfall" });
    const segments = [...chart.querySelectorAll(".ui-donut-segment")];
    expect(segments.map((s) => s.getAttribute("class"))).toEqual(["ui-donut-segment cat-blue", "ui-donut-segment cat-green"]);
    // Två tredjedelar och en tredjedel av omkretsen, minus mellanrummet.
    const lengths = segments.map((s) => Number(s.getAttribute("data-length")));
    expect(lengths[0]).toBeGreaterThan(lengths[1] ?? 0);
    expect(screen.getByText("9 000 kr")).toBeDefined();
    const values = screen.getAllByRole("listitem").map((li) => li.textContent.replace(/\s/gu, " "));
    expect(values).toEqual(["Boende: 6 000,00 kr", "Mat: 3 000,00 kr"]);
  });

  it("växer fram från noll när den först syns, ett segment i taget", () => {
    render(<DonutChart label="Utfall" parts={PARTS} />);
    expect(animate).not.toHaveBeenCalled();
    scrollIntoView();
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("ritar bara bakgrunden när allt är noll", () => {
    render(<DonutChart label="Tom" parts={[{ label: "Mat", valueMinor: 0, color: "green" }]} />);
    expect(screen.getByRole("img", { name: "Tom" }).querySelectorAll(".ui-donut-segment")).toHaveLength(0);
  });
});

describe("LineChart", () => {
  it("ritar en linje genom punkterna och listar dem för skärmläsare", () => {
    render(<LineChart label="Saldo" points={BARS} />);
    const chart = screen.getByRole("img", { name: "Saldo" });
    expect(chart.querySelector("polyline")?.getAttribute("points")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Saldo" }).children).toHaveLength(2);
    scrollIntoView();
    expect(animate).toHaveBeenCalledOnce();
  });
});

describe("CountUp (KK-65-B)", () => {
  it("räknar upp till beloppet men läser upp slutvärdet direkt", () => {
    vi.useFakeTimers();
    const { container } = render(<CountUp valueMinor={1_000_000} />);
    expect(screen.getByText("10 000,00 kr").className).toBe("ui-visually-hidden");
    const shown = container.querySelector("[aria-hidden]");
    expect(text(shown)).toBe("0,00 kr");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(text(shown)).toBe("10 000,00 kr");
  });

  it("räknar från det som visas till ett nytt värde, och klart inom den tid som anges (KK-60-C)", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<CountUp valueMinor={1_000_000} durationMs={250} />);
    const shown = container.querySelector("[aria-hidden]");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    rerender(<CountUp valueMinor={800_000} durationMs={250} />);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    const midway = Number((text(shown) ?? "").replace(/[^\d]/gu, "")) / 100;
    expect(midway).toBeGreaterThan(8_000);
    expect(midway).toBeLessThan(10_000);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(text(shown)).toBe("8 000,00 kr");
  });

  it("visar beloppet direkt vid minskad rörelse", () => {
    window.matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
    const { container } = render(<CountUp valueMinor={250_00} />);
    expect(text(container.querySelector("[aria-hidden]"))).toBe("250,00 kr");
  });
});
