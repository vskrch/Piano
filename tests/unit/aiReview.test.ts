import { afterEach, describe, expect, it, vi } from "vitest";
import { askReviewer, buildReviewMessages, parseReviewReply } from "../../src/learn/aiReview";
import type { PracticeProgram, PracticeStep } from "../../src/learn/lessons";

function step(index: number, notes: number[], extra: Partial<PracticeStep> = {}): PracticeStep {
  return { index, actIndex: 0, notes, cues: [], label: `LABEL-${index}`, startMs: index * 500, durationMs: 500, velocity: 80, ...extra };
}

function program(count: number): PracticeProgram {
  return {
    id: "FILE-song.mp3", title: "SECRET TITLE", subtitle: "secret.mp3", source: "audio", level: "Custom", bpm: 120,
    keySignature: "D Major", suggestedStartMidi: 60, handTip: "", acts: [],
    steps: Array.from({ length: count }, (_, i) => step(i, [60 + (i % 12)], i === 10 ? { reviewReason: "Lead and note detectors disagree", durationMs: 750 } : {})),
  };
}

const user = (messages: ReturnType<typeof buildReviewMessages>) => JSON.parse(messages[1]!.content) as Record<string, unknown>;

describe("buildReviewMessages", () => {
  it("sends only note names and timings: no title, file name, labels or audio", () => {
    const text = JSON.stringify(buildReviewMessages(program(20), 10, { keySignature: "D Major", saPitchClass: 2 }));
    for (const leak of ["SECRET", "FILE-song", "secret.mp3", "LABEL-", "base64", "audio/"]) expect(text).not.toContain(leak);
    expect(text).toContain("cannot hear audio");
  });

  it("windows six steps either side and describes the flagged step", () => {
    const features = user(buildReviewMessages(program(20), 10, { keySignature: "D Major", saPitchClass: 2 }));
    expect(features.before).toEqual(["E4", "F4", "F#4", "G4", "G#4", "A4"].map(n => ({ notes: [n], beats: 1 })));
    expect(features.flagged).toEqual({ notes: ["A#4"], beats: 1.5, reason: "Lead and note detectors disagree" });
    expect(features.after).toEqual(["B4", "C4", "C#4", "D4", "D#4", "E4"].map(n => ({ notes: [n], beats: 1 })));
    expect(features).toMatchObject({ bpm: 120, key: "D Major", sa: "D" });
  });

  it("clips the window at the song edges and omits unknown key and Sa", () => {
    const features = user(buildReviewMessages(program(3), 0));
    expect(features.before).toEqual([]);
    expect((features.after as unknown[]).length).toBe(2);
    expect(features).not.toHaveProperty("key");
    expect(features).not.toHaveProperty("sa");
    expect(() => buildReviewMessages(program(3), 9)).toThrow("Select a step");
  });
});

describe("buildReviewMessages evidence", () => {
  /** A tune of `copies` repeated phrases, each followed by a distinct two-note tail. */
  const TUNE = [64, 67, 69, 67, 64, 62, 60, 62];
  function tune(copies: number): PracticeProgram {
    const steps = Array.from({ length: copies }, (_, c) => [...TUNE, 55 + c % 7, 58 + c % 5].map(midi => ({ midi, c }))).flat()
      .map(({ midi }, i) => step(i, [midi], {}));
    steps.forEach(s => { s.cues = [{ midi: s.notes[0]!, note: "x", finger: 1, hand: "RH" }]; });
    return { ...program(0), steps };
  }

  it("sends the true-octave strike pitches for the flagged step and its neighbours", () => {
    const p = program(5);
    p.steps[2] = step(2, [60], { strikes: [{ midi: 36, startMs: 0, durationMs: 500, velocity: 80 }], reviewReason: "Weak pitch evidence" });
    p.steps[3] = step(3, [61], { strikes: [{ midi: 85, startMs: 0, durationMs: 500, velocity: 80 }, { midi: 49, startMs: 0, durationMs: 500, velocity: 80 }] });
    const features = user(buildReviewMessages(p, 2));
    expect((features.flagged as { notes: string[] }).notes).toEqual(["C2"]);
    expect((features.after as { notes: string[] }[])[0]!.notes).toEqual(["C#6", "C#3"]);
    expect((features.before as { notes: string[] }[])[1]!.notes).toEqual(["C#4"]);
  });

  it("adds repeats of the flagged phrase, marking a flagged repeat, and counts note use over unflagged notes", () => {
    const p = tune(3);
    p.steps[3]!.reviewReason = "Weak pitch evidence";
    p.steps[3]!.notes = [72];
    p.steps[3]!.cues = [{ midi: 72, note: "x", finger: 1, hand: "RH" }];
    p.steps[13]!.reviewReason = "Weak pitch evidence";
    const features = user(buildReviewMessages(p, 3)) as { repeats: unknown[]; noteUse: Record<string, number> };
    expect(features.repeats).toEqual([{ note: "G4", flagged: true }, { note: "G4" }]);
    expect(features.noteUse).toMatchObject({ E: 6, G: 5 });
    expect(Object.values(features.noteUse).reduce((a, b) => a + b, 0)).toBe(p.steps.filter(s => !s.reviewReason).length);
  });

  it("explains the repeats and note use to the model", () => {
    const system = buildReviewMessages(program(20), 10)[0]!.content;
    expect(system).toContain("`repeats`");
    expect(system).toContain("`noteUse`");
    expect(system).toContain("phrase");
  });

  it("keeps the request under 4 KB for a 2,000-step song", () => {
    const p = tune(200);
    p.steps[3]!.reviewReason = "Weak pitch evidence";
    const message = buildReviewMessages(p, 3)[1]!.content;
    expect(JSON.parse(message).repeats).toHaveLength(3);
    expect(new TextEncoder().encode(message).length).toBeLessThan(4096);
  });
});

