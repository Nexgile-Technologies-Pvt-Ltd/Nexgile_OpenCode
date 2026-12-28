/** The process that works on uploaded tables (`work.ts`): one task after the other. Its environment is empty, and it says of an error the name only. */
import { doWork, type UploadWork } from './work.ts'

process.on('message', ({ id, ...work }: UploadWork & { id: number }) => {
  try {
    process.send!({ id, ok: true, result: doWork(work) })
  } catch (error) {
    process.send!({ id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
})
// the service is gone
process.on('disconnect', () => process.exit())
