/** Why a file of the Explorer's list was not added, in the words of the space that the workspace is in (SHW-8). */
import { i18n } from '@nexgile/shared/i18n'
import type { FileUploadProblem } from '@/host'
import { binarySize } from '@/lib/binary-size'
import { spaceWording } from '../../shell/space-wording'
import { LargeFileError } from './large-file-error'
import { uploadFailureText } from './transfer-notices'

/** The same for a file of the Explorer's list (`upload-line.ts`), which knows a little more. */
export function uploadProblemText(problem: FileUploadProblem, { name, size }: { name: string; size: number }, space?: { personal?: boolean } | null): string {
  if (problem.reason === 'too_large' && problem.isOrgLimit) return i18n.t('web.files.upload.tooLargeForOrg', { name, limit: binarySize(problem.limitBytes ?? 0), ...spaceWording(space) })
  if (problem.reason === 'out_of_space' && problem.freeBytes !== undefined) return i18n.t('web.files.upload.noRoom', { name, size: binarySize(size), free: binarySize(problem.freeBytes) })
  if (problem.reason === 'file_gone') return i18n.t('web.files.upload.fileGone', { name })
  if (problem.reason === 'other_file') return i18n.t('web.files.upload.otherFile', { name })
  return uploadFailureText(new LargeFileError(problem.reason as LargeFileError['reason'], '', { ...(problem.limitBytes !== undefined && { limit: problem.limitBytes }) }), name)
}
