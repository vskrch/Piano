import { MIDI_MAX, MIDI_MIN, isBlackKey } from "../music/pitch";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KeyGeom {
  midi: number;
  black: boolean;
  rect: Rect;
}

export interface KeyboardLayout {
  keys: KeyGeom[];
  width: number;
  height: number;
  whiteCount: number;
  blackCount: number;
}

export function whiteKeysIn(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let n = lo; n <= hi; n++) if (!isBlackKey(n)) out.push(n);
  return out;
}

export function layoutKeyboard(opts: {
  width: number;
  height: number;
  startMidi: number;
  endMidi: number;
  offsetY?: number;
}): KeyboardLayout {
  const start = Math.max(MIDI_MIN, opts.startMidi);
  const end = Math.min(MIDI_MAX, opts.endMidi);
  const whites = whiteKeysIn(start, end);
  const whiteW = opts.width / Math.max(1, whites.length);
  const blackW = whiteW * 0.6;
  const blackH = opts.height * 0.62;
  const y0 = opts.offsetY ?? 0;
  const keys: KeyGeom[] = [];
  whites.forEach((midi, i) => {
    keys.push({ midi, black: false, rect: { x: i * whiteW, y: y0, w: whiteW, h: opts.height } });
  });
  for (let midi = start; midi <= end; midi++) {
    if (!isBlackKey(midi)) continue;
    const prevWhite = midi - 1;
    const idx = whites.indexOf(prevWhite);
    if (idx < 0) continue;
    const x = (idx + 1) * whiteW - blackW / 2;
    keys.push({
      midi,
      black: true,
      rect: {
        x: Math.max(0, x),
        y: y0,
        w: Math.min(blackW, opts.width - Math.max(0, x)),
        h: blackH,
      },
    });
  }
  return {
    keys,
    width: opts.width,
    height: opts.height + y0,
    whiteCount: whites.length,
    blackCount: keys.filter((k) => k.black).length,
  };
}

export function layoutDualRow(opts: {
  width: number;
  height: number;
  leftStart: number;
  rightStart: number;
  octaves: number;
}): KeyboardLayout {
  const rowH = opts.height / 2;
  const span = opts.octaves * 12;
  const top = layoutKeyboard({
    width: opts.width,
    height: rowH,
    startMidi: opts.rightStart,
    endMidi: Math.min(MIDI_MAX, opts.rightStart + span),
    offsetY: 0,
  });
  const bottom = layoutKeyboard({
    width: opts.width,
    height: rowH,
    startMidi: opts.leftStart,
    endMidi: Math.min(MIDI_MAX, opts.leftStart + span),
    offsetY: rowH,
  });
  return {
    keys: [...top.keys, ...bottom.keys],
    width: opts.width,
    height: opts.height,
    whiteCount: top.whiteCount + bottom.whiteCount,
    blackCount: top.blackCount + bottom.blackCount,
  };
}

export function hitTest(layout: KeyboardLayout, x: number, y: number): number | null {
  for (const k of layout.keys) {
    if (!k.black) continue;
    const r = k.rect;
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return k.midi;
  }
  for (const k of layout.keys) {
    if (k.black) continue;
    const r = k.rect;
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return k.midi;
  }
  return null;
}

export function keyAt(layout: KeyboardLayout, x: number, y: number): KeyGeom | null {
  const midi = hitTest(layout, x, y);
  if (midi == null) return null;
  for (const k of layout.keys) {
    if (k.midi !== midi) continue;
    const r = k.rect;
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return k;
  }
  return null;
}

export function traversedKeys(layout: KeyboardLayout, x0: number, y0: number, x1: number, y1: number): number[] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / 2));
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const midi = hitTest(layout, x0 + (dx * i) / steps, y0 + (dy * i) / steps);
    if (midi == null) continue;
    if (out[out.length - 1] !== midi) out.push(midi);
  }
  return out;
}

export function fullRangeCounts(): { white: number; black: number } {
  let white = 0;
  let black = 0;
  for (let n = MIDI_MIN; n <= MIDI_MAX; n++) {
    if (isBlackKey(n)) black += 1;
    else white += 1;
  }
  return { white, black };
}
