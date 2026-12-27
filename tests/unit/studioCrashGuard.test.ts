import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSong } from "../../src/learn/songAnalysis";
import { loadStudioSettings, saveStudioSettings, STUDIO_SETTINGS_KEY } from "../../src/learn/studioSettings";
import { makePracticeMap } from "../../src/learn/transcribe";

const RUN_KEY = "piano61.studio.run.v1";
const CRASHED = "Studio stopped on this device last time, so it was turned off. You can turn it on again in Song Lab.";

class FakeOfflineAudioContext {
  static rates: number[] = [];
  static onDecode: ((rate: number) => void) | null = null;
  constructor(_channels: number, _length: number, private readonly rate: number) {
    FakeOfflineAudioContext.rates.push(rate);
  }
  async decodeAudioData(_raw: ArrayBuffer) {
    FakeOfflineAudioContext.onDecode?.(this.rate);
    const length = this.rate / 2;
    return { sampleRate: this.rate, length, duration: 0.5, numberOfChannels: 1, getChannelData: () => new Float32Array(length).fill(0.1) };
  }
}

class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: Record<string, unknown> | null = null;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(value: Record<string, unknown>) {
    this.posted = value;
  }
  terminate() {}
}

const done = makePracticeMap(
  [{ midi: 60, note: "C4", hz: 261.63, startMs: 0, endMs: 400, durationMs: 400, velocity: 90, confidence: 0.9 }],
  { durationSec: 1, bpm: 120, title: "Local", source: "audio" },
);

let store: Map<string, string>;
const useStorage = (studioOn: boolean) => {
  store = new Map(studioOn ? [[STUDIO_SETTINGS_KEY, '{"enabled":true}']] : []);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    get length() {
      return store.size;
    },
    key: (index: number) => [...store.keys()][index] ?? null,
  });
  saveStudioSettings({ enabled: studioOn }); // the choice is also kept for the session: start each test from the stored one
};
const studioOnNow = () => loadStudioSettings().enabled;
/** Whether any run's marker is in storage (every run writes its own key now), and a marker left by a run that died. */
const hasMarker = () => [...store.keys()].some((key) => key.startsWith("piano61.studio.run.v2."));
const leaveDeadMarker = (text: string) => store.set("piano61.studio.run.v2.dead-page", text);

/** Starts an analysis and waits until the worker has its job. */
async function start() {
  FakeWorker.last = null;
  const pending = analyzeSong(new File([new Uint8Array(2_000)], "song.mp3"), new AbortController().signal, () => undefined);
  const settled = pending.then(() => "result", () => "error");
  await vi.waitFor(() => expect(FakeWorker.last!.posted).not.toBeNull());
  return { worker: FakeWorker.last!, settled };
}

