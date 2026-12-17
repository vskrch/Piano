import { synthesizeDemoMelodyPcm, transcribeAudioPcm, type TranscriptionResult } from "./transcribe";
import type { StudioAudio, StudioVocals } from "./modelTranscription";
import { MODEL_SAMPLE_RATE, type AnalysisInput, type AnalysisMessage, type AnalysisStep } from "./songAnalysis";

/** The note under Song Lab's result when the Studio pack was asked for (or skipped) and did not do all of its job. */
const skippedNote = (reason: string) => (/^Studio /.test(reason) ? reason : `Studio separation was skipped (${reason}), so the standard separator was used`);

/** Records which separator was used. Untouched when the Studio pack was never involved. */
const withStudio = (result: TranscriptionResult, requested: boolean, note: string | undefined): TranscriptionResult =>
  requested || note
    ? { ...result, summary: { ...result.summary, separation: result.summary.separation ?? "standard", ...(note ? { studioNote: note } : {}) } }
    : result;

/** Keeps a fetched YouTube recording tagged as a YouTube source rather than a generic upload. */
const withSource = (result: TranscriptionResult, source: "audio" | "youtube" | undefined): TranscriptionResult =>
  source === "youtube" && result.program.source !== "youtube"
    ? { ...result, program: { ...result.program, source: "youtube" } }
    : result;

/**
 * Analysis worker: uploaded recordings and the built-in sample song both go through the on-device models first.
 * The built-in DSP transcriber is only a fallback for browsers where the model assets or the WebAssembly
 * backend are unavailable. With the Studio pack on, its vocals (and, on the same GPU, CREPE full) replace the
 * standard separator's and tracker; if the pack cannot run, the standard separator does for the whole song, and if
 * the models cannot run, the basic detector does.
 */
self.onmessage = async ({ data }: MessageEvent<AnalysisInput>) => {
  const send = (message: AnalysisMessage) => self.postMessage(message);
  const fallback = data.kind === "file" ? "basic" : "sample";
  const pcm = data.kind === "file" ? data.pcm : synthesizeDemoMelodyPcm(MODEL_SAMPLE_RATE).pcm;
  const sampleRate = data.kind === "file" ? data.sampleRate : MODEL_SAMPLE_RATE;
  const requested = data.kind === "file" && !!(data.studioL || data.studioSkipped);
  const skipped = data.kind === "file" ? data.studioSkipped : undefined;
  let note = skipped ? skippedNote(skipped) : undefined;
  const source = data.kind === "file" ? data.source : undefined;
  // The wide channels are the biggest buffers of the job: this worker is the only owner, and the only references are
  // in `wide`, which `studioVocals` empties the moment the separation is done (or which is emptied here if skipped).
  const wide: StudioAudio = data.kind === "file" ? { left: data.studioL, right: data.studioR } : {};
  if (data.kind === "file") {
    delete data.studioL;
    delete data.studioR;
  }
  let reason: string;
  try {
    send({ progress: 0, stage: "load" });
    const pipeline = await import("./modelTranscription");
    const { transcribeWithModel, loadSongModels, disposeSongModels } = pipeline;
    const models = await loadSongModels();
    if (models.vocalError) console.warn(`Song Lab vocal models unavailable: ${models.vocalError}`);
    try {
      let last = -1;
      const emit = (fraction: number, stage: AnalysisStep) => {
        const progress = Math.round(fraction * 100);
        if (progress !== last) send({ progress, stage });
        last = progress;
      };
      let studio: StudioVocals | null = null;
      if (wide.left && wide.right && !models.pitch) {
        wide.left = wide.right = undefined;
        note = "Studio needs the standard pitch model, which could not load; used the standard separator.";
      } else if (wide.left && wide.right) {
        const { studioVocals, STUDIO_STAGE_WEIGHTS } = pipeline;
        // Downloads fill the load stage; the separation and the pitch tracking share the voice and melody stages' bars.
        const separated = await studioVocals(wide, pcm.length, (value, stage) => {
          const [from, to] = stage === "load" ? [0, 1] : STUDIO_STAGE_WEIGHTS[stage];
          emit(from + (to - from) * value, stage);
        });
        studio = separated.studio;
        note = separated.note ?? note;
        last = -1;
      }
      const result = transcribeWithModel(pcm, data.title, models, emit, studio ?? undefined);
      send({ result: withSource(withStudio(result, requested, note), source), method: "ai" });
      return;
    } finally {
      disposeSongModels(models);
    }
  } catch (error) {
    // Keep analysis usable when model assets or the browser backend are unavailable, but say why.
    reason = (error instanceof Error ? error.message : String(error)).slice(0, 200);
    console.warn(`Song Lab on-device AI unavailable: ${reason}`);
  }
  wide.left = wide.right = undefined;
  try {
    const result = transcribeAudioPcm(pcm, sampleRate, { title: data.title, ...(source ? { source } : {}), maxSeconds: pcm.length / sampleRate });
    send({ result: withSource(withStudio(result, requested, note), source), method: fallback, reason });
  } catch {
    send({ error: "Analysis stopped. Try again with a short MP3 or WAV recording." });
  }
};
