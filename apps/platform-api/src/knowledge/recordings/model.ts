/**
 * The three models that write down a recording (DRD-14, docs/adr/0029-recorded-meetings.md): who speaks when, whose
 * voice it is, and the words. As files by revision and checksum, like the model of search by meaning (`packages/text-vectors/src/model.ts`):
 * they are in the image of the extract service that is built with `SPEECH=parakeet` (infra/Dockerfile.api), and
 * `bun run models:fetch-speech` brings them to a developer's machine.
 *
 * No import beyond Node's own and a type of that file: the image's stage that downloads the files has nothing installed.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ModelFiles } from '@nexgile/text-vectors/model'

export interface SpeechModel {
  name: string
  repositories: readonly (ModelFiles & { licence: string })[]
}

export const SPEECH_MODEL: SpeechModel = {
  name: 'parakeet-tdt-0.6b-v3',
  repositories: [
    {
      // NVIDIA's parakeet-tdt-0.6b-v3 as 8-bit ONNX files: 25 European languages, with punctuation
      repository: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
      revision: '47ae16ffe8296c615b38407145d645adf5f9e8c0',
      licence: 'CC-BY-4.0',
      files: [
        { from: 'encoder.int8.onnx', as: 'encoder.onnx', sha256: '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8', bytes: 653_312_901 },
        { from: 'decoder.int8.onnx', as: 'decoder.onnx', sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5', bytes: 11_845_274 },
        { from: 'joiner.int8.onnx', as: 'joiner.onnx', sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98', bytes: 6_355_277 },
        { from: 'tokens.txt', as: 'tokens.txt', sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d', bytes: 93_939 },
      ],
    },
    {
      // pyannote's segmentation-3.0: where somebody speaks, and where the speaker changes
      repository: 'csukuangfj/sherpa-onnx-pyannote-segmentation-3-0',
      revision: '9403a6902bb58e3d5ae8c7e77c3422de279db2e0',
      licence: 'MIT',
      files: [{ from: 'model.onnx', as: 'segmentation.onnx', sha256: '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079', bytes: 5_992_913 }],
    },
    {
      // WeSpeaker's models of a voice, trained on VoxCeleb: CAM++ is quick, for the turns of ten seconds; ResNet34 tells
      // people apart better, for the whole recording
      repository: 'csukuangfj/speaker-embedding-models',
      revision: '7829dca2f727a909e19d85983779c16db91a8f98',
      licence: 'CC-BY-4.0',
      files: [
        { from: 'wespeaker_en_voxceleb_CAM++_LM.onnx', as: 'voice-quick.onnx', sha256: '0be5daa2973ccf935ff75016ac908e78a2b8bba6b0d92a4d51474a6f4e767704', bytes: 29_281_678 },
        { from: 'wespeaker_en_voxceleb_resnet34_LM.onnx', as: 'voice.onnx', sha256: 'ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b', bytes: 26_530_589 },
      ],
    },
  ],
}

/** Where `bun run models:fetch-speech` puts the models on a developer's machine, and where the service looks in development. */
export const devSpeechModelDir = (model: SpeechModel = SPEECH_MODEL): string => resolve(import.meta.dir, '../../../../../infra/.data/models', model.name)

/** Whether `dir` holds every file of the models. */
export function hasSpeechModel(dir: string, model: SpeechModel = SPEECH_MODEL): boolean {
  return model.repositories.every((repository) => repository.files.every((file) => existsSync(join(dir, file.as))))
}