beforeEach(() => {
  FakeOfflineAudioContext.rates = [];
  FakeOfflineAudioContext.onDecode = null;
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("navigator", { gpu: {} });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Studio crash guard", () => {
  it("leaves a timestamped marker while the worker runs and clears it when the result arrives", async () => {
    useStorage(true);
    const before = Date.now();
    const { worker, settled } = await start();
    const marker = JSON.parse(store.get([...store.keys()].find((key) => key.startsWith("piano61.studio.run.v2."))!)!) as { startedAt: number };
    expect(marker.startedAt).toBeGreaterThanOrEqual(before);
    worker.onmessage!({ data: { result: done, method: "ai" } });
    expect(await settled).toBe("result");
    expect(hasMarker()).toBe(false);
  });

  it("clears the marker when the worker reports an error or dies", async () => {
    useStorage(true);
    const failed = await start();
    failed.worker.onmessage!({ data: { error: "Analysis stopped." } });
    expect(await failed.settled).toBe("error");
    expect(hasMarker()).toBe(false);
    const died = await start();
    expect(hasMarker()).toBe(true);
    died.worker.onerror!();
    expect(await died.settled).toBe("error");
    expect(hasMarker()).toBe(false);
  });

  it("turns Studio off, with the note, when the last run never finished, and keeps it off until it is turned on again", async () => {
    useStorage(true);
    leaveDeadMarker(JSON.stringify({ id: "dead-page", startedAt: 1 }));
    const first = await start();
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]); // no second, wide decode: memory is what ran out
    expect(first.worker.posted).toMatchObject({ kind: "file", studioSkipped: CRASHED });
    expect("studioL" in first.worker.posted!).toBe(false);
    expect(hasMarker()).toBe(false);
    expect(studioOnNow()).toBe(false);
    expect(JSON.parse(store.get(STUDIO_SETTINGS_KEY)!)).toEqual({ enabled: false });
    first.worker.onmessage!({ data: { result: done, method: "ai" } });
    await first.settled;
    expect(hasMarker()).toBe(false); // nothing was started for the standard run

    FakeOfflineAudioContext.rates = [];
    const second = await start(); // Studio is off now: a plain analysis
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(Object.keys(second.worker.posted!).sort()).toEqual(["kind", "pcm", "sampleRate", "title"]);
    second.worker.onmessage!({ data: { result: done, method: "ai" } });
    await second.settled;

    saveStudioSettings({ enabled: true }); // the learner turns it on again
    FakeOfflineAudioContext.rates = [];
    const third = await start();
    expect(FakeOfflineAudioContext.rates).toEqual([22_050, 44_100]);
    expect("studioL" in third.worker.posted!).toBe(true);
    expect(hasMarker()).toBe(true);
    third.worker.onmessage!({ data: { result: done, method: "ai" } });
    await third.settled;
  });

  it("writes the marker before the second copy of the file and before the wide decode, and clears it when the job ends", async () => {
    useStorage(true);
    const seen: Record<string, boolean> = {};
    const bytes = new ArrayBuffer(2_000);
    const slice = bytes.slice.bind(bytes);
    bytes.slice = (begin?: number, end?: number) => {
      seen.slice = hasMarker();
      return slice(begin, end);
    };
    const song = new File([new Uint8Array(2_000)], "song.mp3");
    vi.spyOn(song, "arrayBuffer").mockResolvedValue(bytes);
    FakeOfflineAudioContext.onDecode = (rate) => {
      if (rate === 44_100) seen.wide = hasMarker();
    };
    FakeWorker.last = null;
    const pending = analyzeSong(song, new AbortController().signal, () => undefined);
    await vi.waitFor(() => expect(FakeWorker.last?.posted).toBeTruthy());
    expect(seen).toEqual({ slice: true, wide: true });
    expect(hasMarker()).toBe(true); // still there while the worker separates
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    await pending;
    expect(hasMarker()).toBe(false);
  });

  it("clears the marker when the page is hidden (a reload or an update), and only once", async () => {
    useStorage(true);
    const listeners = new Map<string, () => void>();
    const removed: string[] = [];
    vi.stubGlobal("addEventListener", (type: string, fn: () => void) => void listeners.set(type, fn));
    vi.stubGlobal("removeEventListener", (type: string) => void removed.push(type));
    const { settled } = await start();
    expect(hasMarker()).toBe(true);
    listeners.get("pagehide")!();
    expect(hasMarker()).toBe(false);
    expect(removed).toEqual(["pagehide"]);
    const other = "piano61.studio.run.v2.another-tab";
    store.set(other, "written by another tab's run");
    listeners.get("pagehide")!(); // a second event does not touch what this run did not write
    expect(store.get(other)).toBe("written by another tab's run");
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
  });

  it("takes the listener off when the run ends", async () => {
    useStorage(true);
    const removed: string[] = [];
    vi.stubGlobal("addEventListener", () => undefined);
    vi.stubGlobal("removeEventListener", (type: string) => void removed.push(type));
    const { worker, settled } = await start();
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
    expect(removed).toContain("pagehide");
  });

  it("skips Studio without a marker or a wide decode when the browser has no WebGPU", async () => {
    useStorage(true);
    vi.stubGlobal("navigator", {});
    const { worker, settled } = await start();
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(worker.posted).toMatchObject({ studioSkipped: "Studio needs WebGPU; used the standard separator." });
    expect(hasMarker()).toBe(false);
    expect(studioOnNow()).toBe(true); // the switch stays as the learner left it
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
  });

  it("writes no marker when Studio is off, and ignores an old marker", async () => {
    useStorage(false);
    store.set(RUN_KEY, "old");
    const { worker, settled } = await start();
    expect(worker.posted).not.toHaveProperty("studioSkipped");
    expect(store.get(RUN_KEY)).toBe("old");
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
    expect(store.get(RUN_KEY)).toBe("old");
  });

  it("clears the marker at once when the wide decode fails: no separation will run", async () => {
    useStorage(true);
    vi.stubGlobal("OfflineAudioContext", class extends FakeOfflineAudioContext {
      override async decodeAudioData(raw: ArrayBuffer) {
        if (FakeOfflineAudioContext.rates.at(-1) === 44_100) throw new Error("no wide decode");
        return super.decodeAudioData(raw);
      }
    });
    const { worker, settled } = await start();
    expect(worker.posted).toMatchObject({ studioSkipped: "no wide decode" });
    expect(hasMarker()).toBe(false);
    expect(studioOnNow()).toBe(true);
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
  });

  it("analyses normally when storage cannot be read, written or cleared", async () => {
    useStorage(true);
    const settings = store.get(STUDIO_SETTINGS_KEY)!;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => { if (key === STUDIO_SETTINGS_KEY) return settings; throw new Error("denied"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("denied"); },
    });
    const { worker, settled } = await start();
    expect("studioL" in worker.posted!).toBe(true);
    worker.onmessage!({ data: { result: done, method: "ai" } });
    expect(await settled).toBe("result");
  });
});