describe("parseReviewReply", () => {
  it("accepts a good reply and trims the reason to 280 characters", () => {
    expect(parseReviewReply('{"choice":"alt","midi":64,"confidence":0.6,"reason":"  Fits the E minor run. "}'))
      .toEqual({ choice: "alt", midi: 64, confidence: 0.6, reason: "Fits the E minor run." });
    expect(parseReviewReply(`{"choice":"keep","confidence":1,"reason":"${"x".repeat(400)}"}`).reason).toHaveLength(280);
  });

  it("ignores a null midi on non-alt choices", () => {
    expect(parseReviewReply('{"choice":"cannot-tell","midi":null,"confidence":0,"reason":"Too little context"}'))
      .toEqual({ choice: "cannot-tell", confidence: 0, reason: "Too little context" });
  });

  it("extracts the first JSON object from fences and surrounding prose, including braces in strings", () => {
    const reply = 'Sure!\n```json\n{"choice":"ornament","confidence":0.4,"reason":"A slide {into} G"}\n```\nHope that helps {x}';
    expect(parseReviewReply(reply)).toEqual({ choice: "ornament", confidence: 0.4, reason: "A slide {into} G" });
    expect(parseReviewReply('{"choice":"keep","confidence":0.9,"reason":"a \\"quoted\\" \\\\ word"}').reason).toBe('a "quoted" \\ word');
  });

  it("skips braces in prose or a reasoning preamble until an object is a valid review", () => {
    const answer = '{"choice":"keep","confidence":0.8,"reason":"Fits"}';
    const expected = { choice: "keep", confidence: 0.8, reason: "Fits" };
    expect(parseReviewReply(`Here is my answer {as requested}: ${answer}`)).toEqual(expected);
    expect(parseReviewReply(`<think>The chord {C,E,G} fits {"choice":"nope"}</think>${answer}`)).toEqual(expected);
  });

  it.each([
    ["no object", "I think it is E4."],
    ["unterminated object", '{"choice":"keep"'],
    ["bad JSON", "{choice: keep}"],
    ["an array", "[1,2]"],
    ["unknown choice", '{"choice":"maybe","confidence":0.5,"reason":"x"}'],
    ["confidence above 1", '{"choice":"keep","confidence":1.2,"reason":"x"}'],
    ["negative confidence", '{"choice":"keep","confidence":-0.1,"reason":"x"}'],
    ["string confidence", '{"choice":"keep","confidence":"high","reason":"x"}'],
    ["missing reason", '{"choice":"keep","confidence":0.5}'],
    ["blank reason", '{"choice":"keep","confidence":0.5,"reason":"  "}'],
    ["alt without midi", '{"choice":"alt","confidence":0.5,"reason":"x"}'],
    ["midi below range", '{"choice":"alt","midi":20,"confidence":0.5,"reason":"x"}'],
    ["midi above range", '{"choice":"alt","midi":109,"confidence":0.5,"reason":"x"}'],
    ["only invalid candidates", 'x {a} {"choice":"maybe","confidence":0.5,"reason":"x"}'],
    ["fractional midi", '{"choice":"alt","midi":60.5,"confidence":0.5,"reason":"x"}'],
  ])("rejects %s", (_name, reply) => {
    expect(() => parseReviewReply(reply)).toThrow(Error);
  });
});

const GOOD = '{"choice":"alt","midi":64,"confidence":0.7,"reason":"Fits the run"}';
const ok = (content: unknown = GOOD) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const messages = buildReviewMessages(program(20), 10);
const config = { baseUrl: "https://api.openai.com/v1", model: "gpt-x", apiKey: "sk-test" };

