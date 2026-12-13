import { synthesizeDemoMelodyPcm, transcribeAudioPcm } from "./transcribe";
import { MODEL_SAMPLE_RATE, type AnalysisInput, type AnalysisMessage } from "./songAnalysis";

/**
 * Analysis worker: uploaded recordings and the built-in sample song both go through the on-device models first.
 * The built-in DSP transcriber is only a fallback for browsers where the model assets or the WebAssembly
 * backend are unavailable.
 */
self.onmessage = async ({ data }: MessageEvent<AnalysisInput>) => {
  const send = (message: AnalysisMessage) => self.postMessage(message);
  const fallback = data.kind === "file" ? "basic" : "sample";
  const pcm = data.kind === "file" ? data.pcm : synthesizeDemoMelodyPcm(MODEL_SAMPLE_RATE).pcm;
  const sampleRate = data.kind === "file" ? data.sampleRate : MODEL_SAMPLE_RATE;
  let reason: string;
  try {
    send({ progress: 0, stage: "load" });
    const { transcribeWithModel, loadSongModels, disposeSongModels } = await import("./modelTranscription");
    const models = await loadSongModels();
    if (models.vocalError) console.warn(`Song Lab vocal models unavailable: ${models.vocalError}`);
    try {
      let last = -1;
      const result = transcribeWithModel(pcm, data.title, models, (value, stage) => {
        const progress = Math.round(value * 100);
        if (progress !== last) send({ progress, stage });
        last = progress;
      });
      send({ result, method: "ai" });
      return;
    } finally {
      disposeSongModels(models);
    }
  } catch (error) {
    // Keep analysis usable when model assets or the browser backend are unavailable, but say why.
    reason = (error instanceof Error ? error.message : String(error)).slice(0, 200);
    console.warn(`Song Lab on-device AI unavailable: ${reason}`);
  }
  try {
    const result = transcribeAudioPcm(pcm, sampleRate, { title: data.title, maxSeconds: pcm.length / sampleRate });
    send({ result, method: fallback, reason });
  } catch {
    send({ error: "Analysis stopped. Try again with a short MP3 or WAV recording." });
  }
};