describe("the Studio crash guard across tabs", () => {
  it("treats a marker that cannot be read as a crash", async () => {
    for (const text of ["not json", JSON.stringify({ id: 7, startedAt: Date.now() })]) {
      useStorage(true);
      leaveDeadMarker(text);
      const { worker, settled } = await start();
      expect(worker.posted).toMatchObject({ studioSkipped: CRASHED });
      expect(studioOnNow()).toBe(false);
      expect(hasMarker()).toBe(false);
      worker.onmessage!({ data: { result: done, method: "ai" } });
      await settled;
    }
  });
});

describe("Studio with a cloud service", () => {
  const cloud = { endpoint: "https://transcribe.example/api" };
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const analyseWithCloud = () => {
    FakeWorker.last = null;
    return analyzeSong(new File([new Uint8Array(2_000)], "song.mp3"), new AbortController().signal, () => undefined, { cloud });
  };

  it("does no Studio work when the cloud answers: no marker, no second copy, no wide decode", async () => {
    useStorage(true);
    const writes = vi.spyOn(localStorage, "setItem");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ notes: [{ midi: 64, startMs: 0, durationMs: 500 }] }), { status: 200 })));
    const result = await analyseWithCloud();
    expect(result.method).toBe("cloud");
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(writes).not.toHaveBeenCalled();
    expect(hasMarker()).toBe(false);
    expect(FakeWorker.last).toBeNull();
  });

  it("runs the Studio prep once the cloud has failed, marker first, and hands the wide channels to the worker", async () => {
    useStorage(true);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const seen: boolean[] = [];
    FakeOfflineAudioContext.onDecode = (rate) => {
      if (rate === 44_100) seen.push(hasMarker());
    };
    const read = vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(async function (this: File) {
      seen.push(hasMarker());
      return new ArrayBuffer(this.size);
    });
    const pending = analyseWithCloud();
    await vi.waitFor(() => expect(FakeWorker.last?.posted).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(2); // the file, then again for the wide decode
    expect(seen).toEqual([false, true, true]); // the first read has no marker yet; the second read and the decode follow it
    expect(FakeOfflineAudioContext.rates).toEqual([22_050, 44_100]);
    expect("studioL" in FakeWorker.last!.posted!).toBe(true);
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    const result = await pending;
    expect(result.cloudFailure).toContain("Failed to fetch");
    expect(hasMarker()).toBe(false);
  });

  it("turns Studio off after a cloud failure when the last Studio run never finished", async () => {
    useStorage(true);
    leaveDeadMarker(JSON.stringify({ id: "dead-page", startedAt: 1 }));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const pending = analyseWithCloud();
    await vi.waitFor(() => expect(FakeWorker.last?.posted).toBeTruthy());
    expect(FakeWorker.last!.posted).toMatchObject({ studioSkipped: CRASHED });
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(studioOnNow()).toBe(false);
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    await pending;
  });
});

describe("the no-WebGPU test hook", () => {
  it.each([
    ["?studioGpu=off", true],
    ["?studioGpu=on", false],
    ["", false],
  ])("%s", async (search, hidden) => {
    useStorage(true);
    vi.stubGlobal("location", { search });
    const { worker, settled } = await start();
    expect("studioL" in worker.posted!).toBe(!hidden);
    expect("studioSkipped" in worker.posted!).toBe(hidden);
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
  });

  it("changes nothing when Studio is off", async () => {
    useStorage(false);
    vi.stubGlobal("location", { search: "?studioGpu=off" });
    const { worker, settled } = await start();
    expect(Object.keys(worker.posted!).sort()).toEqual(["kind", "pcm", "sampleRate", "title"]);
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
  });
});

