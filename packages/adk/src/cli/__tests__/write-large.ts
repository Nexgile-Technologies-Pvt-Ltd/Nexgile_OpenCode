/** Writes a large file over another one, for a test that stops it in the middle: `<path>`. It prints a line right before. */
import { writeWhole } from '../whole-file.ts'

const bytes = new Uint8Array(40 * 1024 * 1024).fill(110)
process.stdout.write('begins\n')
try {
  await writeWhole([{ path: process.argv[2]!, bytes }], 'replace', (path) => path)
} catch (err) {
  process.exitCode = (err as { exit?: number }).exit ?? 99
}
