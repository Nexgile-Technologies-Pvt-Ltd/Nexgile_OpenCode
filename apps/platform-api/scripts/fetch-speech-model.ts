/**
 * Brings the models that write recordings down (src/knowledge/recordings/model.ts) to a folder:
 * `bun run models:fetch-speech [folder]`, 733 MB. As packages/text-vectors/src/fetch-model.ts does it: a file that is there with the right
 * checksum is kept, and one with another checksum is refused. infra/Dockerfile.api runs it with `SPEECH=parakeet`. Without a
 * folder: `infra/.data/models/<name>`, where the service looks in development.
 */
import { resolve } from 'node:path'
import { devSpeechModelDir, SPEECH_MODEL } from '../src/knowledge/recordings/model.ts'
// by its path and not by its name: the image's stage that downloads the files has nothing installed
import { fetchModel } from '../../../packages/text-vectors/src/fetch-model.ts'

if (import.meta.main) {
  const dir = process.argv[2] ? resolve(process.argv[2]) : devSpeechModelDir()
  try {
    for (const model of SPEECH_MODEL.repositories) await fetchModel(dir, { model, say: (line) => process.stdout.write(`${line}\n`) })
    process.stdout.write(`${SPEECH_MODEL.name} is in ${dir}\n`)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  }
}
