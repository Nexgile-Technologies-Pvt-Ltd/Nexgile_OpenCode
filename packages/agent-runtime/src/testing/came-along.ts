/** For a test that looks at a file of an answer, which a connector hands over as a whole when nobody takes it part by part. */
import type { CameAlong } from '../contracts/index.ts'

export function bytesOfCame(file: CameAlong): Uint8Array {
  if ('taken' in file) throw new TypeError(`The file "${file.name}" was taken part by part.`)
  return file.bytes
}