function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const fn = vi.fn(impl);
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("askReviewer", () => {
  it("keeps a query string such as Azure's api-version while adding /chat/completions to the path", async () => {
    const fetchFn = stubFetch(async () => ok());
    await askReviewer({ ...config, baseUrl: "https://r.openai.azure.com/openai/deployments/d/?api-version=2024-10-21" }, messages);
    expect(fetchFn.mock.calls[0]![0]).toBe("https://r.openai.azure.com/openai/deployments/d/chat/completions?api-version=2024-10-21");
  });

  it("does not follow redirects or send a referrer", async () => {
    const fetchFn = stubFetch(async () => ok());
    await askReviewer(config, messages);
    expect(fetchFn.mock.calls[0]![1]).toMatchObject({ redirect: "error", referrerPolicy: "no-referrer" });
  });

  it("joins content parts, reports a refusal and rejects an oversized body", async () => {
    stubFetch(async () => ok([{ type: "text", text: GOOD.slice(0, 20) }, "", { type: "text", text: GOOD.slice(20) }, null]));
    await expect(askReviewer(config, messages)).resolves.toMatchObject({ choice: "alt", midi: 64 });
    stubFetch(async () => new Response(JSON.stringify({ choices: [{ message: { content: null, refusal: "no" } }] })));
    await expect(askReviewer(config, messages)).rejects.toThrow("The model declined to answer.");
    stubFetch(async () => new Response(JSON.stringify({ choices: [{ message: { content: GOOD, pad: "x".repeat(70_000) } }] })));
    await expect(askReviewer(config, messages)).rejects.toThrow("can't read");
  });

  it("posts model and messages to /chat/completions and returns the parsed review", async () => {
    const fetchFn = stubFetch(async () => ok());
    await expect(askReviewer(config, messages)).resolves.toEqual({ choice: "alt", midi: 64, confidence: 0.7, reason: "Fits the run" });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ model: "gpt-x", messages });
  });

  it.each([
    ["https://api.openai.com/v1/", "https://api.openai.com/v1/chat/completions"],
    ["  https://openrouter.ai/api/v1//  ", "https://openrouter.ai/api/v1/chat/completions"],
    ["https://x.example/v1/chat/completions", "https://x.example/v1/chat/completions"],
    ["https://x.example/v1/chat/completions/", "https://x.example/v1/chat/completions"],
    ["http://localhost:11434/v1", "http://localhost:11434/v1/chat/completions"],
  ])("normalizes %s", async (baseUrl, expected) => {
    const fetchFn = stubFetch(async () => ok());
    await askReviewer({ ...config, baseUrl }, messages);
    expect(fetchFn.mock.calls[0]![0]).toBe(expected);
  });

  it("sends the bearer key when given and omits authorization when not", async () => {
    const fetchFn = stubFetch(async () => ok());
    await askReviewer(config, messages);
    await askReviewer({ ...config, apiKey: "  " }, messages);
    const first = fetchFn.mock.calls[0]![1].headers as Record<string, string>;
    const second = fetchFn.mock.calls[1]![1].headers as Record<string, string>;
    expect(first).toMatchObject({ "content-type": "application/json", authorization: "Bearer sk-test" });
    expect(second).not.toHaveProperty("authorization");
  });

  it("adds the browser-access header only for api.anthropic.com", async () => {
    const fetchFn = stubFetch(async () => ok());
    await askReviewer({ ...config, baseUrl: "https://api.anthropic.com/v1/" }, messages);
    await askReviewer(config, messages);
    expect(fetchFn.mock.calls[0]![1].headers).toMatchObject({ "anthropic-dangerous-direct-browser-access": "true" });
    expect(fetchFn.mock.calls[1]![1].headers).not.toHaveProperty("anthropic-dangerous-direct-browser-access");
  });

  it("refuses non-https addresses, other schemes and a missing model before any request", async () => {
    const fetchFn = stubFetch(async () => ok());
    await expect(askReviewer({ ...config, baseUrl: "http://example.com/v1" }, messages)).rejects.toThrow("https");
    await expect(askReviewer({ ...config, baseUrl: "ftp://example.com/v1" }, messages)).rejects.toThrow("https");
    await expect(askReviewer({ ...config, baseUrl: "not a url" }, messages)).rejects.toThrow("https");
    await expect(askReviewer({ ...config, model: " " }, messages)).rejects.toThrow("model");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    [401, "The key was rejected"],
    [403, "The key was rejected"],
    [404, "Model or URL not found"],
    [429, "Rate limited"],
    [500, "HTTP 500"],
  ])("maps HTTP %s to a readable message", async (status, message) => {
    stubFetch(async () => new Response("{}", { status }));
    await expect(askReviewer(config, messages)).rejects.toThrow(message);
  });

  it("explains a network or CORS failure", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(askReviewer(config, messages)).rejects.toThrow("Couldn't reach the AI service (it may block browser requests)");
  });

  it("rejects unreadable and empty replies", async () => {
    stubFetch(async () => new Response("<html>", { status: 200 }));
    await expect(askReviewer(config, messages)).rejects.toThrow("can't read");
    stubFetch(async () => ok(null));
    await expect(askReviewer(config, messages)).rejects.toThrow("empty reply");
    stubFetch(async () => new Response("null", { status: 200 }));
    await expect(askReviewer(config, messages)).rejects.toThrow("empty reply");
    stubFetch(async () => ok("no json here"));
    await expect(askReviewer(config, messages)).rejects.toThrow("no JSON");
  });

  const hang = (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const abort = () => reject(new DOMException("aborted", "AbortError"));
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener("abort", abort);
  });

  it("relays the caller's abort", async () => {
    stubFetch(hang);
    const controller = new AbortController();
    const pending = askReviewer(config, messages, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(askReviewer(config, messages, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("gives up after 60 seconds", async () => {
    vi.useFakeTimers();
    stubFetch(hang);
    const pending = askReviewer(config, messages);
    const settled = expect(pending).rejects.toThrow("took too long");
    await vi.advanceTimersByTimeAsync(60_000);
    await settled;
  });
  describe("reading the reply body", () => {
    const encoder = new TextEncoder();
    /** A body that follows the request's signal the way a real fetch body does. */
    const streamOf = (init: RequestInit, start: (c: ReadableStreamDefaultController<Uint8Array>) => void, extra: UnderlyingDefaultSource<Uint8Array> = {}) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
          start(controller);
        },
        ...extra,
      });

    it("rejects an endless body after the cap without reading it all, and cancels the stream", async () => {
      let pulls = 0;
      let cancelled = false;
      stubFetch(async () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          controller.enqueue(new Uint8Array(16 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      })));
      await expect(askReviewer(config, messages)).rejects.toThrow("can't read");
      expect(cancelled).toBe(true);
      expect(pulls).toBeLessThan(10);
    });

    it("counts bytes, not characters, against the cap", async () => {
      const content = "\u00e9".repeat(40_000);
      expect(content.length).toBeLessThan(64 * 1024);
      stubFetch(async () => new Response(JSON.stringify({ choices: [{ message: { content: GOOD, pad: content } }] })));
      await expect(askReviewer(config, messages)).rejects.toThrow("can't read");
      stubFetch(async () => ({ ok: true, status: 200, body: null, text: async () => JSON.stringify({ pad: content }) }) as unknown as Response);
      await expect(askReviewer(config, messages)).rejects.toThrow("can't read");
    });

    it("falls back to text() when the response has no stream, and decodes characters split across chunks", async () => {
      const reply = JSON.stringify({ choices: [{ message: { content: GOOD.replace("Fits the run", "Fits the \u00e9 run") } }] });
      stubFetch(async () => ({ ok: true, status: 200, body: null, text: async () => reply }) as unknown as Response);
      await expect(askReviewer(config, messages)).resolves.toMatchObject({ reason: "Fits the \u00e9 run" });
      const bytes = encoder.encode(reply);
      const cut = bytes.indexOf(0xc3) + 1;
      stubFetch(async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.slice(0, cut));
          controller.enqueue(bytes.slice(cut));
          controller.close();
        },
      })));
      await expect(askReviewer(config, messages)).resolves.toMatchObject({ reason: "Fits the \u00e9 run" });
    });

    it("reports a body that stalls past 60 seconds as too slow", async () => {
      vi.useFakeTimers();
      stubFetch(async (_url, init) => new Response(streamOf(init, controller => controller.enqueue(encoder.encode('{"choices":')))));
      const pending = askReviewer(config, messages);
      const settled = expect(pending).rejects.toThrow("took too long");
      await vi.advanceTimersByTimeAsync(60_000);
      await settled;
    });

    it("relays the caller's abort while the body is still arriving", async () => {
      stubFetch(async (_url, init) => new Response(streamOf(init, controller => controller.enqueue(encoder.encode("{")))));
      const controller = new AbortController();
      const pending = askReviewer(config, messages, controller.signal);
      const settled = expect(pending).rejects.toMatchObject({ name: "AbortError" });
      await new Promise(resolve => setTimeout(resolve, 5));
      controller.abort();
      await settled;
    });
  });
});
