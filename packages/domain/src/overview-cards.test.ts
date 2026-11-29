import { describe, expect, it } from "vitest";
import { defaultCardLayout, moveCard, moveCardTo, normalizeCardLayout, OVERVIEW_CARD_IDS, setCardVisible } from "./overview-cards.ts";

describe("kort på översikten (KK-61-A)", () => {
  it("standard: alla kort på, i ordningen i kravet", () => {
    expect(defaultCardLayout()).toEqual(OVERVIEW_CARD_IDS.map((id) => ({ id, visible: true })));
    expect(OVERVIEW_CARD_IDS).toEqual(["left", "categories", "balance-history", "comparison", "upcoming", "largest", "buffer", "trend"]);
  });

  it("tomt eller ogiltigt värde ger standard", () => {
    for (const bad of [null, undefined, "x", 3, {}, []]) expect(normalizeCardLayout(bad)).toEqual(defaultCardLayout());
  });

  it("behåller användarens ordning och av/på, och lägger till nya kort sist som på", () => {
    const saved = [
      { id: "trend", visible: true },
      { id: "left", visible: false },
    ];
    const layout = normalizeCardLayout(saved);
    expect(layout.map((c) => c.id)).toEqual(["trend", "left", "categories", "balance-history", "comparison", "upcoming", "largest", "buffer"]);
    expect(layout.find((c) => c.id === "left")?.visible).toBe(false);
    expect(layout.filter((c) => c.visible)).toHaveLength(7);
  });

  it("släpper okända kort, dubbletter och poster som inte är kort", () => {
    const layout = normalizeCardLayout([{ id: "okänd", visible: true }, { id: "buffer", visible: false }, { id: "buffer", visible: true }, "left", null, { id: "left" }]);
    expect(layout.map((c) => c.id)).toEqual(["buffer", "left", "categories", "balance-history", "comparison", "upcoming", "largest", "trend"]);
    expect(layout[0]).toEqual({ id: "buffer", visible: false });
    // visible saknas: kortet är på.
    expect(layout.find((c) => c.id === "left")?.visible).toBe(true);
  });

  it("flyttar ett kort ett steg upp eller ner, men inte förbi ändarna", () => {
    const layout = defaultCardLayout();
    expect(moveCard(layout, "categories", -1).map((c) => c.id).slice(0, 2)).toEqual(["categories", "left"]);
    expect(moveCard(layout, "left", 1).map((c) => c.id).slice(0, 2)).toEqual(["categories", "left"]);
    expect(moveCard(layout, "left", -1)).toEqual(layout);
    expect(moveCard(layout, "trend", 1)).toEqual(layout);
    // Ändrar inte indata.
    expect(layout[0]?.id).toBe("left");
  });

  it("flyttar ett kort till en plats för dra och släpp, och ignorerar ogiltiga platser", () => {
    const layout = defaultCardLayout();
    expect(moveCardTo(layout, "trend", 0).map((c) => c.id).slice(0, 3)).toEqual(["trend", "left", "categories"]);
    expect(moveCardTo(layout, "left", 7).map((c) => c.id).slice(-2)).toEqual(["trend", "left"]);
    for (const index of [-1, 8, 1.5]) expect(moveCardTo(layout, "left", index)).toEqual(layout);
    expect(moveCardTo(layout, "okänd" as never, 2)).toEqual(layout);
  });

  it("slår av och på ett kort", () => {
    const off = setCardVisible(defaultCardLayout(), "buffer", false);
    expect(off.find((c) => c.id === "buffer")?.visible).toBe(false);
    expect(setCardVisible(off, "buffer", true)).toEqual(defaultCardLayout());
  });
});
