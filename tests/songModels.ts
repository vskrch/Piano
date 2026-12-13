import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { io, loadGraphModel, setBackend } from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import { MODEL_PATH, PITCH_PATH, SEPARATOR_PATH, type SongModels } from "../src/learn/modelTranscription";
import { createPitchModel } from "../src/learn/vocalPitch";
import { createSeparator } from "../src/learn/separate";
import { decodeWeights, type Weights } from "../src/learn/weights";

/** The shipped Song Lab models, read from public/ on the WebAssembly backend the browser uses. */
export async function useWasm(): Promise<void> {
  setWasmPaths(resolve("node_modules/@tensorflow/tfjs-backend-wasm/dist") + "/");
  setThreadsCount(1);
  if (!await setBackend("wasm")) throw new Error("wasm backend unavailable");
}

export function readWeights(folder: string): Promise<Weights> {
  const dir = `public${folder}`;
  const bytes = readFileSync(`${dir}/weights.bin`);
  return decodeWeights(JSON.parse(readFileSync(`${dir}/model.json`, "utf8")), bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

export async function loadModels(vocal = true): Promise<SongModels> {
  await useWasm();
  const path = `public${MODEL_PATH}`;
  const data = JSON.parse(readFileSync(path, "utf8"));
  const notes = await loadGraphModel(io.fromMemory({
    modelTopology: data.modelTopology,
    weightSpecs: data.weightsManifest[0].weights,
    weightData: new Uint8Array(readFileSync(resolve(path, "../group1-shard1of1.bin"))).buffer,
  }));
  if (!vocal) return { notes, separator: null, pitch: null, vocalError: null };
  return { notes, separator: createSeparator(await readWeights(SEPARATOR_PATH)), pitch: createPitchModel(await readWeights(PITCH_PATH)), vocalError: null };
}
