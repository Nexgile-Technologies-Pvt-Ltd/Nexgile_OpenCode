/** What the settings of an area say about the files with which its runs begin (FIL-1), about the pictures among them (FIL-2), and about the look of those that it writes (FIL-4). docs/agents/files.md explains each field. */
import { readFileSync } from 'node:fs'
import { type FileRules, type FileSizes, MOST_OF_A_FILE, MOST_OF_A_START, scannerAddressProblem, scannerAt, USUAL_FILE_RULES, USUAL_FILE_SIZES } from '@nexgile/agent-runtime/files'
import { type Languages, PAGE_SERVICE_NAMES } from '@nexgile/agent-runtime/recognition'
import type { Look } from '@nexgile/agent-runtime/written-files'
import { wordsOf } from '@nexgile/agent-spec/files'
import { type LookKind, lookProblems } from '@nexgile/agent-spec/file-templates'
import { BUILT_IN_LANGUAGES, LANGUAGE_CODE, missingLanguages } from '@nexgile/text-recognition/languages'
import { missingPageFiles } from '@nexgile/text-recognition/pieces/here/models'
import { z } from 'zod'

const HOUR = 3_600_000
const MB = 1024 * 1024

/** `fileSizes` of an area: a person can change it on the page Files (docs/agents/files.md#how-large-files-can-be). */
export interface FileSizesInMb {
  file: number
  /** Null: nobody counts the files of one start together, which only an area can say whose files are as large as usual. */
  start: number | null
}
export const USUAL_SIZES_IN_MB: FileSizesInMb = { file: USUAL_FILE_SIZES.file / MB, start: null }
const MOST = { file: MOST_OF_A_FILE / MB, start: MOST_OF_A_START / MB }

export const fileSizesSchema = z
  .strictObject({
    file: z.int({ error: `is not a whole number of MB from 1 to ${MOST.file}` }).min(1).max(MOST.file).default(USUAL_SIZES_IN_MB.file),
    start: z.int({ error: `is not a whole number of MB from 1 to ${MOST.start}` }).min(1).max(MOST.start).nullish(),
  })
  .transform(({ file, start }): FileSizesInMb => ({ file, start: start ?? (file > USUAL_SIZES_IN_MB.file ? MOST.start : null) }))
  .refine(({ file, start }) => start === null || start >= file, { path: ['start'], message: 'is less than one file may have' })

/** The less of both: what the settings file says is the most that a page can set. */
export const lessOf = (a: FileSizesInMb, b: FileSizesInMb): FileSizesInMb => {
  const file = Math.min(a.file, b.file)
  const start = Math.min(a.start ?? Infinity, b.start ?? Infinity)
  return { file, start: start === Infinity ? null : Math.max(start, file) }
}
/** What the files of an area may have after a change and could not have before. */
export const largerSizes = (from: FileSizesInMb, to: FileSizesInMb): Array<{ path: string[]; message: string }> => [
  ...(to.file > from.file ? [{ path: ['file'], message: `is more than ${from.file}` }] : []),
  ...((to.start ?? Infinity) > (from.start ?? Infinity) ? [{ path: ['start'], message: `is more than ${from.start}` }] : []),
]

export interface FilesSettings {
  /** The connections below whose address an event can name a file. Of all other addresses, none is fetched. */
  from: string[]
  /** So long a file stays that no run has begun with. */
  keepUnusedHours: number
  /** So many GB the files of the area may take together. Null: nobody counts. */
  spaceGb: number | null
  /** The program of the company that looks for viruses. Null: nobody does. */
  viruses: { kind: 'clamd' | 'icap'; address: string; /** What people read as its name. */ name?: string; whileAway: FileRules['whenAway'] } | null
  /** For how many minutes a link holds with which a system fetches one file by itself. Null: no package can give one. */
  linkMinutes: number | null
  /** The files of the company whose letter head and whose slides have the documents that are written without a template, as words. */
  look: Look
  pictures: {
    /** In what the text of scans and photos is written. */
    languages: Languages
    /**
     * What a model that can see gets of them. `checked`: only what a program has read, and nothing that the area keeps from its models. `all`: also
     * what nobody can read.
     */
    toModels: (typeof TO_MODELS)[number]
    /** Where the small models lie that find everything on a page (BLD-4), such as `/app/models/page-reader-1`. Null: there are none on this machine. */
    readerFolder: string | null
    /** The services of other companies that may read the pages (`pageServices`). Null: each that an administrator connects. Empty: none, so no page leaves the network that way. */
    services: string[] | null
  }
}
/** A system that has not fetched its file after an hour does not come any more. */
const MOST_LINK_MINUTES = 60
const TO_MODELS = ['off', 'checked', 'all'] as const

export const USUAL_FILES: FilesSettings = { from: [], keepUnusedHours: USUAL_FILE_RULES.keepUnusedMs / HOUR, spaceGb: null, viruses: null, linkMinutes: null, look: {}, pictures: { languages: { codes: BUILT_IN_LANGUAGES, folder: null }, toModels: 'off', readerFolder: null, services: null } }

const address = (kind: 'clamd' | 'icap') =>
  z.string().superRefine((value, ctx) => {
    const message = scannerAddressProblem(kind, value)
    if (message) ctx.addIssue({ code: 'custom', message })
  }).optional()

