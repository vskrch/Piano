import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ChorusId, EffectSettings, EqId, ReverbId } from "../engine/dsp";
import type { PianoEngine } from "../engine/engine";
import type { searchPresets } from "../packs/catalog";
import { clampFloat, clampInt } from "../input/sanitize";
import type { ResponseCurve } from "../input/velocity";
import { requestMidi, type MidiFifo } from "../input/midi";
import { smfLossWarnings, writeSmf, type TakeEvent, type TakeJournal } from "../takes/journal";
import { deleteTake, exportProject, importProject, listTakes, type TakeRecord } from "../takes/projects";
import { exportTakeWav } from "../takes/render";
import type { Transport } from "../clock/transport";
import type { TapTempo } from "../clock/metronome";
import { idbStore } from "../offline/idb";
import type { UpdateGate } from "../offline/update";
import type { ListenSession } from "./listenSession";
import { downloadBlob } from "./download";
import type { LabelStyle, SettingsTab, ThemeChoice, ViewMode } from "./options";

export interface SettingsPanelProps {
  showAll: boolean;
  setShowAll: (open: boolean) => void;
  a4: number;
  activePreset: string;
  bpm: number;
  countIn: number;
  dual: boolean;
  dualOct: number;
  dualStart: number;
  dualVol: number;
  favorites: Set<string>;
  fx: EffectSettings;
  keyHeight: number;
  labels: LabelStyle;
  latch: boolean;
  loadedTake: string | null;
  mainOct: number;
  mainVol: number;
  manualVel: number;
  meter: { n: number; d: number };
  metroLevel: number;
  midiState: string;
  query: string;
  settingsTab: SettingsTab;
  split: boolean;
  splitOct: number;
  splitPoint: number;
  splitVol: number;
  subdiv: number;
  takes: TakeRecord[];
  theme: ThemeChoice;
  touchCurve: ResponseCurve;
  transpose: number;
  updateText: string;
  velMode: "manual" | "position";
  view: ViewMode;
  setA4: Dispatch<SetStateAction<number>>;
  setBpm: Dispatch<SetStateAction<number>>;
  setCountIn: Dispatch<SetStateAction<number>>;
  setDual: Dispatch<SetStateAction<boolean>>;
  setDualOct: Dispatch<SetStateAction<number>>;
  setDualStart: Dispatch<SetStateAction<number>>;
  setDualVol: Dispatch<SetStateAction<number>>;
  setFavorites: Dispatch<SetStateAction<Set<string>>>;
  setFx: Dispatch<SetStateAction<EffectSettings>>;
  setKeyHeight: Dispatch<SetStateAction<number>>;
  setLabels: Dispatch<SetStateAction<LabelStyle>>;
  setLoadedTake: Dispatch<SetStateAction<string | null>>;
  setMainOct: Dispatch<SetStateAction<number>>;
  setMainVol: Dispatch<SetStateAction<number>>;
  setManualVel: Dispatch<SetStateAction<number>>;
  setMeter: Dispatch<SetStateAction<{ n: number; d: number }>>;
  setMetroLevel: Dispatch<SetStateAction<number>>;
  setMidiState: Dispatch<SetStateAction<string>>;
  setQuery: Dispatch<SetStateAction<string>>;
  setSettingsTab: Dispatch<SetStateAction<SettingsTab>>;
  setSplit: Dispatch<SetStateAction<boolean>>;
  setSplitOct: Dispatch<SetStateAction<number>>;
  setSplitPoint: Dispatch<SetStateAction<number>>;
  setSplitVol: Dispatch<SetStateAction<number>>;
  setSubdiv: Dispatch<SetStateAction<number>>;
  setTakes: Dispatch<SetStateAction<TakeRecord[]>>;
  setTheme: Dispatch<SetStateAction<ThemeChoice>>;
  setTouchCurve: Dispatch<SetStateAction<ResponseCurve>>;
  setTranspose: Dispatch<SetStateAction<number>>;
  setUpdateText: Dispatch<SetStateAction<string>>;
  setVelMode: Dispatch<SetStateAction<"manual" | "position">>;
  setView: Dispatch<SetStateAction<ViewMode>>;
  applyPack: (id: string) => Promise<void>;
  grandReset: () => void;
  handlerP95: number | null;
  latencyMs: number | null;
  missingPresets: Set<string>;
  offlineCopy: string;
  packBytes: number;
  presets: ReturnType<typeof searchPresets>;
  recordPending: boolean;
  recording: boolean;
  resetPrefs: () => void;
  scheduleHeld: () => void;
  stagedPreset: string | null;
  startAudio: () => Promise<void>;
  storageText: string;
  toggleLatch: () => void;
  notifyCoach: (midi: number) => void;
  logEvent: (ev: Omit<TakeEvent, "serial">) => void;
  setError: (text: string | null) => void;
  onClose: () => void;
  soundLabel: string;
  engineRef: RefObject<PianoEngine>;
  journalRef: RefObject<TakeJournal>;
  transportRef: RefObject<Transport>;
  tapRef: RefObject<TapTempo>;
  midiFifo: RefObject<MidiFifo>;
  midiHeld: RefObject<Map<string, number>>;
  listenRef: RefObject<ListenSession | null>;
  songTuningRef: RefObject<number | undefined>;
  updateGate: RefObject<UpdateGate>;
  updateRequested: RefObject<boolean>;
  updateTimer: RefObject<number | null>;
}

