import { describe, expect, it } from "vitest";
import { MidiFifo, parseMidiMessage } from "../../src/input/midi";
import { encodeWav } from "../../src/engine/wav";
import { decodeWav } from "../../src/engine/decode";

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

  it("routes All Sound Off and All Notes Off from hardware", () => {
    const calls: string[] = [];
    const handlers = {
      noteOn: () => undefined,
      noteOff: () => undefined,
      pedal: () => undefined,
      allNotesOff: (portId: string) => calls.push(portId),
      disconnected: () => undefined,
    };
    parseMidiMessage(new Uint8Array([0xb0, 120, 0]), "p1", handlers);
    parseMidiMessage(new Uint8Array([0xb0, 123, 0]), "p2", handlers);
    expect(calls).toEqual(["p1", "p2"]);
  });

  it("clears queued notes for one disconnected port only", () => {
    const fifo = new MidiFifo();
    const a = fifo.attack("a", 0, 60);
    const b = fifo.attack("b", 0, 64);
    expect(fifo.clearPort("a")).toEqual([a]);
    expect(fifo.release("b", 0, 64)).toBe(b);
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

  it("carries attribution in a LIST/INFO chunk without breaking the PCM", () => {
    const left = new Float32Array([0, 0.1, -0.1]);
    const right = new Float32Array([0, 0.05, -0.05]);
    const buf = encodeWav(left, right, 48000, {
      artist: "Alexander Holm",
      copyright: "CC BY 3.0",
      comments: "Salamander Grand Piano",
    });
    const text = new TextDecoder().decode(new Uint8Array(buf));
    expect(text).toContain("LIST");
    expect(text).toContain("IART");
    expect(text).toContain("Alexander Holm");
    expect(text).toContain("ICOP");
    expect(text).toContain("CC BY 3.0");
    const decoded = decodeWav(buf);
    expect(decoded.frames).toBe(3);
    expect(decoded.channels[0]![1]).toBeCloseTo(0.1, 4);
  });
});
