import { synthesizeDemoMelodyPcm, transcribeAudioPcm } from "./transcribe";
import { MODEL_SAMPLE_RATE, type AnalysisInput, type AnalysisMessage } from "./songAnalysis";

/**
 * Analysis worker: both uploaded recordings and the built-in sample song go through the on-device
 * AI model first. The built-in DSP transcriber is only a fallback for browsers where the model
 * assets or the WebAssembly backend are unavailable.
 */
self.onmessage = async ({ data }: MessageEvent<AnalysisInput>) => {
  const send = (message: AnalysisMessage) => self.postMessage(message);
  const fallback = data.kind === "file" ? "basic" : "sample";
  const pcm = data.kind === "file" ? data.pcm : synthesizeDemoMelodyPcm(MODEL_SAMPLE_RATE).pcm;
  const sampleRate = data.kind === "file" ? data.sampleRate : MODEL_SAMPLE_RATE;
  try {
    const { transcribeWithModel, loadTranscriptionModel } = await import("./modelTranscription");
    const model = await loadTranscriptionModel();
    try {
      const result = transcribeWithModel(pcm, data.title, model, (value) => {
        send({ progress: Math.round(value * 100) });
      });
      send({ result, method: "ai" });
      return;
    } finally {
      model.dispose();
    }
  } catch {
    // Keep analysis usable when model assets or the browser backend are unavailable.
  }
  try {
    const result = transcribeAudioPcm(pcm, sampleRate, { title: data.title, maxSeconds: pcm.length / sampleRate });
    send({ result, method: fallback });
  } catch {
    send({ error: "Analysis stopped. Try again with a short MP3 or WAV recording." });
  }
};
