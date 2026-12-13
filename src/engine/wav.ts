export interface WavInfo {
  title?: string;
  artist?: string;
  comments?: string;
  copyright?: string;
  software?: string;
}

const INFO_IDS: Array<[keyof WavInfo, string]> = [
  ["title", "INAM"],
  ["artist", "IART"],
  ["comments", "ICMT"],
  ["copyright", "ICOP"],
  ["software", "ISFT"],
];

/** RIFF LIST/INFO payload. Every subchunk is padded to an even length. */
function infoPayload(info: WavInfo): Uint8Array | null {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [encoder.encode("INFO")];
  for (const [key, id] of INFO_IDS) {
    const value = info[key];
    if (!value) continue;
    const text = encoder.encode(value + "\0");
    const chunk = new Uint8Array(8 + text.length + (text.length & 1));
    for (let i = 0; i < 4; i++) chunk[i] = id.charCodeAt(i);
    new DataView(chunk.buffer).setUint32(4, text.length, true);
    chunk.set(text, 8);
    parts.push(chunk);
  }
  if (parts.length === 1) return null;
  const size = parts.reduce((total, part) => total + part.length, 0);
  const payload = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    payload.set(part, offset);
    offset += part.length;
  }
  return payload;
}

export function encodeWav(left: Float32Array, right: Float32Array, sampleRate: number, info?: WavInfo): ArrayBuffer {
  const frames = Math.min(left.length, right.length);
  const dataSize = frames * 4;
  const payload = info ? infoPayload(info) : null;
  const infoSize = payload ? 8 + payload.length : 0;
  const dataOffset = 44 + infoSize;
  const buf = new ArrayBuffer(dataOffset + dataSize);
  const v = new DataView(buf);
  const writeStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  v.setUint32(4, 36 + infoSize + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  let header = 36;
  if (payload) {
    writeStr(header, "LIST");
    v.setUint32(header + 4, payload.length, true);
    new Uint8Array(buf, header + 8, payload.length).set(payload);
    header += 8 + payload.length;
  }
  writeStr(header, "data");
  v.setUint32(header + 4, dataSize, true);
  let o = dataOffset;
  let clipped = 0;
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]!));
    const r = Math.max(-1, Math.min(1, right[i]!));
    if (Math.abs(left[i]!) > 1 || Math.abs(right[i]!) > 1) clipped += 1;
    v.setInt16(o, Math.round(l * 32767), true);
    v.setInt16(o + 2, Math.round(r * 32767), true);
    o += 4;
  }
  void clipped;
  return buf;
}
