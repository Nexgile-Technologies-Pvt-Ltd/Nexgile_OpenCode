/// <reference lib="webworker" />
/** The worker of a speech model (EVR-3). In and out: `SpeechCall` and `SpeechReply` of `./browser-speech`. */
import { env } from '@huggingface/transformers'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortFactoryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import type { SpeechCall, SpeechReply } from './browser-speech'
import { SpeechModel } from './speech-model'

const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } } | undefined
// The app's own copy: the page's policy refuses the one that the package would fetch
if (onnx?.wasm) onnx.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href, mjs: new URL(ortFactoryUrl, self.location.href).href }

const model = new SpeechModel()
const say = (reply: SpeechReply) => self.postMessage(reply)
// Only an isolated page has shared memory, and the desktop app's window. Two threads of one core help little, but a computer with four or less can spare all but one
const cores = navigator.hardwareConcurrency || 1
const threads = typeof SharedArrayBuffer === 'function' ? Math.max(1, Math.min(8, cores <= 4 ? cores - 1 : Math.floor(cores / 2))) : 1

self.onmessage = async ({ data }: MessageEvent<SpeechCall>) => {
  try {
    if (data.type === 'load') {
      let shown = -1
      await model.load({ ...data.request, threads }, (loaded, total) => {
        const percent = Math.floor((loaded / total) * 100)
        if (percent !== shown) say({ id: data.id, type: 'progress', loaded, total })
        shown = percent
      })
      say({ id: data.id, type: 'done' })
    } else if (data.type === 'hear') {
      say({ id: data.id, type: 'heard', ...(await model.hear(data.request)) })
    }
  } catch (error) {
    say({ id: data.id, type: 'failed', message: error instanceof Error ? error.message : String(error) })
  }
}
