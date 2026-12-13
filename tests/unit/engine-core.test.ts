import { describe, expect, it } from "vitest";
import { Ownership } from "../../src/engine/ownership";
import { PolyphonyAllocator } from "../../src/engine/polyphony";
import { PointerRouter } from "../../src/input/pointers";
import { rejectConstantPressure, velocityFromPosition } from "../../src/input/velocity";
import { beatFrame, beatDurationSec } from "../../src/clock/transport";
import { writeSmf } from "../../src/takes/journal";
import { decodeWav } from "../../src/engine/decode";
import { renderVoice, peakAbs } from "../../src/engine/pcm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("ownership", () => {
  it("same pitch releases independently", () => {
    const o = new Ownership();
    o.attack("a", 60, "main");
    o.attack("b", 60, "main");
    expect(o.release("a")).toBe("stopped");
    expect(o.active().map((s) => s.tokenId)).toEqual(["b"]);
  });

  it("pedal lift preserves held strikes", () => {
    const o = new Ownership();
    o.pedalDown("panel");
    o.attack("a", 60, "main");
    expect(o.release("a")).toBe("latched");
    o.attack("b", 64, "main");
    const released = o.pedalUp("panel");
    expect(released).toEqual(["a"]);
    expect(o.active().map((s) => s.tokenId)).toEqual(["b"]);
  });
});

describe("polyphony", () => {
  it("keeps 48 and steals the 49th", () => {
    const a = new PolyphonyAllocator(48);
    for (let i = 0; i < 48; i++) a.allocate(`t${i}`, "main", 0.5, i);
    expect(a.count).toBe(48);
    const r = a.allocate("t48", "main", 0.5, 48);
    expect(a.count).toBe(48);
    expect(r.stolen).toBeTruthy();
    expect(a.steals).toBe(1);
  });
});

describe("pointers", () => {
  it("caps pointer traces instead of retaining a session-long history", () => {
    const router = new PointerRouter({ down: () => undefined, up: () => undefined }, () => 60, () => 96);
    for (let i = 0; i < 3000; i++) {
      router.down(i, 10, 10);
      router.up(i);
    }
    expect(router.traces.length).toBeLessThanOrEqual(2048);
    router.panic();
    expect(router.traces).toHaveLength(0);
  });

  it("drops stale moves after cancel and re-arms only while still touching", () => {
    const events: string[] = [];
    const router = new PointerRouter({
      down: (_id, note) => events.push("on " + note), up: () => events.push("off"),
    }, x => x < 0 ? null : x < 20 ? 60 : 62, () => 96);
    router.down(1, 10, 10);
    router.move(1, -2, 10);
    router.move(1, 32, 10);
    router.cancel(1);
    router.move(1, 10, 10);
    expect(events).toEqual(["on 60", "off", "on 60", "off", "on 62", "off"]);
    expect(router.heldMidis()).toEqual([]);
  });

  it("two pointers on one key produce independent tokens", () => {
    const downs: string[] = [];
    const ups: string[] = [];
    const router = new PointerRouter(
      {
        down: (id) => downs.push(id),
        up: (id) => ups.push(id),
      },
      () => 60,
      () => 96,
    );
    router.down(1, 10, 10);
    router.down(2, 10, 10);
    router.up(1);
    expect(downs).toHaveLength(2);
    expect(ups).toEqual([downs[0]]);
  });
});

describe("velocity", () => {
  it("stays in 1..127 and position is repeatable", () => {
    expect(velocityFromPosition(0, 100, "medium")).toBe(1);
    expect(velocityFromPosition(100, 100, "medium")).toBe(127);
    expect(velocityFromPosition(40, 100, "medium")).toBe(velocityFromPosition(40, 100, "medium"));
  });
  it("rejects constant 0.5 pressure", () => {
    expect(rejectConstantPressure([0.5, 0.5, 0.5])).toBe(true);
    expect(rejectConstantPressure([0.2, 0.4, 0.8])).toBe(false);
  });
});

describe("clock", () => {
  it("beat frames match analytic positions at 11, 120, 280", () => {
    for (const bpm of [11, 120, 280]) {
      const f = beatFrame(4, bpm, 4, 48000);
      const analytic = Math.round(4 * beatDurationSec(bpm, 4) * 48000);
      expect(f).toBe(analytic);
    }
  });
});

describe("smf", () => {
  it("writes a header an independent reader can see", () => {
    const bytes = writeSmf(
      [
        { serial: 1, t: 0, kind: "on", note: 60, velocity: 96 },
        { serial: 2, t: 500, kind: "off", note: 60 },
      ],
      120,
    );
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("MThd");
    expect(bytes.includes(0x90)).toBe(true);
  });
});

describe("fixture render", () => {
  it("rejects a WAV whose data chunk runs past the buffer", () => {
    const wav = readFileSync(resolve("public/packs/fixture-sine/samples/k60.wav"));
    const cut = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength - 64);
    expect(() => decodeWav(cut)).toThrow(/shorter than header/);
  });

  it("offline render is stereo and velocity changes level", () => {
    const wav = readFileSync(resolve("public/packs/fixture-sine/samples/k60.wav"));
    const pcm = decodeWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
    expect(pcm.channels.length).toBe(2);
    const zone = {
      id: "z",
      asset: "k60.wav",
      lokey: 60,
      hikey: 60,
      lovel: 1,
      hivel: 127,
      root: 60,
      cents: 0,
      gain_db: 0,
      amp_veltrack: 100,
      release_sec: 0.05,
      rt_decay: 0,
      pitch_keytrack: 100,
      trigger: "attack" as const,
      loop_start: null,
      loop_end: null,
      offset: 0,
    };
    const quiet = renderVoice({ sample: pcm, zone, sounding: 60, velocity: 20, a4Hz: 440, holdFrames: 2000, outRate: 48000 });
    const loud = renderVoice({ sample: pcm, zone, sounding: 60, velocity: 120, a4Hz: 440, holdFrames: 2000, outRate: 48000 });
    expect(peakAbs(loud.left)).toBeGreaterThan(peakAbs(quiet.left));
    expect(peakAbs(loud.right)).toBeGreaterThan(0);
  });
});
