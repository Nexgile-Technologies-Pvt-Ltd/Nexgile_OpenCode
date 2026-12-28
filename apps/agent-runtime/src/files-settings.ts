/** What the settings of an area say about the files with which its runs begin (FIL-1), and about the pictures among them (FIL-2). docs/agents/files.md explains each field. */
import { type FileRules, scannerAddressProblem, scannerAt, USUAL_FILE_RULES } from '@nexgile/agent-runtime/files'
import type { Languages } from '@nexgile/agent-runtime/recognition'
import { BUILT_IN_LANGUAGES, LANGUAGE_CODE, missingLanguages } from '@nexgile/text-recognition/languages'
import { z } from 'zod'

const HOUR = 3_600_000

export interface FilesSettings {
  /** The connections below whose address an event can name a file. Of all other addresses, none is fetched. */
  from: string[]
  /** So long a file stays that no run has begun with. */
  keepUnusedHours: number
  /** The program of the company that looks for viruses. Null: nobody does. */
  viruses: { kind: 'clamd' | 'icap'; address: string; /** What people read as its name. */ name?: string; whileAway: FileRules['whenAway'] } | null
  pictures: {
    /** In what the text of scans and photos is written. */
    languages: Languages
    /**
     * What a model that can see gets of them. `checked`: only what a program has read, and nothing that the area keeps from its models. `all`: also
     * what nobody can read.
     */
    toModels: (typeof TO_MODELS)[number]
  }
}
const TO_MODELS = ['off', 'checked', 'all'] as const

export const USUAL_FILES: FilesSettings = { from: [], keepUnusedHours: USUAL_FILE_RULES.keepUnusedMs / HOUR, viruses: null, pictures: { languages: { codes: BUILT_IN_LANGUAGES, folder: null }, toModels: 'off' } }

const address = (kind: 'clamd' | 'icap') =>
  z.string().superRefine((value, ctx) => {
    const message = scannerAddressProblem(kind, value)
    if (message) ctx.addIssue({ code: 'custom', message })
  }).optional()

/** `at`: a place that the settings name, as a path on this machine. */
export const filesSchema = (at: (path: string) => string) => z
  .strictObject({
    from: z.array(z.string()).max(100).refine((names) => new Set(names).size === names.length, 'has the same name twice').nullish().transform((v) => v ?? []),
    keepUnusedHours: z.int().min(1).max(24 * 30).default(USUAL_FILES.keepUnusedHours),
    viruses: z
      .strictObject({ clamd: address('clamd'), icap: address('icap'), name: z.string().trim().min(1).max(100).optional(), whileAway: z.enum(['wait', 'refuse'], { error: 'is "wait" or "refuse"' }).default('wait') })
      .refine(({ clamd, icap }) => (clamd === undefined) !== (icap === undefined), 'needs "clamd" or "icap", and not both')
      .nullish()
      .transform((v): FilesSettings['viruses'] => (v ? { ...(v.clamd === undefined ? { kind: 'icap', address: v.icap! } : { kind: 'clamd', address: v.clamd }), ...(v.name !== undefined && { name: v.name }), whileAway: v.whileAway } : null)),
    pictures: z
      .strictObject({
        languages: z.array(z.string().regex(LANGUAGE_CODE, 'is not the code of a language, such as "eng", "deu" or "fra"')).max(10).refine((codes) => codes.length > 0, 'needs at least one language').refine((codes) => new Set(codes).size === codes.length, 'has the same language twice').default([...BUILT_IN_LANGUAGES]),
        languageFolder: z.string().trim().min(1).max(1000).transform(at).nullish().transform((v) => v ?? null),
        toModels: z.enum(TO_MODELS, { error: 'is "off", "checked" or "all"' }).default('off'),
      })
      .superRefine(({ languages, languageFolder }, ctx) => {
        for (const code of missingLanguages(languages, languageFolder)) ctx.addIssue({ code: 'custom', path: ['languages', languages.indexOf(code)], message: languageFolder === null ? `comes not with the program: name the folder in which "${code}.traineddata" lies as "languageFolder"` : `has no file "${code}.traineddata" in ${JSON.stringify(languageFolder)}` })
      })
      .nullish()
      .transform((v): FilesSettings['pictures'] => (v ? { languages: { codes: v.languages, folder: v.languageFolder }, toModels: v.toModels } : USUAL_FILES.pictures)),
  })
  .nullish()
  .transform((v): FilesSettings => v ?? USUAL_FILES)

/** What stands against fetching files with these connections of the area, by its place in `from`. */
export function fromProblems(from: unknown, connections: unknown): Array<[index: string, message: string]> {
  if (!Array.isArray(from)) return []
  const all = typeof connections === 'object' && connections !== null ? (connections as Record<string, { kind?: unknown; settings?: { sign_in?: unknown } } | null>) : {}
  return from.flatMap((name: unknown, index): Array<[string, string]> => {
    if (typeof name !== 'string') return []
    const connection = Object.hasOwn(all, name) ? all[name] : null
    if (!connection) return [[String(index), 'is no connection of this area']]
    if (connection.kind !== 'http') return [[String(index), 'is no connection of the kind "http"']]
    const signIn = connection.settings?.sign_in
    if (typeof signIn === 'object' && signIn !== null && 'person' in signIn) return [[String(index), 'is a connection for which each person signs in, and nobody stands behind an event']]
    return []
  })
}

export const rulesOf = ({ keepUnusedHours, viruses }: FilesSettings): FileRules => ({
  keepUnusedMs: keepUnusedHours * HOUR,
  scanner: viruses && scannerAt(viruses.kind, viruses.address, viruses.name),
  whenAway: viruses?.whileAway ?? USUAL_FILE_RULES.whenAway,
})
