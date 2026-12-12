import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function writeTone(path: string, mutate = false, short = false) {
  const rate = 8000;
  const frames = short ? 100 : 200;
  const dataSize = frames * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < frames; i++) buf.writeInt16LE(1000, 44 + i * 2);
  if (mutate) buf.writeInt16LE(1001, 44 + 10 * 2);
  writeFileSync(path, buf);
}

describe("pcm_compare", () => {
  it("fails one-sample and length errors and passes identical files", () => {
    const dir = mkdtempSync(join(tmpdir(), "pcm-"));
    const a = join(dir, "a.wav");
    const b = join(dir, "b.wav");
    const c = join(dir, "c.wav");
    const d = join(dir, "d.wav");
    writeTone(a);
    writeTone(b);
    writeTone(c, true);
    writeTone(d, false, true);
    const ok = spawnSync("python3", ["tools/pcm_compare.py", a, b], { encoding: "utf8" });
    const sample = spawnSync("python3", ["tools/pcm_compare.py", a, c], { encoding: "utf8" });
    const len = spawnSync("python3", ["tools/pcm_compare.py", a, d], { encoding: "utf8" });
    expect(ok.status).toBe(0);
    expect(sample.status).not.toBe(0);
    expect(len.status).not.toBe(0);
    expect(readFileSync(a).equals(readFileSync(b))).toBe(true);
  });
});
