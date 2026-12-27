import type { HeardEvent, Tuning } from "./detector";

/** Wraps cents into (-50, 50]. */
function wrapCents(c: number): number {
  return c - 100 * Math.ceil(c / 100 - 0.5);
}

/**
 * The tuning that makes a strike of the key marked `expectedMidi` (middle C by default) read as that key.
 * The event may have been heard under any tuning: its own transpose and cents are folded in.
 */
export function tuningFromStrike(event: HeardEvent, expectedMidi = 60): Tuning & { heard: number } {
  let heard = expectedMidi;
  let best = -1;
  for (const note of event.notes) {
    const s = event.salience.get(note) ?? 0;
    if (s > best) {
      best = s;
      heard = note;
    }
  }
  const transpose = Math.max(-12, Math.min(12, (event.transpose ?? 0) + heard - expectedMidi));
  const cents = wrapCents(event.cents?.get(heard) ?? 0);
  return { transpose, cents, heard };
}