/**
 * Crash guard with Web Locks: a marker's run is live exactly when the browser still holds its lock, so no clock is
 * needed to tell a page that died five seconds ago from a tab that is still separating.
 */
const MARKER_PREFIX = "piano61.studio.run.v2.";
const LOCK_PREFIX = "piano61.studio.run.";
const LEGACY_KEY = "piano61.studio.run.v1";

/** `navigator.locks` as a browser has it: granted on a later turn, held until the callback's promise settles. */
class FakeLocks {
  held: string[] = [];
  requested: string[] = [];
  /** Per request: whether any run's marker was in storage at the moment the lock was asked for. */
  markerAtRequest: boolean[] = [];
  queryError: Error | null = null;
  requestError: Error | null = null;
  request = async (name: string, callback: () => Promise<unknown>) => {
    this.requested.push(name);
    this.markerAtRequest.push([...store.keys()].some((key) => key.startsWith(MARKER_PREFIX)));
    await Promise.resolve();
    if (this.requestError) throw this.requestError;
    this.held.push(name);
    try {
      return await callback();
    } finally {
      this.held.splice(this.held.indexOf(name), 1);
    }
  };
  query = async () => {
    if (this.queryError) throw this.queryError;
    return { held: this.held.map((name) => ({ name, mode: "exclusive", clientId: "tab" })), pending: [] };
  };
}

