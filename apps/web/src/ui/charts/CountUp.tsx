// Ett belopp som räknas upp från noll när det visas (KK-65-B). Skärmläsare får slutvärdet direkt, och
// vid minskad rörelse visas det som det är.
import { formatSek } from "@kronkoll/domain";
import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../../design/motion.ts";
import { CHART_MS } from "./reveal.ts";

/** Räknar från det som visas till det nya värdet. Första gången från noll, och `durationMs` styr hur länge. */
export function CountUp(props: { valueMinor: number; className?: string; durationMs?: number }) {
  const target = props.valueMinor;
  const duration = props.durationMs ?? CHART_MS;
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? target : 0));
  const shownRef = useRef(shown);
  useEffect(() => {
    if (prefersReducedMotion()) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const from = shownRef.current;
    const tick = (now: number) => {
      start ??= now;
      const t = Math.min((now - start) / duration, 1);
      // Bromsar in mot slutet, som övriga animationer.
      shownRef.current = Math.round(from + (target - from) * (1 - (1 - t) ** 3));
      setShown(shownRef.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [target, duration]);
  return (
    <span className={props.className ?? "ui-amount"}>
      <span aria-hidden="true">{formatSek(shown)}</span>
      <span className="ui-visually-hidden">{formatSek(target)}</span>
    </span>
  );
}
