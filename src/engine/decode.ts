export interface WavPcm {
  channels: Float32Array[];
  sampleRate: number;
  frames: number;
}

export function decodeWav(buffer: ArrayBuffer): WavPcm {
  const view = new DataView(buffer);
  if (view.byteLength < 44) throw new Error("wav too small");
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  if (riff !== "RIFF" || wave !== "WAVE") throw new Error("not wav");
  let offset = 12;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOffset = 0;
  let dataSize = 0;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    if (id === "fmt ") {
      const format = view.getUint16(payload, true);
      if (format !== 1) throw new Error(`unsupported wav format ${format}`);
      channels = view.getUint16(payload + 2, true);
      sampleRate = view.getUint32(payload + 4, true);
      bits = view.getUint16(payload + 14, true);
    } else if (id === "data") {
      dataOffset = payload;
      dataSize = size;
      break;
    }
    offset = payload + size + (size & 1);
  }
  if (!channels || !sampleRate || bits !== 16 || !dataSize) throw new Error("unsupported wav layout");
  const frames = Math.floor(dataSize / (channels * 2));
  const out: Float32Array[] = Array.from({ length: channels }, () => new Float32Array(frames));
  let p = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const s = view.getInt16(p, true);
      out[c]![i] = s / 32768;
      p += 2;
    }
  }
  return { channels: out, sampleRate, frames };
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