describe("the Studio crash guard with Web Locks", () => {
  let locks: FakeLocks;
  beforeEach(() => {
    locks = new FakeLocks();
    vi.stubGlobal("navigator", { gpu: {}, locks });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const markerKeys = () => [...store.keys()].filter((key) => key.startsWith(MARKER_PREFIX));
  /** A marker as an earlier page left it, and whether the browser still holds that run's lock. */
  const leave = (id: string, text: string = JSON.stringify({ id, startedAt: Date.now() - 5_000 }), live = false) => {
    store.set(`${MARKER_PREFIX}${id}`, text);
    if (live) locks.held.push(`${LOCK_PREFIX}${id}`);
    return `${MARKER_PREFIX}${id}`;
  };
  const finish = async (worker: FakeWorker, settled: Promise<string>) => {
    worker.onmessage!({ data: { result: done, method: "ai" } });
    await settled;
  };

  it("treats a marker five seconds old whose lock is not held (the page that just died) as a crash", async () => {
    useStorage(true);
    const key = leave("dead-page");
    const { worker, settled } = await start();
    expect(worker.posted).toMatchObject({ studioSkipped: CRASHED });
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(studioOnNow()).toBe(false);
    expect(store.has(key)).toBe(false);
    expect(locks.requested).toEqual([]); // the run that found a crash takes no lock and writes no marker
    expect(markerKeys()).toEqual([]);
    await finish(worker, settled);
  });

  it("treats a marker that cannot be read as a crash", async () => {
    for (const text of ["not json", JSON.stringify({ id: 7, startedAt: Date.now() })]) {
      useStorage(true);
      const key = leave("garbled", text, true); // a lock by that name does not rescue a marker nobody can read
      const { worker, settled } = await start();
      expect(worker.posted).toMatchObject({ studioSkipped: CRASHED });
      expect(studioOnNow()).toBe(false);
      expect(store.has(key)).toBe(false);
      await finish(worker, settled);
    }
  });

  it("leaves a marker whose lock is held alone, runs Studio, writes its own marker and removes only that one", async () => {
    useStorage(true);
    const text = JSON.stringify({ id: "other-tab", startedAt: Date.now() - 30_000 });
    const other = leave("other-tab", text, true);
    const { worker, settled } = await start();
    expect("studioL" in worker.posted!).toBe(true);
    expect(worker.posted).not.toHaveProperty("studioSkipped");
    expect(studioOnNow()).toBe(true);
    expect(store.get(other)).toBe(text);
    expect(markerKeys()).toHaveLength(2);
    await finish(worker, settled);
    expect(markerKeys()).toEqual([other]);
    expect(store.get(other)).toBe(text);
  });

  it("keeps the live marker and removes the dead one when both are there", async () => {
    useStorage(true);
    const live = leave("live-tab", undefined, true);
    const dead = leave("dead-tab");
    const { worker, settled } = await start();
    expect(worker.posted).toMatchObject({ studioSkipped: CRASHED });
    expect(store.has(dead)).toBe(false);
    expect(store.has(live)).toBe(true);
    await finish(worker, settled);
  });

  it("counts any marker as a crash when the browser has no navigator.locks, and still writes its own marker afterwards", async () => {
    useStorage(true);
    vi.stubGlobal("navigator", { gpu: {} });
    const key = leave("other-tab", undefined, true);
    const first = await start();
    expect(first.worker.posted).toMatchObject({ studioSkipped: CRASHED });
    expect(store.has(key)).toBe(false);
    await finish(first.worker, first.settled);
    saveStudioSettings({ enabled: true });
    const second = await start(); // nothing left over now: Studio runs, with a marker and no lock to take
    expect("studioL" in second.worker.posted!).toBe(true);
    expect(markerKeys()).toHaveLength(1);
    await finish(second.worker, second.settled);
    expect(markerKeys()).toEqual([]);
  });

  it("falls back to the same rule, and says why, when the lock query rejects", async () => {
    useStorage(true);
    locks.queryError = new Error("query refused");
    const key = leave("other-tab", undefined, true);
    const first = await start();
    expect(first.worker.posted).toMatchObject({ studioSkipped: `${CRASHED} (Studio could not check which runs were live: query refused.)` });
    expect(studioOnNow()).toBe(false);
    expect(store.has(key)).toBe(false);
    await finish(first.worker, first.settled);
    locks.queryError = new Error("");
    saveStudioSettings({ enabled: true });
    leave("other-tab");
    const blank = await start();
    expect(blank.worker.posted).toMatchObject({ studioSkipped: expect.stringContaining("the lock query failed") as string });
    await finish(blank.worker, blank.settled);
  });

  it("does not query the locks when there is no marker", async () => {
    useStorage(true);
    const query = vi.spyOn(locks, "query");
    const { worker, settled } = await start();
    expect(query).not.toHaveBeenCalled();
    await finish(worker, settled);
  });

  it("treats a leftover legacy v1 marker as a crash and removes it", async () => {
    useStorage(true);
    store.set(LEGACY_KEY, JSON.stringify({ id: "old-page", at: Date.now(), startedAt: Date.now() }));
    locks.held.push(`${LOCK_PREFIX}old-page`); // a lock by that name does not make the legacy format a live run
    const { worker, settled } = await start();
    expect(worker.posted).toMatchObject({ studioSkipped: CRASHED });
    expect(store.has(LEGACY_KEY)).toBe(false);
    expect(studioOnNow()).toBe(false);
    await finish(worker, settled);
  });

  it("takes its lock before the marker, the second copy and the wide decode, and holds it while the worker runs", async () => {
    useStorage(true);
    const seen: Record<string, boolean> = {};
    const bytes = new ArrayBuffer(2_000);
    const slice = bytes.slice.bind(bytes);
    bytes.slice = (begin?: number, end?: number) => {
      seen.slice = locks.held.length === 1 && markerKeys().length === 1;
      return slice(begin, end);
    };
    const song = new File([new Uint8Array(2_000)], "song.mp3");
    vi.spyOn(song, "arrayBuffer").mockResolvedValue(bytes);
    FakeOfflineAudioContext.onDecode = (rate) => {
      if (rate === 44_100) seen.wide = locks.held.length === 1 && markerKeys().length === 1;
    };
    FakeWorker.last = null;
    const pending = analyzeSong(song, new AbortController().signal, () => undefined);
    await vi.waitFor(() => expect(FakeWorker.last?.posted).toBeTruthy());
    expect(seen).toEqual({ slice: true, wide: true });
    const id = (JSON.parse(store.get(markerKeys()[0]!)!) as { id: string }).id;
    expect(locks.held).toEqual([`${LOCK_PREFIX}${id}`]);
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    await pending;
    await vi.waitFor(() => expect(locks.held).toEqual([]));
  });

  it("asks for its lock before any marker is in storage, so a marker without a lock is never seen by another tab", async () => {
    useStorage(true);
    const { worker, settled } = await start();
    expect(locks.requested).toHaveLength(1);
    expect(locks.markerAtRequest).toEqual([false]);
    expect(markerKeys()).toHaveLength(1); // the marker follows the lock
    await finish(worker, settled);
  });

  it("releases its lock and removes its marker after a result, an error, a dead worker and a hidden page", async () => {
    useStorage(true);
    const listeners = new Map<string, () => void>();
    vi.stubGlobal("addEventListener", (type: string, fn: () => void) => void listeners.set(type, fn));
    vi.stubGlobal("removeEventListener", () => undefined);
    const ends: Array<(worker: FakeWorker) => void> = [
      (worker) => worker.onmessage!({ data: { result: done, method: "ai" } }),
      (worker) => worker.onmessage!({ data: { error: "Analysis stopped." } }),
      (worker) => worker.onerror!(),
    ];
    for (const end of ends) {
      const { worker, settled } = await start();
      expect(locks.held).toHaveLength(1);
      expect(markerKeys()).toHaveLength(1);
      end(worker);
      await settled;
      await vi.waitFor(() => expect(locks.held).toEqual([]));
      expect(markerKeys()).toEqual([]);
      expect((await locks.query()).held).toEqual([]);
    }
    const hidden = await start();
    listeners.get("pagehide")!();
    await vi.waitFor(() => expect(locks.held).toEqual([]));
    expect(markerKeys()).toEqual([]);
    await finish(hidden.worker, hidden.settled);
  });

  it("goes ahead with its marker alone when the lock request fails", async () => {
    useStorage(true);
    locks.requestError = new Error("locks are not allowed here");
    const { worker, settled } = await start();
    expect("studioL" in worker.posted!).toBe(true);
    expect(markerKeys()).toHaveLength(1);
    await finish(worker, settled);
    expect(markerKeys()).toEqual([]);
  });

  it("has no clock: nothing refreshes the marker over time or on progress, and no timer is left behind", async () => {
    vi.useFakeTimers();
    useStorage(true);
    const { worker, settled } = await start();
    const first = store.get(markerKeys()[0]!);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    worker.onmessage!({ data: { progress: 10, stage: "voice" } });
    expect(store.get(markerKeys()[0]!)).toBe(first);
    await finish(worker, settled);
    expect(markerKeys()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no marker and holds no lock when the second copy of the file throws, and passes the reason on", async () => {
    useStorage(true);
    const song = new File([new Uint8Array(2_000)], "song.mp3");
    const bytes = new ArrayBuffer(2_000);
    bytes.slice = () => {
      throw new RangeError("Array buffer allocation failed");
    };
    vi.spyOn(song, "arrayBuffer").mockResolvedValue(bytes);
    FakeWorker.last = null;
    const pending = analyzeSong(song, new AbortController().signal, () => undefined);
    await vi.waitFor(() => expect(FakeWorker.last?.posted).toBeTruthy());
    expect(FakeWorker.last!.posted).toMatchObject({ studioSkipped: "Array buffer allocation failed" });
    expect(locks.requested).toHaveLength(1);
    expect(markerKeys()).toEqual([]);
    await vi.waitFor(() => expect(locks.held).toEqual([]));
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    await pending;
  });

  it("writes no marker and asks for no lock, through progress messages and the result, when Studio is off", async () => {
    useStorage(false);
    const { worker, settled } = await start();
    worker.onmessage!({ data: { progress: 10, stage: "voice" } });
    worker.onmessage!({ data: { progress: 60, stage: "notes" } });
    expect(markerKeys()).toEqual([]);
    expect(locks.requested).toEqual([]);
    await finish(worker, settled);
    expect(markerKeys()).toEqual([]);
    expect(locks.requested).toEqual([]);
  });

  it("takes no lock and writes no marker while the cloud attempt runs, and guards the run after it has failed", async () => {
    useStorage(true);
    let fail: (error: Error) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_resolve, reject) => { fail = reject; })));
    FakeWorker.last = null;
    const pending = analyzeSong(new File([new Uint8Array(2_000)], "song.mp3"), new AbortController().signal, () => undefined, { cloud: { endpoint: "https://transcribe.example/api" } });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(locks.requested).toEqual([]);
    expect(markerKeys()).toEqual([]);
    fail(new TypeError("Failed to fetch"));
    await vi.waitFor(() => expect(FakeWorker.last?.posted).toBeTruthy());
    expect(locks.held).toHaveLength(1);
    expect(markerKeys()).toHaveLength(1);
    FakeWorker.last!.onmessage!({ data: { result: done, method: "ai" } });
    await pending;
    await vi.waitFor(() => expect(locks.held).toEqual([]));
    expect(markerKeys()).toEqual([]);
  });
});
