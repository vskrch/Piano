import { useEffect, type RefObject } from "react";
import { pedalStep } from "./stand";

export const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Keeps the screen awake while open (feature-detected; refused requests are ignored). */
function useWakeLock(): void {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let closed = false;
    const request = () => {
      if (!navigator.wakeLock || document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((l) => {
        if (closed) void l.release().catch(() => undefined);
        else lock = l;
      }).catch(() => undefined);
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

/** What the full-screen practice sheets share: focus stays inside, the screen stays awake, and page-turner pedals step. */
export function useStandDialog(
  rootRef: RefObject<HTMLElement | null>,
  headingRef: RefObject<HTMLElement | null>,
  pedals: boolean,
  onStepBy: (delta: -1 | 1) => void,
): void {
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useWakeLock();
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const parent = root.parentElement;
    const siblings = parent ? [...parent.children].filter((el) => el !== root) : [];
    for (const el of siblings) el.setAttribute("inert", "");
    const focusables = () =>
      [...root.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(
        (el) => el.getClientRects().length > 0,
      );
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && root.contains(active);
      if (e.shiftKey && (!inside || active === first || active === headingRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !root.contains(e.target)) headingRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      for (const el of siblings) el.removeAttribute("inert");
    };
  }, []);
  useEffect(() => {
    if (!pedals) return;
    const onKey = (e: KeyboardEvent) => {
      const d = pedalStep(e);
      if (d == null) return;
      e.preventDefault();
      onStepBy(d);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pedals, onStepBy]);
}
