import { describe, expect, it } from "vitest";
import { excludedAccountSources } from "./income-sources.ts";

const income = (id: string, transactionDate: string, amountMinor: number) => ({ id, transactionDate, amountMinor });
const out = (id: string, accountName: string, transactionDate: string, amountMinor: number) => ({ id, accountName, transactionDate, amountMinor });

describe("var inkomsten kom ifrån: uteslutna konton (KK-53, KK-41-A)", () => {
  it("kopplar en inbetalning till ett uttag med motsatt belopp på ett uteslutet konto inom tre dagar", () => {
    const sources = excludedAccountSources([income("a", "2026-11-10", 500000)], [out("x", "Partners sparkonto", "2026-11-08", -500000)]);
    expect(sources.get("a")).toBe("Partners sparkonto");
  });

  it("kräver samma belopp och högst tre dagars avstånd", () => {
    const sources = excludedAccountSources(
      [income("fel-belopp", "2026-11-10", 500001), income("for-sent", "2026-11-15", 700000), income("tre-dagar", "2026-11-20", 100000)],
      [out("x", "Konto", "2026-11-10", -500000), out("y", "Konto", "2026-11-10", -700000), out("z", "Konto", "2026-11-17", -100000)],
    );
    expect([...sources.keys()]).toEqual(["tre-dagar"]);
  });

  it("ett uttag används högst en gång, den tidigaste inbetalningen först, och bland flera uttag vinner det närmaste", () => {
    const sources = excludedAccountSources(
      [income("a", "2026-11-10", 200000), income("b", "2026-11-12", 200000)],
      [out("x", "Konto X", "2026-11-12", -200000)],
    );
    // Båda ligger inom tre dagar, men uttaget räcker till en: den tidigaste inbetalningen går först, som i överföringspar.
    expect([...sources]).toEqual([["a", "Konto X"]]);
    const two = excludedAccountSources(
      [income("a", "2026-11-10", 200000), income("b", "2026-11-12", 200000)],
      [out("x", "Konto X", "2026-11-10", -200000), out("y", "Konto Y", "2026-11-12", -200000)],
    );
    expect(two.get("a")).toBe("Konto X");
    expect(two.get("b")).toBe("Konto Y");
  });

  it("utan uttag eller inbetalningar finns inga källor, och utgifter som inbetalning ignoreras", () => {
    expect(excludedAccountSources([], [out("x", "K", "2026-11-10", -1)]).size).toBe(0);
    expect(excludedAccountSources([income("a", "2026-11-10", 5)], []).size).toBe(0);
    expect(excludedAccountSources([income("neg", "2026-11-10", -5)], [out("x", "K", "2026-11-10", 5)]).size).toBe(0);
  });

  it("fyra dagar är för långt, och oavsett i vilken ordning uppgifterna kommer är resultatet detsamma", () => {
    expect(excludedAccountSources([income("a", "2026-11-14", 100)], [out("x", "K", "2026-11-10", -100)]).size).toBe(0);
    const items = [income("b", "2026-11-12", 200000), income("a", "2026-11-10", 200000)];
    const outgoing = [out("y", "Konto Y", "2026-11-12", -200000), out("x", "Konto X", "2026-11-10", -200000)];
    const forward = excludedAccountSources(items, outgoing);
    const backward = excludedAccountSources([...items].reverse(), [...outgoing].reverse());
    expect([...forward].sort()).toEqual([["a", "Konto X"], ["b", "Konto Y"]]);
    expect([...backward].sort()).toEqual([...forward].sort());
  });

  it("bland flera uttag tar den närmaste, och vid lika avstånd det med lägst id", () => {
    const near = excludedAccountSources([income("a", "2026-11-10", 100)], [out("far", "Långt", "2026-11-07", -100), out("near", "Nära", "2026-11-09", -100)]);
    expect(near.get("a")).toBe("Nära");
    const tie = excludedAccountSources([income("a", "2026-11-10", 100)], [out("y", "Y", "2026-11-09", -100), out("x", "X", "2026-11-11", -100)]);
    expect(tie.get("a")).toBe("X");
  });

  it("två inbetalningar samma dag tar uttagen i id-ordning", () => {
    const sources = excludedAccountSources([income("b", "2026-11-10", 100), income("a", "2026-11-10", 100)], [out("x", "Ett", "2026-11-10", -100)]);
    expect([...sources]).toEqual([["a", "Ett"]]);
  });
});