const MOST_OF_A_LOOK = 10 * 1024 * 1024
/** A file of this machine that is read when the program starts. */
const lookFile = (kind: LookKind, at: (path: string) => string) =>
  z.string().trim().min(1).max(1000).transform((path, ctx): string => {
    const refuse = (message: string) => (ctx.addIssue({ code: 'custom', message }), z.NEVER)
    let bytes: Uint8Array
    try {
      bytes = readFileSync(at(path))
    } catch (err) {
      return refuse(`cannot be read: ${JSON.stringify(at(path))} (${(err as NodeJS.ErrnoException).code ?? 'unknown error'})`)
    }
    if (bytes.length > MOST_OF_A_LOOK) return refuse(`has ${Math.ceil(bytes.length / 1024 / 1024)} MB, and at most ${MOST_OF_A_LOOK / 1024 / 1024} MB can be used: make its pictures smaller`)
    const [problem] = lookProblems(kind, bytes)
    return problem === undefined ? wordsOf(bytes) : refuse(`cannot be used: ${problem}`)
  }).optional()

/** `at`: a place that the settings name, as a path on this machine. */
export const filesSchema = (at: (path: string) => string) => z
  .strictObject({
    from: z.array(z.string()).max(100).refine((names) => new Set(names).size === names.length, 'has the same name twice').nullish().transform((v) => v ?? []),
    keepUnusedHours: z.int().min(1).max(24 * 30).default(USUAL_FILES.keepUnusedHours),
    spaceGb: z.number().min(0.001).max(1_000_000).nullish().transform((v) => v ?? null),
    viruses: z
      .strictObject({ clamd: address('clamd'), icap: address('icap'), name: z.string().trim().min(1).max(100).optional(), whileAway: z.enum(['wait', 'refuse'], { error: 'is "wait" or "refuse"' }).default('wait') })
      .refine(({ clamd, icap }) => (clamd === undefined) !== (icap === undefined), 'needs "clamd" or "icap", and not both')
      .nullish()
      .transform((v): FilesSettings['viruses'] => (v ? { ...(v.clamd === undefined ? { kind: 'icap', address: v.icap! } : { kind: 'clamd', address: v.clamd }), ...(v.name !== undefined && { name: v.name }), whileAway: v.whileAway } : null)),
    links: z.strictObject({ minutes: z.int().min(1).max(MOST_LINK_MINUTES) }).nullish(),
    look: z.strictObject({ word: lookFile('docx', at), powerPoint: lookFile('pptx', at) }).nullish().transform((v): Look => ({ ...(v?.word !== undefined && { docx: v.word }), ...(v?.powerPoint !== undefined && { pptx: v.powerPoint }) })),
    pictures: z
      .strictObject({
        languages: z.array(z.string().regex(LANGUAGE_CODE, 'is not the code of a language, such as "eng", "deu" or "fra"')).max(10).refine((codes) => codes.length > 0, 'needs at least one language').refine((codes) => new Set(codes).size === codes.length, 'has the same language twice').default([...BUILT_IN_LANGUAGES]),
        languageFolder: z.string().trim().min(1).max(1000).transform(at).nullish().transform((v) => v ?? null),
        toModels: z.enum(TO_MODELS, { error: 'is "off", "checked" or "all"' }).default('off'),
        readerFolder: z.string().trim().min(1).max(1000).transform(at).refine((folder) => missingPageFiles(folder).length === 0, 'has not all the small models that read a page. The image has them in /app/models/page-reader-1, and docs/agents/files.md says how to fetch them').nullish().transform((v) => v ?? null),
        services: z.array(z.enum(PAGE_SERVICE_NAMES, { error: `is one of ${PAGE_SERVICE_NAMES.join(', ')}` })).nullish().transform((v) => v ?? null),
      })
      .superRefine(({ languages, languageFolder }, ctx) => {
        for (const code of missingLanguages(languages, languageFolder)) ctx.addIssue({ code: 'custom', path: ['languages', languages.indexOf(code)], message: languageFolder === null ? `comes not with the program: name the folder in which "${code}.traineddata" lies as "languageFolder"` : `has no file "${code}.traineddata" in ${JSON.stringify(languageFolder)}` })
      })
      .nullish()
      .transform((v): FilesSettings['pictures'] => (v ? { languages: { codes: v.languages, folder: v.languageFolder }, toModels: v.toModels, readerFolder: v.readerFolder, services: v.services } : USUAL_FILES.pictures)),
  })
  .nullish()
  .transform((v): FilesSettings => {
    if (!v) return USUAL_FILES
    const { links, ...rest } = v
    return { ...rest, linkMinutes: links?.minutes ?? null }
  })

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

export const sizesInBytes = ({ file, start }: FileSizesInMb): FileSizes => ({ file: file * MB, start: start === null ? null : start * MB })

export const rulesOf = ({ keepUnusedHours, viruses }: FilesSettings): Omit<FileRules, 'sizes'> => ({
  keepUnusedMs: keepUnusedHours * HOUR,
  scanner: viruses && scannerAt(viruses.kind, viruses.address, viruses.name),
  whenAway: viruses?.whileAway ?? USUAL_FILE_RULES.whenAway,
})
