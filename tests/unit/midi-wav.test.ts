import { describe, expect, it } from "vitest";
import { parseMidiMessage } from "../../src/input/midi";
import { encodeWav } from "../../src/engine/wav";

describe("midi", () => {
  it("treats note-on velocity 0 as release", () => {
    const offs: number[] = [];
    parseMidiMessage(new Uint8Array([0x90, 60, 0]), "mock", {
      noteOn: () => undefined,
      noteOff: (n) => offs.push(n),
      pedal: () => undefined,
      disconnected: () => undefined,
    });
    expect(offs).toEqual([60]);
  });
});

describe("wav export", () => {
  it("writes a readable stereo header", () => {
    const left = new Float32Array([0, 0.1, -0.1]);
    const right = new Float32Array([0, 0.05, -0.05]);
    const buf = encodeWav(left, right, 48000);
    const v = new DataView(buf);
    expect(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3))).toBe("RIFF");
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48000);
  });
});
