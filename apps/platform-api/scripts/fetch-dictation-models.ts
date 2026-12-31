/**
 * Brings the models that turn speech into text in the browser to a folder, for an installation whose platform-api does not reach the internet:
 * `bun run apps/platform-api/scripts/fetch-dictation-models.ts <folder> [small|middle|large …]`, then `DICTATION_MODEL_DIR=<folder>`
 * (docs/cloud/dictation.md). A file that is there with the right checksum is kept.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fetchModel } from '../../../packages/text-vectors/src/fetch-model.ts'
import { DICTATION_MODELS, DICTATION_MODEL_FILES, isDictationModel } from '@nexgile/shared/dictation'

const [folder, ...asked] = process.argv.slice(2)
if (!folder || asked.some((model) => !isDictationModel(model))) {
  process.stderr.write(`Say a folder, and which of ${DICTATION_MODELS.join(', ')} (all without a name)\n`)
  process.exit(2)
}
const models = asked.length > 0 ? asked.filter(isDictationModel) : DICTATION_MODELS
try {
  for (const model of models) {
    const { repo, revision, shared, weights } = DICTATION_MODEL_FILES[model]
    const files = [...new Map([...shared, ...Object.values(weights).flatMap((way) => way.files)].map((file) => [file.path, file])).values()]
    const dir = join(folder, model)
    mkdirSync(join(dir, 'onnx'), { recursive: true })
    await fetchModel(dir, {
      model: { repository: repo, revision, files: files.map(({ path, bytes, sha256 }) => ({ from: path, as: path, bytes, sha256 })) },
      say: (line) => process.stdout.write(`${model}: ${line}\n`),
    })
  }
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
}
