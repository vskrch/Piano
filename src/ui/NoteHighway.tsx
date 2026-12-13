import { memo, useEffect, useMemo, useRef } from "react";
import type { HandChoice } from "../learn/coach";
import type { PracticeProgram } from "../learn/lessons";
import type { KeyboardLayout } from "./geometry";
import { highwayBars, type HighwayView } from "./highway";

interface NoteHighwayProps {
  program: PracticeProgram;
  layout: KeyboardLayout;
  scope: { start: number; end: number };
  hand: HandChoice;
  stepIndex: number;
  speed: number;
  height: number;
  /** Seconds since the passage started while playback runs; null when the music waits for the player. */
  clock: (() => number | null) | null;
}

const COLORS = { RH: "#2eb88a", LH: "#8f7cff", auto: "#5b6478" };

/** Falling notes above the keys. Draws on a canvas; never touches the key layout or input path. */
export const NoteHighway = memo(function NoteHighway({ program, layout, scope, hand, stepIndex, speed, height, clock }: NoteHighwayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const keyX = useMemo(() => new Map(layout.keys.map((k) => [k.midi, k.rect])), [layout]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(layout.width * dpr);
    canvas.height = Math.round(height * dpr);
    const pxPerSec = Math.max(60, height / 2.5);
    let frame = 0;
    const draw = () => {
      const now = clock?.() ?? null;
      const view: HighwayView = { height, mode: now == null ? "follow" : "clock", stepIndex, nowSec: now ?? 0, pxPerSec, speed };
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, layout.width, height);
      for (const k of layout.keys) {
        if (k.black) continue;
        ctx.fillStyle = k.midi % 12 === 0 ? "rgba(229,183,78,0.10)" : "rgba(255,255,255,0.025)";
        ctx.fillRect(k.rect.x, 0, 1, height);
      }
      ctx.font = "700 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      for (const bar of highwayBars(program, layout, scope, hand, view, keyX)) {
        ctx.globalAlpha = bar.auto ? 0.55 : 1;
        ctx.fillStyle = bar.auto ? COLORS.auto : COLORS[bar.hand];
        ctx.beginPath();
        // Safari before 16 (older iPads) has no roundRect.
        if (typeof ctx.roundRect === "function") ctx.roundRect(bar.x, bar.y, bar.w, bar.h, Math.min(6, bar.w / 3));
        else ctx.rect(bar.x, bar.y, bar.w, bar.h);
        ctx.fill();
        if (bar.current) {
          ctx.strokeStyle = "#f7d682";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        if (!bar.auto && bar.h >= 16 && bar.w >= 12) {
          ctx.fillStyle = "#061a12";
          ctx.fillText(String(bar.finger), bar.x + bar.w / 2, bar.y + bar.h - 5);
        }
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(229,183,78,0.55)";
      ctx.fillRect(0, height - 2, layout.width, 2);
      if (clock) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [program, layout, scope.start, scope.end, hand, stepIndex, speed, height, clock, keyX]);

  return <canvas ref={canvasRef} className="highway" style={{ height, width: layout.width }} aria-hidden="true" />;
});
