/** Pure helper for the step card (lazy panels only). */

/** Labels of the next (up to 3) steps after `index`, never past the `remaining` steps left in the scope. */
export function thenLabels(steps: readonly { label: string }[], index: number, remaining: number): string[] {
  return steps.slice(index + 1, index + 1 + Math.max(0, Math.min(3, remaining))).map((s) => s.label);
}
