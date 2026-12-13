export interface SmfNote {
  tick: number;
  channel: number;
  note: number;
  velocity: number;
  on: boolean;
}

export interface ParsedSmf {
  format: number;
  tracks: number;
  division: number;
  tempoUs: number;
  notes: SmfNote[];
}

function readVar(bytes: Uint8Array, i: { n: number }): number {
  let v = 0;
  for (;;) {
    const b = bytes[i.n++]!;
    v = (v << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return v;
  }
}

export function parseSmf(bytes: Uint8Array): ParsedSmf {
  const str = (o: number, n: number) => String.fromCharCode(...bytes.slice(o, o + n));
  if (str(0, 4) !== "MThd") throw new Error("missing MThd");
  const headerLen = (bytes[4]! << 24) | (bytes[5]! << 16) | (bytes[6]! << 8) | bytes[7]!;
  if (headerLen !== 6) throw new Error("bad header length");
  const format = (bytes[8]! << 8) | bytes[9]!;
  const tracks = (bytes[10]! << 8) | bytes[11]!;
  const division = (bytes[12]! << 8) | bytes[13]!;
  let offset = 14;
  const notes: SmfNote[] = [];
  let tempoUs = 500000;
  for (let t = 0; t < tracks; t++) {
    if (str(offset, 4) !== "MTrk") throw new Error("missing MTrk");
    const len = (bytes[offset + 4]! << 24) | (bytes[offset + 5]! << 16) | (bytes[offset + 6]! << 8) | bytes[offset + 7]!;
    const start = offset + 8;
    const end = start + len;
    const cur = { n: start };
    let tick = 0;
    let running = 0;
    while (cur.n < end) {
      tick += readVar(bytes, cur);
      let status = bytes[cur.n]!;
      if (status < 0x80) {
        status = running;
      } else {
        cur.n += 1;
        running = status;
      }
      if (status >= 0xf0) {
        // System/meta messages cancel running status. F0/F7 carry a varlen payload; FF carries
        // a type byte and payload. Legal sysex must not make an otherwise valid file unreadable.
        running = 0;
        if (status === 0xf0 || status === 0xf7) {
          const mlen = readVar(bytes, cur);
          cur.n += mlen;
          continue;
        }
        if (status === 0xff) {
          const type = bytes[cur.n++]!;
          const mlen = readVar(bytes, cur);
          if (type === 0x51 && mlen === 3) {
            tempoUs = (bytes[cur.n]! << 16) | (bytes[cur.n + 1]! << 8) | bytes[cur.n + 2]!;
          }
          cur.n += mlen;
          continue;
        }
        throw new Error(`unsupported status ${status}`);
      }
      const cmd = status & 0xf0;
      const channel = status & 0x0f;
      if (cmd === 0x90 || cmd === 0x80) {
        const note = bytes[cur.n++]!;
        const velocity = bytes[cur.n++]!;
        const on = cmd === 0x90 && velocity > 0;
        notes.push({ tick, channel, note, velocity, on });
      } else if (cmd === 0xb0 || cmd === 0xe0) {
        cur.n += 2;
      } else if (cmd === 0xc0 || cmd === 0xd0) {
        cur.n += 1;
      } else {
        throw new Error(`unsupported status ${status}`);
      }
    }
    offset = end;
  }
  return { format, tracks, division, tempoUs, notes };
}
