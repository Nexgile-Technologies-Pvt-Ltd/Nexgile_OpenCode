/// <reference lib="webworker" />
/**
 * Whisper on this computer: speech to text with no connection at all.
 *
 * Runs `onnx-community/whisper-base` (multilingual) through transformers.js in this worker, so
 * the window stays responsive while it works. The model is downloaded from huggingface.co the
 * first time (about 80 MB) and kept in the browser cache; the audio never leaves the machine.
 * ONNX Runtime's WebAssembly comes from the app's own files (the window's script policy refuses
 * the CDN copy transformers.js would fetch).
 *
 * In: `{ id, audio: Float32Array (16 kHz mono), language? }`.
 * Out: `{ id, type: 'progress', loaded, total }` while the model downloads, then
 * `{ id, type: 'result', text }` or `{ id, type: 'error', stage, message }`.
 */

import { env, pipeline } from '@huggingface/transformers'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortFactoryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'

export const WHISPER_MODEL = 'onnx-community/whisper-base'

env.allowLocalModels = false
env.allowRemoteModels = true
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } } | undefined
if (onnx?.wasm) {
  onnx.wasm.wasmPaths = {
    wasm: new URL(ortWasmUrl, self.location.href).href,
    mjs: new URL(ortFactoryUrl, self.location.href).href,
  }
}

type Transcriber = (audio: Float32Array, options: Record<string, unknown>) => Promise<{ text: string } | Array<{ text: string }>>

let loading: Promise<Transcriber> | null = null
let report: ((loaded: number, total: number) => void) | null = null

async function hasWebGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
    return !!(gpu && await gpu.requestAdapter())
  } catch {
    return false
  }
}

function load(): Promise<Transcriber> {
  loading ??= (async () => {
    const webgpu = await hasWebGpu()
    const asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
      device: webgpu ? 'webgpu' : 'wasm',
      // The quantized model on the CPU; full-precision encoder on a GPU, where q8 is slow
      dtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback: (info: { status: string; loaded?: number; total?: number }) => {
        if (info.status === 'progress_total' && typeof info.loaded === 'number' && typeof info.total === 'number') {
          report?.(info.loaded, info.total)
        }
      },
    })
    return asr as unknown as Transcriber
  })()
  // A failed load (offline, say) is tried again next time
  loading.catch(() => { loading = null })
  return loading
}

self.onmessage = async (event: MessageEvent<{ id: number; audio: Float32Array; language?: string }>) => {
  const { id, audio, language } = event.data
  let stage: 'load' | 'transcribe' = 'load'
  try {
    report = (loaded, total) => self.postMessage({ id, type: 'progress', loaded, total })
    const transcribe = await load()
    report = null
    stage = 'transcribe'
    const output = await transcribe(audio, {
      task: 'transcribe',
      ...(language && language !== 'auto' ? { language } : {}),
      // Whisper hears 30 s at a time: longer dictations go in overlapping windows
      chunk_length_s: 30,
      stride_length_s: 5,
    })
    const text = (Array.isArray(output) ? output.map(part => part.text).join(' ') : output.text).trim()
    self.postMessage({ id, type: 'result', text })
  } catch (error) {
    report = null
    self.postMessage({ id, type: 'error', stage, message: error instanceof Error ? error.message : String(error) })
  }
}
