/** What the settings of an area say about the files with which its runs begin (FIL-1). docs/agents/files.md explains each field. */
import { type FileRules, scannerAddressProblem, scannerAt, USUAL_FILE_RULES } from '@nexgile/agent-runtime/files'
import { z } from 'zod'

const HOUR = 3_600_000

export interface FilesSettings {
  /** So long a file stays that no run has begun with. */
  keepUnusedHours: number
  /** The program of the company that looks for viruses. Null: nobody does. */
  viruses: { kind: 'clamd' | 'icap'; address: string; /** What people read as its name. */ name?: string; whileAway: FileRules['whenAway'] } | null
}

export const USUAL_FILES: FilesSettings = { keepUnusedHours: USUAL_FILE_RULES.keepUnusedMs / HOUR, viruses: null }

const address = (kind: 'clamd' | 'icap') =>
  z.string().superRefine((value, ctx) => {
    const message = scannerAddressProblem(kind, value)
    if (message) ctx.addIssue({ code: 'custom', message })
  }).optional()

export const filesSchema = z
  .strictObject({
    keepUnusedHours: z.int().min(1).max(24 * 30).default(USUAL_FILES.keepUnusedHours),
    viruses: z
      .strictObject({ clamd: address('clamd'), icap: address('icap'), name: z.string().trim().min(1).max(100).optional(), whileAway: z.enum(['wait', 'refuse'], { error: 'is "wait" or "refuse"' }).default('wait') })
      .refine(({ clamd, icap }) => (clamd === undefined) !== (icap === undefined), 'needs "clamd" or "icap", and not both')
      .nullish()
      .transform((v): FilesSettings['viruses'] => (v ? { ...(v.clamd === undefined ? { kind: 'icap', address: v.icap! } : { kind: 'clamd', address: v.clamd }), ...(v.name !== undefined && { name: v.name }), whileAway: v.whileAway } : null)),
  })
  .nullish()
  .transform((v): FilesSettings => v ?? USUAL_FILES)

export const rulesOf = ({ keepUnusedHours, viruses }: FilesSettings): FileRules => ({
  keepUnusedMs: keepUnusedHours * HOUR,
  scanner: viruses && scannerAt(viruses.kind, viruses.address, viruses.name),
  whenAway: viruses?.whileAway ?? USUAL_FILE_RULES.whenAway,
})
