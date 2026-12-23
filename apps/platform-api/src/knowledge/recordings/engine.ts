/**
 * The speech models behind three questions (DRD-14): who speaks when, whose voice it is, and what is said. They run in
 * `sherpa-onnx-node`, on the processor, and answer on the thread that asks: `worker.ts` is the only one that loads them.
 */
import { join } from 'node:path'
import { SAMPLE_RATE } from './audio.ts'

/** Somebody speaks from second `start` to second `end`; `speaker` is a number that means nothing outside this answer. */
export interface Turn {
  start: number
  end: number
  speaker: number
}

export interface SpeechEngine {
  turns(samples: Float32Array): Turn[]
  /** The voice in these pieces of sound as a vector, or null when they are too short to tell. */
  voice(pieces: readonly Float32Array[]): Float32Array | null
  words(samples: Float32Array): string
}

/**
 * The diarization's own grouping keeps apart what is not clearly one voice; `voices.ts` joins what belongs together. Its
 * grouping alone made 24 and 40 speakers of four people in two real meetings (docs/adr/0029-recorded-meetings.md).
 */
const CLUSTER_DISTANCE = 0.5

export async function loadSpeechEngine(dir: string, threads: number): Promise<SpeechEngine> {
  // Only here: the package's native library is not in an image that was built without speech
  const sherpa = await import('sherpa-onnx-node')
  const diarization = new sherpa.OfflineSpeakerDiarization({
    segmentation: { pyannote: { model: join(dir, 'segmentation.onnx') }, numThreads: threads },
    embedding: { model: join(dir, 'voice-quick.onnx'), numThreads: threads },
    clustering: { numClusters: -1, threshold: CLUSTER_DISTANCE },
    minDurationOn: 0.2,
    minDurationOff: 0.5,
  })
  const voices = new sherpa.SpeakerEmbeddingExtractor({ model: join(dir, 'voice.onnx'), numThreads: threads })
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: join(dir, 'encoder.onnx'), decoder: join(dir, 'decoder.onnx'), joiner: join(dir, 'joiner.onnx') },
      tokens: join(dir, 'tokens.txt'),
      modelType: 'nemo_transducer',
      numThreads: threads,
      provider: 'cpu',
      debug: 0,
    },
  })
  return {
    turns: (samples) => diarization.process(samples),
    voice(pieces) {
      const stream = voices.createStream()
      for (const samples of pieces) stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE })
      stream.inputFinished()
      if (!voices.isReady(stream)) return null
      return voices.compute(stream, false)
    },
    words(samples) {
      const stream = recognizer.createStream()
      stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE })
      recognizer.decode(stream)
      return recognizer.getResult(stream).text.trim()
    },
  }
}
