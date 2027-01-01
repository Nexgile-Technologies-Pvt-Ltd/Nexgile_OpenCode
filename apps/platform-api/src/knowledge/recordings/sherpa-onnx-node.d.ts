/** `sherpa-onnx-node` has no types of its own: what `engine.ts` uses of it, and `bench/recordings/speak.ts`. The package is CommonJS. */
declare module 'sherpa-onnx-node' {
  interface Waveform {
    samples: Float32Array
    sampleRate: number
  }
  interface Stream {
    acceptWaveform(sound: Waveform): void
    /** Only of a stream of the voices. */
    inputFinished(): void
  }
  export class OfflineSpeakerDiarization {
    constructor(config: {
      segmentation: { pyannote: { model: string }; numThreads: number }
      embedding: { model: string; numThreads: number }
      /** `numClusters: -1`: as many as `threshold` keeps apart. */
      clustering: { numClusters: number; threshold: number }
      minDurationOn: number
      minDurationOff: number
    })
    process(samples: Float32Array): Array<{ start: number; end: number; speaker: number }>
  }
  export class SpeakerEmbeddingExtractor {
    constructor(config: { model: string; numThreads: number })
    createStream(): Stream
    isReady(stream: Stream): boolean
    /** `external: false` copies the vector out of the library's own memory. */
    compute(stream: Stream, external: boolean): Float32Array
  }
  export class OfflineRecognizer {
    constructor(config: {
      featConfig: { sampleRate: number; featureDim: number }
      modelConfig: { transducer: { encoder: string; decoder: string; joiner: string }; tokens: string; modelType: string; numThreads: number; provider: string; debug: number }
    })
    createStream(): Stream
    decode(stream: Stream): void
    getResult(stream: Stream): { text: string }
  }
  /** Speaks. The product never does: the recordings on which the others are measured are made with it. */
  export class OfflineTts {
    constructor(config: { model: { vits: { model: string; lexicon: string; tokens: string }; numThreads: number; provider: string }; maxNumSentences: number })
    readonly sampleRate: number
    generate(request: { text: string; sid: number; speed: number; enableExternalBuffer: boolean }): Waveform
  }
}
