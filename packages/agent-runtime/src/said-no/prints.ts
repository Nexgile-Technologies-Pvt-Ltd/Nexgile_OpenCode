/** What says whether two marks are the same without showing them: one print for each key of the settings, that of the current key first. */
import type { Sealer } from '../content-checks/seal.ts'
import type { Encrypted, MarkKind } from '../store/index.ts'
import { formsOf, type WrittenMark } from './marks.ts'

const aboutPrint = (areaId: string): string[] => ['said_no', areaId]
const aboutWritten = (areaId: string, number: number, mark: number): string[] => ['said_no', areaId, String(number), String(mark)]

/** Those to look for: of a mark that was written with an older key, only the print of that key is there. */
export const printsOf = (sealer: Pick<Sealer, 'digests'>, areaId: string, form: string): string[] => sealer.digests(form, aboutPrint(areaId))
/** Those to keep. */
export const keptPrints = (sealer: Pick<Sealer, 'digests'>, areaId: string, forms: readonly string[]): string[] => forms.map((form) => printsOf(sealer, areaId, form)[0]!)

export function sealMark(sealer: Pick<Sealer, 'seal'>, areaId: string, number: number, mark: number, written: string): Encrypted {
  const { bytes, keyId } = sealer.seal(written, aboutWritten(areaId, number, mark))
  return { ciphertext: bytes, keyId }
}
export const openMark = (sealer: Pick<Sealer, 'open'>, areaId: string, number: number, { mark, kind, ciphertext, keyId }: Encrypted & { mark: number; kind: MarkKind }): WrittenMark =>
  ({ kind, is: sealer.open({ bytes: ciphertext, keyId }, aboutWritten(areaId, number, mark)) })
/** With the first key of the settings, and the prints of that key. */
export function sealMarkAnew(sealer: Sealer, areaId: string, { number, mark, kind, ciphertext, keyId }: Encrypted & { number: number; mark: number; kind: MarkKind }): { written: Encrypted; prints: string[] } {
  const is = sealer.open({ bytes: ciphertext, keyId }, aboutWritten(areaId, number, mark))
  const forms = formsOf({ kind, is } satisfies WrittenMark)
  if (typeof forms === 'string') throw new TypeError(`The mark ${mark} of ${number} is none any more: ${forms}`)
  return { written: sealMark(sealer, areaId, number, mark, is), prints: keptPrints(sealer, areaId, forms) }
}
