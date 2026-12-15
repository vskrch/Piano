import { afterEach, describe, expect, it, vi } from "vitest";
import { analysisMethodText } from "../../src/learn/songAnalysis";
import type { TranscriptionResult } from "../../src/learn/transcribe";

type Summary = TranscriptionResult["summary"];
const summary = (extra: Partial<Summary> = {}) => ({ ...extra }) as Summary;

describe("analysisMethodText", () => {
  it("confirms an on-device AI transcription", () => {
    expect(analysisMethodText("ai", summary())).toBe("Transcribed with on-device AI.");
  });

  it("names the missing vocal models when the AI ran without them", () => {
    const text = analysisMethodText("ai", summary({ vocalModelError: "offline" }));
    expect(text).toContain("the vocal models could not load");
    expect(text).toContain("analyse again for the sung tune");
  });

  it("tells the learner to reload when basic detection was used, with the reason", () => {
    expect(analysisMethodText("basic", summary(), "Failed to fetch dynamically imported module")).toBe(
      "The on-device AI could not run, so basic note detection was used. It is much less accurate on real songs. Reload the page (or reopen the installed app) and analyse again. (Failed to fetch dynamically imported module)",
    );
  });

  it("truncates a long reason to 100 characters with an ellipsis", () => {
    const text = analysisMethodText("basic", summary(), "x".repeat(300));
    expect(text.endsWith(` (${"x".repeat(99)}…)`)).toBe(true);
  });

  it("omits the parentheses when there is no reason", () => {
    expect(analysisMethodText("basic", summary())).toBe(
      "The on-device AI could not run, so basic note detection was used. It is much less accurate on real songs. Reload the page (or reopen the installed app) and analyse again.",
    );
  });

  it("names the cloud service when it transcribed the map", () => {
    expect(analysisMethodText("cloud", summary())).toBe(
      "Transcribed with a cloud service. Its confidence is not calibrated here, so check every phrase by ear.",
    );
  });

  it("says the recording stayed on this device when the cloud could not be used", () => {
    expect(analysisMethodText("ai", summary(), undefined, "Cloud transcription: the service answered 500.")).toBe(
      "Transcribed with on-device AI. Cloud transcription was not used (Cloud transcription: the service answered 500), so this device transcribed the recording.",
    );
    const long = analysisMethodText("ai", summary(), undefined, "x".repeat(300));
    expect(long).toContain(`(${"x".repeat(99)}…)`);
  });

  it("says the sample fell back instead of showing nothing", () => {
    expect(analysisMethodText("sample", summary(), "boom")).toBe(
      "The on-device AI could not run, so the sample used basic note detection; uploaded songs would be much less accurate. Reload the page (or reopen the installed app) and try again. (boom)",
    );
  });
});

describe("transcribe worker fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.restoreAllMocks();
  });

  const run = async (kind: "file" | "sample") => {
    const posted: unknown[] = [];
    const self = { postMessage: (message: unknown) => posted.push(message), onmessage: null as null | ((event: { data: unknown }) => Promise<void>) };
    vi.stubGlobal("self", self);
    // The model weights and wasm backend are the network boundary: loading them fails the way a removed chunk does.
    vi.doMock("../../src/learn/modelTranscription", () => ({
      loadSongModels: async () => {
        throw new Error("Failed to fetch dynamically imported module: /assets/modelTranscription-old.js");
      },
      transcribeWithModel: () => undefined,
      disposeSongModels: () => undefined,
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await import("../../src/learn/transcribe.worker");
    const { synthesizeDemoMelodyPcm } = await import("../../src/learn/transcribe");
    const { pcm } = synthesizeDemoMelodyPcm(22_050);
    await self.onmessage!({ data: kind === "file" ? { kind, pcm, sampleRate: 22_050, title: "t" } : { kind, sampleRate: 22_050, title: "t" } });
    return { posted, warn };
  };

  it.each([["file", "basic"], ["sample", "sample"]] as const)("reports why the AI failed for a %s", async (kind, method) => {
    const { posted, warn } = await run(kind);
    const done = posted.at(-1) as { method: string; reason?: string };
    expect(done.method).toBe(method);
    expect(done.reason).toContain("Failed to fetch dynamically imported module");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Song Lab on-device AI unavailable"));
  });
});
