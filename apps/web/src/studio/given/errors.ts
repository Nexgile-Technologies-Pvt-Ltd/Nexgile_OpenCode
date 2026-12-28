/** Why Studio did not take a file for a try, or could not read its text. */
import type { TFunction } from 'i18next'
import { STUDIO_TRY_FILE_LIMITS } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

const L = STUDIO_TRY_FILE_LIMITS

export function tryFileProblem(error: unknown): StudioProblem {
  const limit = codeOf(error) === 'limit_reached' ? detailString(error, 'limit') : null
  if (limit === 'studio_try_files') return { key: 'studio.files.wrong.mostFiles', values: { count: L.files } }
  if (limit === 'studio_try_file_bytes') return { key: 'studio.files.wrong.mostBytes', values: { max: formatBytes(L.bytes) } }
  if (limit === 'studio_try_file_chars') return { key: 'studio.files.wrong.chars', values: { max: formatNumber(L.textChars) } }
  switch (codeOf(error)) {
    case 'payload_too_large': return { key: 'studio.files.wrong.largest', values: { max: formatBytes(L.fileBytes) } }
    case 'validation_failed': return { key: 'studio.files.wrong.empty' }
    case 'document_unreadable': return { key: reasonOf(error) === 'needs_password' ? 'studio.files.wrong.password' : 'studio.files.wrong.unreadable' }
    case 'not_found': return { key: 'studio.files.wrong.goneHere' }
    default: return studioProblem(error)
  }
}
export function tryFileWords(t: TFunction, error: unknown): string {
  const { key, values } = tryFileProblem(error)
  return t(key, values)
}
