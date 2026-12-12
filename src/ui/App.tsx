import { useEffect, useMemo, useRef, useState } from "react";
import type { AttackToken } from "../../contracts/engine";
import { PianoEngine } from "../engine/engine";
import { DEFAULT_EFFECTS, type ChorusId, type EffectSettings, type EqId, type ReverbId } from "../engine/dsp";
import { loadPack } from "../packs/loader";
import { INTERNAL_PRESETS, playablePreset, searchPresets } from "../packs/catalog";
import { hitTest, keyAt, layoutDualRow, layoutKeyboard, whiteKeysIn } from "./geometry";
import { PointerRouter } from "../input/pointers";
import { acceptsPointer, coalescedClientPoints, localFromClient } from "../input/surface";
import { isTypingTarget, keyToMidi } from "../input/keyboard";
import { manualVelocity, velocityFromPosition } from "../input/velocity";
import { noteName, MIDI_MAX, MIDI_MIN } from "../music/pitch";
import { forcedMissingFromSearch, missingApiMessages, probeCapabilities } from "../diagnostics/capabilities";
import { TakeJournal, writeSmf, smfLossWarnings, type JournalChunk, type TakeEvent } from "../takes/journal";
import { ReplayEngine } from "../takes/replay";
import { ReplayClock } from "../takes/replayClock";
import { deleteTake, exportProject, importProject, listTakes, saveTake, type TakeRecord } from "../takes/projects";
import { renderTakeOffline } from "../takes/render";
import { Transport } from "../clock/transport";
import { AudioScheduler } from "../clock/scheduler";
import { TapTempo, countInEnd, type MetronomeConfig } from "../clock/metronome";
import { loadPrefs, persistJournalChunk, savePrefs, idbStore } from "../offline/idb";
import { requestMidi, MidiFifo } from "../input/midi";
import { estimateStorage } from "../offline/quota";
import { UpdateGate } from "../offline/update";

type ViewMode = "overview" | "1" | "2" | "3" | "dual";
type LabelStyle = "off" | "scientific" | "flats" | "sharps" | "solfege";

function spanFor(view: ViewMode, width: number): { start: number; end: number; octaves: number } {
  if (view === "overview") return { start: MIDI_MIN, end: MIDI_MAX, octaves: 5 };
  const oct = view === "1" || width < 420 ? 1 : view === "3" && width > 980 ? 3 : 2;
  return { start: 48, end: 48 + oct * 12, octaves: oct };
}

function keyLabel(midi: number, style: LabelStyle): string {
  if (style === "off") return "";
  if (style === "flats") return noteName(midi, "flats");
  if (style === "solfege") return noteName(midi, "solfege");
  return noteName(midi, style === "sharps" ? "sharps" : "scientific");
}

