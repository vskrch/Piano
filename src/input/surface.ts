export interface SurfaceOrigin {
  left: number;
  top: number;
}

export interface ClientPoint {
  clientX: number;
  clientY: number;
}

export function localFromClient(clientX: number, clientY: number, origin: SurfaceOrigin): { x: number; y: number } {
  return { x: clientX - origin.left, y: clientY - origin.top };
}

export function acceptsPointer(button: number, pointerType: string): boolean {
  if (pointerType === "mouse" && button !== 0) return false;
  return Number.isFinite(button);
}

export function coalescedClientPoints(ev: ClientPoint & { getCoalescedEvents?: () => ClientPoint[] }): ClientPoint[] {
  const list = ev.getCoalescedEvents?.();
  if (list && list.length) return list.map((p) => ({ clientX: p.clientX, clientY: p.clientY }));
  return [{ clientX: ev.clientX, clientY: ev.clientY }];
}