/** Every control that is not needed to play or learn, one short section at a time. */
export function SettingsPanel({
  a4, activePreset, bpm, countIn, dual, dualOct, dualStart, dualVol, favorites, fx, keyHeight, labels, latch, loadedTake, mainOct, mainVol, manualVel, meter, metroLevel, midiState, query, settingsTab, split, splitOct, splitPoint, splitVol, subdiv, takes, theme, touchCurve, transpose, updateText, velMode, view, setA4, setBpm, setCountIn, setDual, setDualOct, setDualStart, setDualVol, setFavorites, setFx, setKeyHeight, setLabels, setLoadedTake, setMainOct, setMainVol, setManualVel, setMeter, setMetroLevel, setMidiState, setQuery, setSettingsTab, setSplit, setSplitOct, setSplitPoint, setSplitVol, setSubdiv, setTakes, setTheme, setTouchCurve, setTranspose, setUpdateText, setVelMode, setView, applyPack, grandReset, handlerP95, latencyMs, missingPresets, offlineCopy, packBytes, presets, recordPending, recording, resetPrefs, scheduleHeld, stagedPreset, startAudio, storageText, toggleLatch, notifyCoach, logEvent, setError, onClose, soundLabel, engineRef, journalRef, transportRef, tapRef, midiFifo, midiHeld, listenRef, songTuningRef, updateGate, updateRequested, updateTimer,
  showAll, setShowAll,
}: SettingsPanelProps) {
  const toggle = (on: boolean, text: string, onClick: () => void) => (
    <button type="button" aria-pressed={on} className={on ? "on" : ""} onClick={onClick}>{text}</button>
  );
  return (
    <div className={`settings-drawer${showAll ? " all" : ""}`}>
      <div className="settings-head">
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        {([
          ["sound", "Sound"],
          ["effects", "Effects"],
          ["keys", "Keys"],
          ["metro", "Metronome"],
          ["data", "Data"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={settingsTab === id}
            className={settingsTab === id ? "on" : ""}
            onClick={() => setSettingsTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
        <button type="button" className="quiet" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? "Simple view" : "Show all"}
        </button>
      </div>
      <div className="settings-groups">
      <div className={`settings-group${settingsTab === "sound" ? " active" : ""}`}>
        <span className="group-title">Sound & Touch</span>
        <label>
          Piano sound
          <select value={activePreset} disabled={stagedPreset !== null} onChange={(e) => void applyPack(e.target.value)} aria-label="Preset">
            {presets.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.available || missingPresets.has(p.id)}>
                {p.display}
                {!p.available ? " (unavailable)" : missingPresets.has(p.id) ? " (not installed)" : ""}
                {favorites.has(p.id) ? " ★" : ""}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={grandReset} disabled={stagedPreset !== null}>Reset to grand piano</button>
        <details className="settings-more" open={showAll}>
          <summary>Touch, tuning and more</summary>
        <label>
          Touch
          <select value={touchCurve} disabled={velMode === "manual"} onChange={(e) => setTouchCurve(e.target.value as ResponseCurve)} aria-label="Touch response">
            <option value="soft">Touch: Soft</option>
            <option value="medium">Touch: Medium</option>
            <option value="hard">Touch: Hard</option>
            <option value="off">Touch: Fixed</option>
          </select>
        </label>
        <label>
          Loudness
          <select value={velMode} onChange={(e) => setVelMode(e.target.value as "manual" | "position")} aria-label="Velocity mode">
            <option value="position">Loudness from where you tap</option>
            <option value="manual">Fixed loudness</option>
          </select>
        </label>
        <label>
          Fixed velocity
          <input type="number" min={1} max={127} value={manualVel} onChange={(e) => setManualVel(clampInt(Number(e.target.value), 1, 127, 96))} />
        </label>
        <label>
          Transpose
          <input
            type="number"
            min={-12}
            max={12}
            value={transpose}
            onChange={(e) => {
              const v = clampInt(Number(e.target.value), -12, 12, 0);
              setTranspose(v);
              engineRef.current.setSettings({ transpose: v });
            }}
          />
        </label>
        <label>
          Tuning (A4, Hz)
          <input
            type="number"
            min={427}
            max={453}
            step={0.2}
            value={a4}
            onChange={(e) => {
              const v = clampFloat(Number(e.target.value), 427, 453, 440);
              setA4(v);
              engineRef.current.setSettings({ a4Hz: v });
            }}
          />
        </label>
        {toggle(latch, latch ? "Sustain latch: On" : "Sustain latch", toggleLatch)}
        <label>
          Find a sound
          <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Preset search" />
        </label>
        <button
          type="button"
          onClick={() => {
            setFavorites((prev) => {
              const n = new Set(prev);
              if (n.has(activePreset)) n.delete(activePreset);
              else n.add(activePreset);
              return n;
            });
          }}
        >
          Favourite this sound
        </button>
        </details>
      </div>

      <div className={`settings-group${settingsTab === "effects" ? " active" : ""}`}>
        <span className="group-title">Room & Effects</span>
        <label>
          Room
          <select
            value={fx.reverb}
            onChange={(e) => {
              const next = { ...fx, reverb: e.target.value as ReverbId };
              setFx(next);
              engineRef.current.setEffects(next);
            }}
            aria-label="Reverb"
          >
            <option value="off">Off</option>
            <option value="room">Room</option>
            <option value="hall">Concert hall</option>
            <option value="plate">Plate</option>
          </select>
        </label>
        <label>
          Room amount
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
        <label>
          Chorus type
          <select
            value={fx.chorus}
            onChange={(e) => {
              const next = { ...fx, chorus: e.target.value as ChorusId };
              setFx(next);
              engineRef.current.setEffects(next);
            }}
            aria-label="Chorus"
          >
            <option value="off">Off</option>
            <option value="chorus1">Chorus 1</option>
            <option value="chorus2">Chorus 2</option>
          </select>
        </label>
        <label>
          Chorus amount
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
        <label>
          Tone
          <select
            value={fx.eq}
            onChange={(e) => {
              const next = { ...fx, eq: e.target.value as EqId };
              setFx(next);
              engineRef.current.setEffects(next);
            }}
            aria-label="EQ"
          >
            <option value="piano">Concert piano</option>
            <option value="flat">Flat</option>
            <option value="bright">Bright</option>
            <option value="warm">Warm</option>
            <option value="bass">Bass</option>
          </select>
        </label>
        {toggle(fx.bypass, fx.bypass ? "Dry (no effects): On" : "Dry (no effects)", () => {
          const next = { ...fx, bypass: !fx.bypass };
          setFx(next);
          engineRef.current.setEffects(next);
        })}
      </div>

      <div className={`settings-group${settingsTab === "keys" ? " active" : ""}`}>
        <span className="group-title">Keyboard & Labels</span>
        <label>
          Keys on screen
          <select value={view} onChange={(e) => setView(e.target.value as ViewMode)} aria-label="Key view">
            <option value="overview">Overview (61 keys)</option>
            <option value="1">1 octave</option>
            <option value="2">2 octaves</option>
            <option value="3">3 octaves</option>
            <option value="dual">Dual row</option>
          </select>
        </label>
        <label>
          Names on keys
          <select value={labels} onChange={(e) => setLabels(e.target.value as LabelStyle)} aria-label="Key labels">
            <option value="letters">C D E</option>
            <option value="scientific">C4 D4 E4</option>
            <option value="sharps">Sharps</option>
            <option value="flats">Flats</option>
            <option value="solfege">Do Re Mi</option>
            <option value="sargam">Sa Re Ga (Sa = key note)</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label>
          Theme
          <select value={theme} onChange={(e) => setTheme(e.target.value as "dark" | "light" | "system")} aria-label="Theme">
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="system">Match my device</option>
          </select>
        </label>
        <label>
          Key height
          <input type="range" min={180} max={460} value={keyHeight} onChange={(e) => setKeyHeight(Number(e.target.value))} />
        </label>
        <details className="settings-more" open={showAll || dual || split}>
          <summary>Two sounds at once (Dual and Split)</summary>
        {toggle(dual, dual ? "Dual: On" : "Dual", () => {
          setDual(!dual);
          engineRef.current.setSettings({ dualEnabled: !dual });
        })}
        {toggle(split, split ? "Split: On" : "Split", () => {
          setSplit(!split);
          engineRef.current.setSettings({ splitEnabled: !split });
        })}
        <label>
          Split at
          <input
            type="number"
            min={36}
            max={96}
            value={splitPoint}
            onChange={(e) => {
              const v = clampInt(Number(e.target.value), 36, 96, 54);
              setSplitPoint(v);
              engineRef.current.setSettings({ splitPoint: v });
            }}
          />
        </label>
        <label>
          Main volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={mainVol}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMainVol(v);
              engineRef.current.setSettings({ partGain: { main: v, dual: dualVol, split: splitVol } });
            }}
          />
        </label>
        <label>
          Dual volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={dualVol}
            onChange={(e) => {
              const v = Number(e.target.value);
              setDualVol(v);
              engineRef.current.setSettings({ partGain: { main: mainVol, dual: v, split: splitVol } });
            }}
          />
        </label>
        <label>
          Split volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={splitVol}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSplitVol(v);
              engineRef.current.setSettings({ partGain: { main: mainVol, dual: dualVol, split: v } });
            }}
          />
        </label>
        <label>
          Main octave
          <input
            type="number"
            min={-2}
            max={2}
            value={mainOct}
            onChange={(e) => {
              const v = clampInt(Number(e.target.value), -2, 2, 0);
              setMainOct(v);
              engineRef.current.setSettings({ partOctave: { main: v, dual: dualOct, split: splitOct } });
            }}
          />
        </label>
        <label>
          Dual octave
          <input
            type="number"
            min={-2}
            max={2}
            value={dualOct}
            onChange={(e) => {
              const v = clampInt(Number(e.target.value), -2, 2, 0);
              setDualOct(v);
              engineRef.current.setSettings({ partOctave: { main: mainOct, dual: v, split: splitOct } });
            }}
          />
        </label>
        <label>
          Split octave
          <input
            type="number"
            min={-2}
            max={2}
            value={splitOct}
            onChange={(e) => {
              const v = clampInt(Number(e.target.value), -2, 2, 0);
              setSplitOct(v);
              engineRef.current.setSettings({ partOctave: { main: mainOct, dual: dualOct, split: v } });
            }}
          />
        </label>
        <label>
          Dual start
          <input type="number" min={36} max={84} value={dualStart} onChange={(e) => setDualStart(Math.max(36, Math.min(84, Number(e.target.value) || 60)))} />
        </label>
        </details>
      </div>

      <div className={`settings-group${settingsTab === "metro" ? " active" : ""}`}>
        <span className="group-title">Metronome & Export</span>
        <label>
          BPM {bpm}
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
        </label>
        <button
          type="button"
          onClick={() => {
            const next = tapRef.current.tap(performance.now() / 1000);
            if (next) setBpm(Math.round(next));
          }}
        >
          Tap
        </button>
        <label>
          Beats in a bar
          <input type="number" min={0} max={60} value={meter.n} onChange={(e) => setMeter({ ...meter, n: clampInt(Number(e.target.value), 0, 60, 4) })} />
          /
          <select value={meter.d} onChange={(e) => setMeter({ ...meter, d: Number(e.target.value) })} aria-label="Beat unit">
            <option value={2}>2</option>
            <option value={4}>4</option>
            <option value={8}>8</option>
            <option value={16}>16</option>
          </select>
        </label>
        <label>
          Clicks per beat
          <input type="number" min={1} max={4} value={subdiv} onChange={(e) => setSubdiv(clampInt(Number(e.target.value), 1, 4, 1))} />
        </label>
        <label>
          Count-in bars
          <input type="number" min={0} max={4} value={countIn} onChange={(e) => setCountIn(clampInt(Number(e.target.value), 0, 4, 0))} />
        </label>
        <label>
          Click level
          <input type="range" min={0} max={1} step={0.01} value={metroLevel} aria-label="Metro level" onChange={(e) => setMetroLevel(Number(e.target.value))} />
        </label>
        <button
          type="button"
          onClick={() => {
            const ev = journalRef.current.events;
            const smf = writeSmf(ev, bpm);
            const copy = new Uint8Array(smf.byteLength);
            copy.set(smf);
            downloadBlob(new Blob([copy], { type: "audio/midi" }), "take.mid");
            setError(smfLossWarnings({ certified: false, dual, split, a4Hz: a4 }).join(" "));
          }}
        >
          Export MIDI
        </button>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              try {
                const wav = await exportTakeWav(engineRef.current, journalRef.current.events, 80_000_000);
                downloadBlob(new Blob([wav], { type: "audio/wav" }), "take.wav");
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              }
            })();
          }}
        >
          Export WAV
        </button>
        {takes.length ? (
          <>
            {takes.map((t) => (
              <button
                key={t.id}
                type="button"
                className={loadedTake === t.id ? "on" : ""}
                disabled={recording || recordPending}
                title={recording || recordPending ? "Stop recording before loading another take" : undefined}
                onClick={() => {
                  // Loading a take replaces the journal buffer; doing that mid-recording would
                  // save the loaded take plus the new notes and lose the take being recorded.
                  if (recording || recordPending) return;
                  journalRef.current.events = t.events;
                  setLoadedTake(t.id);
                }}
              >
                {t.name}
              </button>
            ))}
            <button type="button" onClick={() => downloadBlob(new Blob([exportProject(takes)], { type: "application/json" }), "piano61-project.json")}>
              Backup
            </button>
            <button
              type="button"
              onClick={() => {
                const id = loadedTake ?? takes[0]?.id;
                if (!id || !window.confirm("Delete this take?")) return;
                void deleteTake(idbStore, id, true).then(() => {
                  if (loadedTake === id) setLoadedTake(null);
                  return listTakes(idbStore).then(setTakes);
                });
              }}
            >
              Delete take
            </button>
          </>
        ) : null}
        <label>
          Restore a backup
          <input
            type="file"
            accept="application/json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void file
                .text()
                .then((txt) => importProject(idbStore, txt).then(() => listTakes(idbStore).then(setTakes)))
                .catch((err) => {
                  setError(err instanceof Error ? err.message : String(err));
                });
            }}
          />
        </label>
      </div>

      <div className={`settings-group${settingsTab === "data" ? " active" : ""}`}>
        <span className="group-title">MIDI, Storage & Diagnostics</span>
        <button
          type="button"
          onClick={() => {
            if (engineRef.current.state !== "ready") void startAudio();
            void requestMidi({
              noteOn: (note, velocity, channel, portId) => {
                if (note < 36 || note > 96 || engineRef.current.state !== "ready") return;
                const id = midiFifo.current.attack(portId, channel, note);
                engineRef.current.noteOn({ id, origin: "midi", sourceId: portId, note }, velocity, undefined, songTuningRef.current);
                listenRef.current?.mark([note]);
                midiHeld.current.set(id, note);
                scheduleHeld();
                logEvent({ t: performance.now(), kind: "on", tokenId: id, note, velocity });
                notifyCoach(note);
              },
              noteOff: (note, channel, portId) => {
                const id = midiFifo.current.release(portId, channel, note);
                if (!id) return;
                engineRef.current.noteOff({ id, origin: "midi", sourceId: portId, note });
                midiHeld.current.delete(id);
                scheduleHeld();
                logEvent({ t: performance.now(), kind: "off", tokenId: id, note });
              },
              pedal: (value, channel, portId) => {
                engineRef.current.pedal(`midi:${portId}:${channel}`, value >= 64);
                logEvent({ t: performance.now(), kind: "pedal", value });
              },
              allNotesOff: (portId) => {
                // All Sound Off / All Notes Off must not leave a stuck hardware note when the
                // device changes patch or the pedal is still down.
                for (const id of midiFifo.current.clearPort(portId)) {
                  const note = midiHeld.current.get(id);
                  if (note == null) continue;
                  engineRef.current.cancelNote({ id, origin: "midi", sourceId: portId, note });
                  logEvent({ t: performance.now(), kind: "off", tokenId: id, note });
                  midiHeld.current.delete(id);
                }
                for (let ch = 0; ch < 16; ch++) engineRef.current.pedal(`midi:${portId}:${ch}`, false);
                scheduleHeld();
              },
              disconnected: (portId) => {
                for (const id of midiFifo.current.clearPort(portId)) {
                  const note = midiHeld.current.get(id);
                  if (note == null) continue;
                  engineRef.current.noteOff({ id, origin: "midi", sourceId: portId, note });
                  logEvent({ t: performance.now(), kind: "off", tokenId: id, note });
                  midiHeld.current.delete(id);
                }
                for (let ch = 0; ch < 16; ch++) engineRef.current.pedal(`midi:${portId}:${ch}`, false);
                scheduleHeld();
                setMidiState("MIDI disconnected");
              },
            }).then((r) => setMidiState(r === "ok" ? "MIDI on" : `MIDI ${r}`));
          }}
        >
          {midiState}
        </button>
        {handlerP95 != null ? <span className="status">handler p95 {handlerP95.toFixed(2)} ms</span> : null}
        {latencyMs != null ? <span className="status">device output {latencyMs.toFixed(1)} ms</span> : null}
        <span className="status">
          {storageText} · {offlineCopy}
          {packBytes ? ` · ${(packBytes / 1e6).toFixed(0)} MB pack` : ""}
        </span>
        <a href={`${import.meta.env.BASE_URL}packs/practice-grand/NOTICE.txt`} target="_blank" rel="noreferrer">Sample credits</a>
        <button type="button" onClick={resetPrefs}>Reset prefs</button>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              if (!("serviceWorker" in navigator)) {
                setUpdateText("unavailable");
                return;
              }
              const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
              if (!reg?.waiting) {
                updateGate.current.apply(false);
                setUpdateText("idle");
                return;
              }
              const st = updateGate.current.request(engineRef.current.liveVoiceCount(), recording, false);
              setUpdateText(st);
              if (st !== "waiting") return;
              // Wait for controllerchange before claiming success; the listener reloads only
              // after this explicit request.
              updateRequested.current = true;
              setUpdateText("applying");
              reg.waiting.postMessage("SKIP_WAITING");
              // A worker that never activates would leave the button stuck on "applying" and
              // make an unrelated controllerchange reload the page later.
              if (updateTimer.current != null) window.clearTimeout(updateTimer.current);
              updateTimer.current = window.setTimeout(() => {
                updateTimer.current = null;
                if (!updateRequested.current) return;
                updateRequested.current = false;
                updateGate.current.apply(false);
                setUpdateText("idle");
                setError("The update did not start. Reopen the app to try again.");
              }, 8000);
            })();
          }}
        >
          Update {updateText}
        </button>
      </div>
      </div>
    </div>
  );
}

export default SettingsPanel;
