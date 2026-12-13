import { synthesizeDemoMelodyPcm, transcribeAudioPcm } from "./transcribe";
import type { AnalysisInput, AnalysisMessage } from "./songAnalysis";

self.onmessage = async ({ data }: MessageEvent<AnalysisInput>) => {
  const send = (message: AnalysisMessage) => self.postMessage(message);
  if (data.kind === "file") {
    try {
      const { transcribeWithModel, loadTranscriptionModel } = await import("./modelTranscription");
      const model = await loadTranscriptionModel();
      try {
        const result = transcribeWithModel(data.pcm, data.title, model, (value) => {
          send({ progress: Math.round(value * 100) });
        });
        send({ result, method: "ai" });
      } finally {
        model.dispose();
      }
      return;
    } catch {
      // Keep uploads usable when model assets or the browser backend are unavailable.
    }
  }
  try {
    const pcm = data.kind === "file" ? data.pcm : synthesizeDemoMelodyPcm(data.sampleRate).pcm;
    const result = transcribeAudioPcm(pcm, data.sampleRate, { title: data.title });
    send({ result, method: data.kind === "file" ? "basic" : "sample" });
  } catch {
    send({ error: "Analysis stopped. Try again with a short MP3 or WAV recording." });
  }
};