export function App() {
  const engineRef = useRef(new PianoEngine());
  const journalRef = useRef(new TakeJournal());
  const transportRef = useRef(new Transport());
  const schedulerRef = useRef(new AudioScheduler());
  const replayRef = useRef(new ReplayEngine());
  const replayClock = useRef(new ReplayClock());
  const replayFrom = useRef(-1);
  const midiFifo = useRef(new MidiFifo());
  const tapRef = useRef(new TapTempo());
  const keysRef = useRef<HTMLDivElement>(null);
  const originRef = useRef({ left: 0, top: 0 });
  const keyboardHeld = useRef(new Set<number>());
  const playbackHeld = useRef(new Set<number>());
  const heldPaint = useRef(0);
  const handlerTimes = useRef<number[]>([]);
  const pendingChunks = useRef<JournalChunk[]>([]);
  const persistQueued = useRef(false);
  const [handlerP95, setHandlerP95] = useState<number | null>(null);
  const [status, setStatus] = useState("Locked");
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("Development sound • reference match pending");
  const [view, setView] = useState<ViewMode>("2");
  const [startMidi, setStartMidi] = useState(48);
  const [dualStart, setDualStart] = useState(60);
  const [held, setHeld] = useState<Set<number>>(new Set());
  const [master, setMaster] = useState(0.8);
  const [transpose, setTranspose] = useState(0);
  const [a4, setA4] = useState(440);
  const [sustain, setSustain] = useState(false);
  const [metro, setMetro] = useState(false);
  const [bpm, setBpm] = useState(120);
  const [meter, setMeter] = useState({ n: 4, d: 4 });
  const [subdiv, setSubdiv] = useState(1);
  const [metroLevel, setMetroLevel] = useState(0.2);
  const [countIn, setCountIn] = useState(0);
  const [split, setSplit] = useState(false);
  const [dual, setDual] = useState(false);
  const [splitPoint, setSplitPoint] = useState(54);
  const [velMode, setVelMode] = useState<"manual" | "position">("position");
  const [manualVel, setManualVel] = useState(96);
  const [caps, setCaps] = useState(() =>
    typeof window === "undefined" ? null : probeCapabilities(forcedMissingFromSearch(window.location.search)),
  );
  const [size, setSize] = useState({ w: 800, h: 280 });
  const [recording, setRecording] = useState(false);
  const [beat, setBeat] = useState(0);
  const [midiState, setMidiState] = useState("MIDI off");
  const [activePreset, setActivePreset] = useState("dev-grand");
  const [stagedPreset, setStagedPreset] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [fx, setFx] = useState<EffectSettings>({ ...DEFAULT_EFFECTS });
  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [playState, setPlayState] = useState("stopped");
  const [storageText, setStorageText] = useState("");
  const [updateText, setUpdateText] = useState("idle");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [labels, setLabels] = useState<LabelStyle>("scientific");
  const [perfMode, setPerfMode] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light" | "system">("dark");
  const [latch, setLatch] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dualVol, setDualVol] = useState(0.7);
  const [splitVol, setSplitVol] = useState(0.8);
  const [mainVol, setMainVol] = useState(1);
  const [dualOct, setDualOct] = useState(0);
  const [splitOct, setSplitOct] = useState(0);
  const [mainOct, setMainOct] = useState(0);
  const [keyHeight, setKeyHeight] = useState(280);
  const [offlineCopy, setOfflineCopy] = useState("development-only");
  const [packBytes, setPackBytes] = useState(0);
  const updateGate = useRef(new UpdateGate());
  const fallbackPack = "/packs/fixture-sine";
  const span = spanFor(view, size.w);
  const endMidi = view === "overview" ? MIDI_MAX : Math.min(MIDI_MAX, startMidi + span.octaves * 12);
  const layout = useMemo(() => {
    if (view === "dual") {
      return layoutDualRow({
        width: size.w,
        height: size.h,
        leftStart: startMidi,
        rightStart: dualStart,
        octaves: size.w < 420 ? 1 : 2,
      });
    }
    return layoutKeyboard({
      width: size.w,
      height: size.h,
      startMidi: view === "overview" ? MIDI_MIN : startMidi,
      endMidi,
    });
  }, [size, startMidi, endMidi, view, dualStart]);
  const presets = searchPresets(query, null, favorites);
  const audioMissing = caps ? !caps.audioContext : false;

  const metroCfg = (): MetronomeConfig => ({
    bpm,
    numerator: meter.n,
    denominator: meter.d,
    subdivision: subdiv,
    accent: meter.n > 0,
    level: metroLevel,
    countInBars: countIn,
  });

  const queuePersist = (chunk: JournalChunk) => {
    pendingChunks.current.push(chunk);
    if (persistQueued.current) return;
    persistQueued.current = true;
    requestAnimationFrame(() => {
      persistQueued.current = false;
      const batch = pendingChunks.current.splice(0, pendingChunks.current.length);
      for (const item of batch) void persistJournalChunk(item).catch(() => undefined);
    });
  };

  const logEvent = (ev: Omit<TakeEvent, "serial">) => {
    const chunk = journalRef.current.append(ev);
    if (chunk) queuePersist(chunk);
  };

  const refreshSurface = () => {
    const el = keysRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    originRef.current = { left: r.left, top: r.top };
    setSize({ w: el.clientWidth, h: el.clientHeight });
  };

  const scheduleHeld = () => {
    if (heldPaint.current) return;
    heldPaint.current = requestAnimationFrame(() => {
      heldPaint.current = 0;
      const next = new Set<number>(routerRef.current?.heldMidis() ?? []);
      for (const midi of keyboardHeld.current) next.add(midi);
      for (const midi of playbackHeld.current) next.add(midi);
      setHeld(next);
      if (handlerTimes.current.length) {
        const sorted = [...handlerTimes.current].sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        if (p95 != null) setHandlerP95(p95);
      }
    });
  };

  useEffect(() => {
    const el = keysRef.current;
    if (!el) return;
    refreshSurface();
    const ro = new ResizeObserver(() => refreshSurface());
    ro.observe(el);
    window.addEventListener("resize", refreshSurface);
    window.addEventListener("scroll", refreshSurface, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", refreshSurface);
      window.removeEventListener("scroll", refreshSurface, true);
    };
  }, []);

  useEffect(() => {
    setCaps(probeCapabilities(forcedMissingFromSearch(window.location.search)));
    void loadPrefs().then((p) => {
      if (!p) return;
      setMaster(p.master);
      setTranspose(p.transpose);
      setA4(p.a4Hz);
      if (p.view === "overview" || p.view === "1" || p.view === "2" || p.view === "3" || p.view === "dual") setView(p.view);
    });
    void listTakes(idbStore).then(setTakes).catch(() => undefined);
    void estimateStorage().then((e) => {
      setStorageText(e.usage != null && e.quota != null ? `${Math.round(e.usage / 1e6)} / ${Math.round(e.quota / 1e6)} MB` : "storage unknown");
    });
  }, []);

  useEffect(() => {
    void savePrefs({ master, transpose, a4Hz: a4, view });
  }, [master, transpose, a4, view]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const routerRef = useRef<PointerRouter | null>(null);
  useEffect(() => {
    routerRef.current = new PointerRouter(
      {
        down: (tokenId, midi, velocity) => {
          const token: AttackToken = { id: tokenId, origin: "pointer", sourceId: tokenId, note: midi };
          engineRef.current.noteOn(token, velocity);
          logEvent({ t: performance.now(), kind: "on", tokenId, note: midi, velocity });
        },
        up: (tokenId) => {
          engineRef.current.noteOff({ id: tokenId, origin: "pointer", sourceId: tokenId, note: 0 });
          logEvent({ t: performance.now(), kind: "off", tokenId });
        },
      },
      (x, y) => hitTest(layout, x, y),
      (x, y) => {
        if (velMode === "manual") return manualVelocity(manualVel);
        const key = keyAt(layout, x, y);
        if (!key) return velocityFromPosition(y, Math.max(1, layout.height), "medium");
        return velocityFromPosition(y - key.rect.y, Math.max(1, key.rect.h), "medium");
      },
    );
  }, [layout, velMode, manualVel, size.h, view]);

  const applyPack = async (id: string) => {
    const preset = playablePreset(id);
    if (!preset?.packUrl) {
      setError(INTERNAL_PRESETS.find((p) => p.id === id)?.reason ?? "Unavailable preset cannot play.");
      return;
    }
    setStagedPreset(id);
    setError(null);
    const previous = activePreset;
    try {
      let pack;
      try {
        pack = await loadPack(preset.packUrl, undefined, (done, total) => setProgress(0.5 * (done / Math.max(1, total))));
      } catch {
        if (id === "dev-grand") pack = await loadPack(fallbackPack, undefined, (done, total) => setProgress(0.5 * (done / Math.max(1, total))));
        else throw new Error("pack unavailable");
      }
      let bytes = 0;
      for (const asset of Object.values(pack.manifest.assets)) bytes += asset.bytes;
      setPackBytes(bytes);
      if (engineRef.current.context) {
        const onPrep = (done: number, total: number) => setProgress(0.5 + 0.5 * (done / Math.max(1, total)));
        if (engineRef.current.state === "ready") await engineRef.current.switchPack(pack);
        else await engineRef.current.prepare(pack, onPrep);
      }
      setActivePreset(id);
      setStagedPreset(null);
      setLabel(pack.manifest.label);
      setOfflineCopy(pack.manifest.development_only ? "development-only" : pack.manifest.pack_id);
      setStatus(engineRef.current.state === "ready" ? "Ready" : status);
      setProgress(engineRef.current.state === "ready" ? 1 : progress);
    } catch (e) {
      setStagedPreset(null);
      setActivePreset(previous);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const startAudio = async () => {
    setError(null);
    if (audioMissing) {
      setStatus("Unavailable");
      setError("Web Audio is unavailable. This browser cannot produce piano sound.");
      return;
    }
    const engine = engineRef.current;
    engine.unlockFromGesture();
    setStatus("Preparing");
    setProgress(0);
    try {
      await applyPack(activePreset);
      engine.setSettings({
        master,
        transpose,
        a4Hz: a4,
        dualEnabled: dual,
        splitEnabled: split,
        splitPoint,
        partGain: { main: mainVol, dual: dualVol, split: splitVol },
        partOctave: { main: mainOct, dual: dualOct, split: splitOct },
      });
      engine.setEffects(fx);
      setStatus(engine.state === "ready" ? "Ready" : engine.state);
    } catch (e) {
      setStatus("Unavailable");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const panic = () => {
    engineRef.current.panic();
    routerRef.current?.panic();
    midiFifo.current.clear();
    replayRef.current.stop();
    keyboardHeld.current.clear();
    playbackHeld.current.clear();
    setPlayState("stopped");
    setHeld(new Set());
    setSustain(false);
  };

  const grandReset = () => {
    engineRef.current.setSettings({
      transpose: 0,
      a4Hz: 440,
      dualEnabled: false,
      splitEnabled: false,
      partOctave: { main: 0, dual: 0, split: 0 },
    });
    setTranspose(0);
    setA4(440);
    setDual(false);
    setSplit(false);
    setMainOct(0);
    setDualOct(0);
    setSplitOct(0);
    void applyPack("dev-grand");
  };

  const resetPrefs = () => {
    if (!window.confirm("Reset preferences? Saved takes stay.")) return;
    setMaster(0.8);
    setTranspose(0);
    setA4(440);
    setView("2");
    setLabels("scientific");
    setTheme("dark");
    setVelMode("position");
    setManualVel(96);
    engineRef.current.setSettings({ master: 0.8, transpose: 0, a4Hz: 440 });
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (isTypingTarget(ev.target)) return;
      if (ev.repeat) return;
      if (ev.code === "Escape") {
        panic();
        return;
      }
      if (ev.code === "Space") {
        ev.preventDefault();
        setSustain(true);
        engineRef.current.pedal("keyboard", true);
        logEvent({ t: performance.now(), kind: "pedal", value: 127 });
        return;
      }
      if (ev.code === "KeyZ") setStartMidi((s) => Math.max(MIDI_MIN, s - 12));
      if (ev.code === "KeyX") setStartMidi((s) => Math.min(MIDI_MAX - 12, s + 12));
      const midi = keyToMidi(ev.code, 0);
      if (midi == null) return;
      const token: AttackToken = { id: `k-${ev.code}`, origin: "keyboard", sourceId: ev.code, note: midi };
      engineRef.current.noteOn(token, manualVel);
      logEvent({ t: performance.now(), kind: "on", tokenId: token.id, note: midi, velocity: manualVel });
      keyboardHeld.current.add(midi);
      scheduleHeld();
    };
    const onUp = (ev: KeyboardEvent) => {
      if (ev.code === "Space") {
        setSustain(false);
        engineRef.current.pedal("keyboard", false);
        logEvent({ t: performance.now(), kind: "pedal", value: 0 });
      }
      const midi = keyToMidi(ev.code, 0);
      if (midi == null) return;
      engineRef.current.noteOff({ id: `k-${ev.code}`, origin: "keyboard", sourceId: ev.code, note: midi });
      logEvent({ t: performance.now(), kind: "off", tokenId: `k-${ev.code}`, note: midi });
      keyboardHeld.current.delete(midi);
      scheduleHeld();
    };
    const onHide = () => panic();
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onHide);
    window.addEventListener("orientationchange", onHide);
    const vis = () => {
      if (document.visibilityState === "hidden") panic();
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onHide);
      window.removeEventListener("orientationchange", onHide);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [manualVel]);

  useEffect(() => {
    if (!metro) return;
    const ctx = engineRef.current.context;
    if (!ctx) return;
    const t = transportRef.current;
    t.bpm = bpm;
    t.numerator = meter.n;
    t.denominator = meter.d;
    const origin = ctx.currentTime + 0.05;
    t.start(origin);
    const gen = schedulerRef.current.bump();
    const id = window.setInterval(() => {
      const now = ctx.currentTime;
      const clicks = schedulerRef.current.replenish(metroCfg(), origin, now, gen);
      for (const c of clicks) engineRef.current.click(c.accent, c.time, metroLevel);
      const last = clicks[clicks.length - 1];
      if (last) setBeat(last.beat);
    }, 25);
    return () => {
      window.clearInterval(id);
      schedulerRef.current.bump();
      t.stop();
    };
  }, [metro, bpm, meter.n, meter.d, subdiv, metroLevel, countIn]);

  useEffect(() => {
    if (playState !== "playing") return;
    const events = journalRef.current.events;
    const ctx = engineRef.current.context;
    const now0 = ctx ? ctx.currentTime : performance.now() / 1000;
    if (replayFrom.current < 0) replayClock.current.start(now0);
    const id = window.setInterval(() => {
      const now = ctx ? ctx.currentTime : performance.now() / 1000;
      const t = replayClock.current.timeMs(now);
      const due = replayRef.current.advance(events, t, replayFrom.current);
      replayFrom.current = t;
      for (const ev of due) {
        if (ev.kind === "on" && ev.note != null) {
          engineRef.current.noteOn(
            { id: `play-${ev.tokenId ?? ev.serial}`, origin: "playback", sourceId: "playback", note: ev.note },
            ev.velocity ?? 96,
          );
        } else if (ev.kind === "off") {
          engineRef.current.noteOff({
            id: `play-${ev.tokenId ?? ev.serial}`,
            origin: "playback",
            sourceId: "playback",
            note: ev.note ?? 0,
          });
        } else if (ev.kind === "pedal") {
          engineRef.current.pedal("playback", (ev.value ?? 0) >= 64);
        }
      }
      playbackHeld.current = new Set(replayRef.current.highlighted);
      scheduleHeld();
      if (replayRef.current.cursor >= events.length) {
        replayRef.current.stop();
        setPlayState("stopped");
        replayFrom.current = -1;
      }
    }, 16);
    return () => window.clearInterval(id);
  }, [playState]);

  const msgs = caps ? missingApiMessages(caps) : [];

  const persistTake = async (events: TakeEvent[]) => {
    const pack = engineRef.current.pack?.manifest;
    const rec: TakeRecord = {
      id: journalRef.current.takeId || `take-${Date.now()}`,
      name: `Take ${new Date().toLocaleTimeString()}`,
      created: Date.now(),
      packId: pack?.pack_id ?? activePreset,
      packVersion: pack?.version ?? "?",
      bpm,
      events,
    };
    await saveTake(idbStore, rec);
    setTakes(await listTakes(idbStore));
  };

  const setSustainState = (down: boolean) => {
    setSustain(down);
    engineRef.current.pedal("panel", down);
    logEvent({ t: performance.now(), kind: "pedal", value: down ? 127 : 0 });
  };

  const rangeDrag = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const whites = whiteKeysIn(MIDI_MIN, MIDI_MAX);
    const idx = Math.round(x * Math.max(0, whites.length - span.octaves * 7));
    setStartMidi(whites[Math.max(0, Math.min(whites.length - 1, idx))] ?? MIDI_MIN);
  };

  return (
    <div className={`app ${perfMode ? "performance" : ""}`}>
      <header className="rail">
        <button className="primary" onClick={() => void startAudio()} disabled={status === "Preparing" || audioMissing}>
          {status === "Ready" ? "Ready" : status === "Preparing" ? `Preparing ${Math.round(progress * 100)}%` : "Start"}
        </button>
        <button onClick={grandReset}>Grand</button>
        <div className="status" aria-live="polite">
          {status} · {label}
          {stagedPreset ? ` · staging ${stagedPreset}` : ""}
          {status === "Preparing" ? ` · ${Math.round(progress * 100)}%` : ""}
        </div>
        <label>
          Master
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={master}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMaster(v);
              engineRef.current.setSettings({ master: v });
            }}
          />
        </label>
        <button className="panic" onClick={panic}>
          Panic
        </button>
      </header>
      {perfMode ? null : (
      <div className="rail secondary">
        <button onClick={() => setSettingsOpen((v) => !v)}>{settingsOpen ? "Hide settings" : "Settings"}</button>
        <button onClick={() => setPerfMode(true)}>Perform</button>
        <button
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else void document.documentElement.requestFullscreen?.();
          }}
        >
          Fullscreen
        </button>
        <button
          className={sustain ? "on" : ""}
          onPointerDown={() => {
            if (latch) setSustainState(!sustain);
            else setSustainState(true);
          }}
          onPointerUp={() => {
            if (!latch) setSustainState(false);
          }}
        >
          {latch ? (sustain ? "Sustain latched" : "Sustain latch") : "Sustain"}
        </button>
        <label>
          Transpose
          <input
            type="number"
            min={-12}
            max={12}
            value={transpose}
            onChange={(e) => {
              const v = Number(e.target.value);
              setTranspose(v);
              engineRef.current.setSettings({ transpose: v });
            }}
          />
        </label>
        <label>
          A4
          <input
            type="number"
            min={427}
            max={453}
            step={0.2}
            value={a4}
            onChange={(e) => {
              const v = Number(e.target.value);
              setA4(v);
              engineRef.current.setSettings({ a4Hz: v });
            }}
          />
        </label>
        <button className={metro ? "on" : ""} onClick={() => setMetro((m) => !m)}>
          Metro {metro ? beat + 1 : ""}
        </button>
        <input
          type="range"
          min={11}
          max={280}
          value={bpm}
          aria-label="Tempo"
          onChange={(e) => {
            const v = Number(e.target.value);
            const ctx = engineRef.current.context;
            if (ctx) transportRef.current.setTempo(v, ctx.currentTime, ctx.sampleRate);
            setBpm(v);
          }}
        />
        <button
          onClick={() => {
            const next = tapRef.current.tap(performance.now() / 1000);
            if (next) setBpm(Math.round(next));
          }}
        >
          Tap
        </button>
        <label>
          Meter
          <input
            type="number"
            min={0}
            max={60}
            value={meter.n}
            onChange={(e) => setMeter({ ...meter, n: Number(e.target.value) })}
          />
          /
          <select value={meter.d} onChange={(e) => setMeter({ ...meter, d: Number(e.target.value) })}>
            <option value={2}>2</option>
            <option value={4}>4</option>
            <option value={8}>8</option>
            <option value={16}>16</option>
          </select>
        </label>
        <label>
          Sub
          <input type="number" min={1} max={4} value={subdiv} onChange={(e) => setSubdiv(Number(e.target.value))} />
        </label>
        <label>
          Count
          <input type="number" min={0} max={4} value={countIn} onChange={(e) => setCountIn(Number(e.target.value))} />
        </label>
        <label>
          Metro level
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={metroLevel}
            aria-label="Metro level"
            onChange={(e) => setMetroLevel(Number(e.target.value))}
          />
        </label>
        <button
          onClick={() => {
            if (!recording) {
              const begin = () => {
                journalRef.current.start(`take-${Date.now()}`, performance.now());
                setRecording(true);
              };
              if (countIn > 0 && metro) {
                const ctx = engineRef.current.context;
                const wait = ctx ? Math.max(0, countInEnd(metroCfg(), ctx.currentTime) - ctx.currentTime) : 0;
                window.setTimeout(begin, wait * 1000);
              } else begin();
            } else {
              const leftover = journalRef.current.flush();
              if (leftover) queuePersist(leftover);
              const ev = journalRef.current.stop();
              setRecording(false);
              void persistTake(ev);
            }
          }}
        >
          {recording ? "Stop rec" : "Record"}
        </button>
        <button
          onClick={() => {
            if (playState === "playing") {
              replayRef.current.pause();
              const ctx = engineRef.current.context;
              replayClock.current.pause(ctx ? ctx.currentTime : performance.now() / 1000);
              setPlayState("paused");
              return;
            }
            if (playState === "paused") {
              replayRef.current.resume();
              const ctx = engineRef.current.context;
              replayClock.current.resume(ctx ? ctx.currentTime : performance.now() / 1000);
              setPlayState("playing");
              return;
            }
            replayFrom.current = -1;
            replayRef.current.start(journalRef.current.events);
            setPlayState("playing");
          }}
        >
          {playState === "playing" ? "Pause" : playState === "paused" ? "Resume" : "Play"}
        </button>
        <button
          onClick={() => {
            replayRef.current.stop();
            replayFrom.current = -1;
            setPlayState("stopped");
            panic();
          }}
        >
          Stop
        </button>
        <button
          onClick={() => {
            const ev = journalRef.current.events;
            const smf = writeSmf(ev, bpm);
            const copy = new Uint8Array(smf.byteLength);
            copy.set(smf);
            const blob = new Blob([copy], { type: "audio/midi" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "take.mid";
            a.click();
            setError(smfLossWarnings({ certified: false, dual, split, a4Hz: a4 }).join(" "));
          }}
        >
          MIDI
        </button>
        <button
          onClick={() => {
            void (async () => {
              try {
                const pack = engineRef.current.pack;
                if (!pack) throw new Error("no pack");
                const rendered = renderTakeOffline({
                  manifest: pack.manifest,
                  samples: pack.samples,
                  events: journalRef.current.events,
                  sampleRate: engineRef.current.context?.sampleRate ?? 48000,
                  master,
                  a4Hz: a4,
                  transpose,
                  effects: fx,
                  maxBytes: 80_000_000,
                });
                const copy = new Uint8Array(rendered.wav.byteLength);
                copy.set(new Uint8Array(rendered.wav));
                const blob = new Blob([copy], { type: "audio/wav" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "take.wav";
                a.click();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              }
            })();
          }}
        >
          WAV
        </button>
        {settingsOpen ? (
        <>
        <label>
          Dual
          <input
            type="checkbox"
            checked={dual}
            onChange={(e) => {
              setDual(e.target.checked);
              engineRef.current.setSettings({ dualEnabled: e.target.checked });
            }}
          />
        </label>
        <label>
          Split
          <input
            type="checkbox"
            checked={split}
            onChange={(e) => {
              setSplit(e.target.checked);
              engineRef.current.setSettings({ splitEnabled: e.target.checked });
            }}
          />
        </label>
        <label>
          Split pt
          <input
            type="number"
            min={36}
            max={96}
            value={splitPoint}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSplitPoint(v);
              engineRef.current.setSettings({ splitPoint: v });
            }}
          />
        </label>
        <label>
          Main
          <input type="range" min={0} max={1} step={0.01} value={mainVol} onChange={(e) => {
            const v = Number(e.target.value);
            setMainVol(v);
            engineRef.current.setSettings({ partGain: { main: v, dual: dualVol, split: splitVol } });
          }} />
        </label>
        <label>
          Dual vol
          <input type="range" min={0} max={1} step={0.01} value={dualVol} onChange={(e) => {
            const v = Number(e.target.value);
            setDualVol(v);
            engineRef.current.setSettings({ partGain: { main: mainVol, dual: v, split: splitVol } });
          }} />
        </label>
        <label>
          Split vol
          <input type="range" min={0} max={1} step={0.01} value={splitVol} onChange={(e) => {
            const v = Number(e.target.value);
            setSplitVol(v);
            engineRef.current.setSettings({ partGain: { main: mainVol, dual: dualVol, split: v } });
          }} />
        </label>
        <label>
          Main oct
          <input type="number" min={-2} max={2} value={mainOct} onChange={(e) => {
            const v = Number(e.target.value);
            setMainOct(v);
            engineRef.current.setSettings({ partOctave: { main: v, dual: dualOct, split: splitOct } });
          }} />
        </label>
        <label>
          Dual oct
          <input type="number" min={-2} max={2} value={dualOct} onChange={(e) => {
            const v = Number(e.target.value);
            setDualOct(v);
            engineRef.current.setSettings({ partOctave: { main: mainOct, dual: v, split: splitOct } });
          }} />
        </label>
        <label>
          Split oct
          <input type="number" min={-2} max={2} value={splitOct} onChange={(e) => {
            const v = Number(e.target.value);
            setSplitOct(v);
            engineRef.current.setSettings({ partOctave: { main: mainOct, dual: dualOct, split: v } });
          }} />
        </label>
        <label>
          Latch
          <input type="checkbox" checked={latch} onChange={(e) => setLatch(e.target.checked)} />
        </label>
        <select value={view} onChange={(e) => setView(e.target.value as ViewMode)} aria-label="Key view">
          <option value="overview">Overview</option>
          <option value="1">1 octave</option>
          <option value="2">2 octaves</option>
          <option value="3">3 octaves</option>
          <option value="dual">Dual row</option>
        </select>
        <select value={labels} onChange={(e) => setLabels(e.target.value as LabelStyle)} aria-label="Key labels">
          <option value="off">Labels off</option>
          <option value="scientific">Scientific</option>
          <option value="sharps">Sharps</option>
          <option value="flats">Flats</option>
          <option value="solfege">Solfège</option>
        </select>
        <select value={theme} onChange={(e) => setTheme(e.target.value as "dark" | "light" | "system")} aria-label="Theme">
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">System</option>
        </select>
        <label>
          Key height
          <input type="range" min={180} max={480} value={keyHeight} onChange={(e) => setKeyHeight(Number(e.target.value))} />
        </label>
        <label>
          Dual start
          <input
            type="number"
            min={36}
            max={84}
            value={dualStart}
            onChange={(e) => setDualStart(Math.max(36, Math.min(84, Number(e.target.value) || 60)))}
          />
        </label>
        {handlerP95 != null ? <span className="status">handler p95 {handlerP95.toFixed(2)} ms</span> : null}
        <button
          onClick={() => {
            void requestMidi({
              noteOn: (note, velocity, channel, portId) => {
                if (note < 36 || note > 96) return;
                const id = midiFifo.current.attack(portId, channel, note);
                engineRef.current.noteOn({ id, origin: "midi", sourceId: portId, note }, velocity);
              },
              noteOff: (note, channel, portId) => {
                const id = midiFifo.current.release(portId, channel, note);
                if (!id) return;
                engineRef.current.noteOff({ id, origin: "midi", sourceId: portId, note });
              },
              pedal: (value, _ch, portId) => engineRef.current.pedal(`midi:${portId}`, value >= 64),
              disconnected: (portId) => {
                for (const id of midiFifo.current.clear()) {
                  engineRef.current.noteOff({ id, origin: "midi", sourceId: portId, note: 0 });
                }
                engineRef.current.panic();
                setMidiState("MIDI disconnected");
              },
            }).then((r) => setMidiState(r === "ok" ? "MIDI on" : `MIDI ${r}`));
          }}
        >
          {midiState}
        </button>
        <label>
          Search
          <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Preset search" />
        </label>
        <select value={activePreset} onChange={(e) => void applyPack(e.target.value)} aria-label="Preset">
          {presets.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {p.display}
              {p.available ? "" : " (unavailable)"}
              {favorites.has(p.id) ? " ★" : ""}
            </option>
          ))}
        </select>
        <button
          onClick={() => {
            setFavorites((prev) => {
              const n = new Set(prev);
              if (n.has(activePreset)) n.delete(activePreset);
              else n.add(activePreset);
              return n;
            });
          }}
        >
          Fav
        </button>
        <select value={fx.reverb} onChange={(e) => {
          const next = { ...fx, reverb: e.target.value as ReverbId };
          setFx(next);
          engineRef.current.setEffects(next);
        }} aria-label="Reverb">
          <option value="off">Reverb off</option>
          <option value="room">Room</option>
          <option value="hall">Hall</option>
          <option value="plate">Plate</option>
        </select>
        <label>
          Rev
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={fx.reverbDepth}
            onChange={(e) => {
              const next = { ...fx, reverbDepth: Number(e.target.value) };
              setFx(next);
              engineRef.current.setEffects(next);
            }}
          />
        </label>
        <select value={fx.chorus} onChange={(e) => {
          const next = { ...fx, chorus: e.target.value as ChorusId };
          setFx(next);
          engineRef.current.setEffects(next);
        }} aria-label="Chorus">
          <option value="off">Chorus off</option>
          <option value="chorus1">Chorus 1</option>
          <option value="chorus2">Chorus 2</option>
        </select>
        <label>
          Cho
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={fx.chorusDepth}
            onChange={(e) => {
              const next = { ...fx, chorusDepth: Number(e.target.value) };
              setFx(next);
              engineRef.current.setEffects(next);
            }}
          />
        </label>
        <select value={fx.eq} onChange={(e) => {
          const next = { ...fx, eq: e.target.value as EqId };
          setFx(next);
          engineRef.current.setEffects(next);
        }} aria-label="EQ">
          <option value="flat">EQ flat</option>
          <option value="piano">EQ piano</option>
          <option value="bright">EQ bright</option>
          <option value="warm">EQ warm</option>
          <option value="bass">EQ bass</option>
        </select>
        <label>
          Dry
          <input
            type="checkbox"
            checked={fx.bypass}
            onChange={(e) => {
              const next = { ...fx, bypass: e.target.checked };
              setFx(next);
              engineRef.current.setEffects(next);
            }}
          />
        </label>
        <select value={velMode} onChange={(e) => setVelMode(e.target.value as "manual" | "position")} aria-label="Velocity mode">
          <option value="position">Position velocity</option>
          <option value="manual">Manual velocity</option>
        </select>
        <label>
          Vel
          <input type="number" min={1} max={127} value={manualVel} onChange={(e) => setManualVel(Number(e.target.value))} />
        </label>
        <span className="status">{storageText} · {offlineCopy}{packBytes ? ` · ${(packBytes / 1e6).toFixed(0)} MB encoded` : ""}</span>
        <button onClick={resetPrefs}>Reset prefs</button>
        <button
          onClick={() => {
            const st = updateGate.current.request(engineRef.current.liveVoiceCount(), recording, false);
            setUpdateText(st);
            if (st === "waiting") {
              void navigator.serviceWorker?.getRegistration().then((reg) => {
                reg?.waiting?.postMessage("SKIP_WAITING");
                setUpdateText(updateGate.current.apply(true));
              });
            }
          }}
        >
          Update {updateText}
        </button>
        </>
        ) : null}
      </div>
      )}
      {perfMode ? (
        <div className="rail secondary">
          <button onClick={() => setPerfMode(false)}>Exit perform</button>
          <button
            className={sustain ? "on" : ""}
            onPointerDown={() => setSustainState(true)}
            onPointerUp={() => setSustainState(false)}
          >
            Sustain
          </button>
        </div>
      ) : null}
      {settingsOpen && takes.length ? (
        <div className="rail secondary">
          {takes.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                journalRef.current.events = t.events;
              }}
            >
              {t.name}
            </button>
          ))}
          <button
            onClick={() => {
              const blob = new Blob([exportProject(takes)], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "piano61-project.json";
              a.click();
            }}
          >
            Backup
          </button>
          <label>
            Restore
            <input
              type="file"
              accept="application/json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then((txt) => importProject(idbStore, txt).then(() => listTakes(idbStore).then(setTakes))).catch((err) => {
                  setError(err instanceof Error ? err.message : String(err));
                });
              }}
            />
          </label>
          <button
            onClick={() => {
              const id = takes[0]?.id;
              if (!id) return;
              if (!window.confirm("Delete this take?")) return;
              void deleteTake(idbStore, id, true).then(() => listTakes(idbStore).then(setTakes));
            }}
          >
            Delete take
          </button>
        </div>
      ) : null}
      {status === "Locked" || status === "Preparing" ? (
        <div className="banner">
          First run downloads the local piano pack onto this device. Development pack is the independent Salamander grand
          {packBytes ? ` (${(packBytes / 1e6).toFixed(0)} MB encoded)` : " (about 622 MB encoded)"}.
          Sound stays labeled pending until a Yamaha 001 grant exists. Press Start after the trusted gesture. Cancel by leaving this page.
        </div>
      ) : null}
      {error ? <div className="banner">{error}</div> : null}
      {msgs.length ? (
        <div className="banner">
          {msgs.map((m) => (
            <div key={m}>{m}</div>
          ))}
        </div>
      ) : null}
      <div
        className="range"
        onPointerDown={(e) => rangeDrag(e.clientX, e.currentTarget)}
        onPointerMove={(e) => {
          if (e.buttons) rangeDrag(e.clientX, e.currentTarget);
        }}
      >
        <button onClick={() => setStartMidi((s) => Math.max(MIDI_MIN, s - 12))}>Prev</button>
        <div>
          {noteName(view === "overview" ? MIDI_MIN : startMidi)} – {noteName(endMidi)} · keys {whiteKeysIn(MIDI_MIN, MIDI_MAX).length} white
          {view === "dual" ? ` · dual ${noteName(dualStart)}` : ""}
        </div>
        <button onClick={() => setStartMidi((s) => Math.min(MIDI_MAX - 12, s + 12))}>Next</button>
      </div>
      <div
        className="keys"
        ref={keysRef}
        style={{ minHeight: keyHeight }}
        role="group"
        aria-label="Piano keys"
        onPointerDown={(e) => {
          if (!acceptsPointer(e.button, e.pointerType)) return;
          try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          } catch {
            /* capture can fail if the pointer already ended */
          }
          const t0 = performance.now();
          const p = localFromClient(e.clientX, e.clientY, originRef.current);
          routerRef.current?.down(e.pointerId, p.x, p.y);
          const dt = performance.now() - t0;
          handlerTimes.current.push(dt);
          if (handlerTimes.current.length > 128) handlerTimes.current.shift();
          scheduleHeld();
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          for (const sample of coalescedClientPoints(e.nativeEvent)) {
            const p = localFromClient(sample.clientX, sample.clientY, originRef.current);
            routerRef.current?.move(e.pointerId, p.x, p.y);
          }
          scheduleHeld();
        }}
        onPointerUp={(e) => {
          routerRef.current?.up(e.pointerId);
          scheduleHeld();
        }}
        onPointerCancel={(e) => {
          routerRef.current?.cancel(e.pointerId);
          scheduleHeld();
        }}
        onLostPointerCapture={(e) => {
          routerRef.current?.cancel(e.pointerId);
          scheduleHeld();
        }}
      >
        {layout.keys
          .filter((k) => !k.black)
          .map((k) => (
            <button
              type="button"
              key={`${k.midi}-${k.rect.y}`}
              className={`key white ${held.has(k.midi) ? "held" : ""}`}
              style={{ left: k.rect.x, top: k.rect.y, width: k.rect.w, height: k.rect.h }}
              data-midi={k.midi}
              aria-label={noteName(k.midi)}
              aria-pressed={held.has(k.midi)}
            >
              {labels !== "off" ? <span>{keyLabel(k.midi, labels)}</span> : null}
            </button>
          ))}
        {layout.keys
          .filter((k) => k.black)
          .map((k) => (
            <button
              type="button"
              key={`${k.midi}-${k.rect.y}`}
              className={`key black ${held.has(k.midi) ? "held" : ""}`}
              style={{ left: k.rect.x, top: k.rect.y, width: k.rect.w, height: k.rect.h }}
              data-midi={k.midi}
              aria-label={noteName(k.midi)}
              aria-pressed={held.has(k.midi)}
            />
          ))}
      </div>
    </div>
  );
}
