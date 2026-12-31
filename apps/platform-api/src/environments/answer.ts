/**
 * What the machine of a build says (packages/protocol `environment-build.ts`), before any of it is stored. The machine runs
 * the code of the organisation, and that code may have taken it over: so every field is checked, cut to what the tables and
 * the page take, and freed of the characters that PostgreSQL does not store. A field that is not as it should be is left out;
 * an answer without its frame is no answer.
 */
import { ENVIRONMENT_BUILD_PHASES } from '@nexgile/platform-client'
import { ENVIRONMENT_BUILD_ERRORS, ENVIRONMENT_BUILD_LIMITS, type EnvironmentBuildErrorCode, type EnvironmentBuildPhase } from '@nexgile/shared/protocol'
import { PACKAGE_ECOSYSTEMS } from '@nexgile/shared/lock-packages'
import { z } from 'zod'

/** Cut at a whole character, without NUL and half surrogate pairs. */
export const cleanText = (text: string, max: number): string => {
  const cut = text.length > max ? text.slice(0, max) : text
  return cut.replaceAll('\0', '').toWellFormed()
}
const text = (max: number) => z.string().transform((value) => cleanText(value, max))
/** The entries that can be read, at most `max` of them. */
const some = <T extends z.ZodType>(entry: T, max: number) =>
  z.array(z.unknown()).catch([]).transform((values) => {
    const out: z.output<T>[] = []
    for (const value of values) {
      if (out.length >= max) break
      const read = entry.safeParse(value)
      if (read.success) out.push(read.data)
    }
    return out
  })
const whole = (max: number) => z.number().finite().transform((n) => Math.min(max, Math.max(0, Math.round(n))))
const MS_MAX = 7 * 86_400_000
const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)

export const StoredCommit = z.object({ repositoryId: z.uuid(), branch: text(255), commit: Commit })
export type StoredCommit = z.output<typeof StoredCommit>

export const StoredStep = z.object({
  kind: z.enum(['step', 'check']),
  label: text(4_200),
  repository: text(500),
  folder: text(1_024),
  minutes: whole(100_000),
  state: z.enum(['waiting', 'running', 'done', 'failed', 'timeout', 'skipped']),
  exitCode: z.number().int().optional().catch(undefined),
  ms: whole(MS_MAX).optional().catch(undefined),
})
export type StoredStep = z.output<typeof StoredStep>

export const StoredReading = z.object({
  name: text(200).optional().catch(undefined),
  files: some(z.object({ repository: text(500), path: text(1_024), text: text(70_000).optional().catch(undefined), proposed: z.literal(true).optional().catch(undefined) }), 50),
  notes: some(z.object({ file: text(1_024), field: text(200), state: z.enum(['used', 'not_used', 'not_understood']), code: text(40).optional().catch(undefined), detail: text(1_000).optional().catch(undefined) }), 400),
  problems: some(z.object({ file: text(1_024), field: text(200).optional().catch(undefined), line: z.number().int().optional().catch(undefined), message: text(1_000) }), 100),
  packages: some(text(200), 200),
  features: some(text(200), 100),
  variables: some(text(200), 200),
  secrets: some(text(200), 100),
  ports: some(z.object({ port: z.number().int().min(1).max(65_535), label: text(200).optional().catch(undefined) }), 60),
  rebuild: some(z.enum(['nightly', 'change']), 2).transform((when) => [...new Set(when)]),
  watch: some(text(500), 100),
})
export type StoredReading = z.output<typeof StoredReading>

export const StoredLine = z.object({ seq: z.number().int().min(1).max(2_147_483_647), step: z.number().int().min(0).max(1_000).nullable().catch(null), at: z.iso.datetime({ offset: true }), text: text(4_200) })
export type StoredLine = z.output<typeof StoredLine>

/** As it goes and as it is stored: its ecosystem, its name, its version, and 1 when the project itself asks for it. */
export const StoredPackage = z.tuple([z.enum(PACKAGE_ECOSYSTEMS), text(300).refine((name) => name !== ''), text(200).refine((version) => version !== ''), z.union([z.literal(0), z.literal(1)])])
export type StoredPackage = z.output<typeof StoredPackage>

/** The most of a reading that is kept: beyond it the texts of the files go, the longest first. */
const READING_BYTES = 1_500_000

const ERRORS: ReadonlySet<string> = new Set(ENVIRONMENT_BUILD_ERRORS)
const PHASES: ReadonlySet<string> = new Set(['unknown', ...ENVIRONMENT_BUILD_PHASES, 'good', 'failed', 'stopped'])

const Status = z.object({
  buildId: z.uuid(),
  phase: z.string().refine((phase): phase is EnvironmentBuildPhase => PHASES.has(phase)),
  commits: some(StoredCommit, 5),
  reading: StoredReading.nullable().catch(null).transform(fitting),
  times: z.record(z.string(), z.unknown()).catch({}).transform((times) => Object.fromEntries(ENVIRONMENT_BUILD_PHASES.flatMap((phase) => {
    const ms = whole(MS_MAX).safeParse(times[phase])
    return ms.success ? [[phase, ms.data]] : []
  }))),
  steps: some(StoredStep, 100),
  error: z.object({
    code: z.string().transform((code) => (ERRORS.has(code) ? (code as EnvironmentBuildErrorCode) : 'internal')),
    message: text(2_000).transform((message) => message.trim() || 'The machine did not say why.'),
    step: z.number().int().min(0).max(1_000).optional().catch(undefined),
  }).nullable().catch(null),
  bytes: whole(Number.MAX_SAFE_INTEGER).nullable().catch(null),
  lines: some(StoredLine, 20_000),
  more: z.boolean().catch(false),
  packages: some(StoredPackage, ENVIRONMENT_BUILD_LIMITS.packages).optional(),
})
export type BuildAnswer = z.output<typeof Status>

function fitting(reading: StoredReading | null): StoredReading | null {
  if (!reading) return null
  const files = [...reading.files]
  let bytes = Buffer.byteLength(JSON.stringify(reading))
  while (bytes > READING_BYTES) {
    const [at] = files.map((file, i) => [i, file.text?.length ?? 0] as const).sort((a, b) => b[1] - a[1])[0] ?? [-1]
    const file = files[at]
    if (!file?.text) return { ...reading, files: files.filter((f) => f.proposed), notes: [], problems: [] }
    files[at] = { ...file, text: undefined }
    bytes = Buffer.byteLength(JSON.stringify({ ...reading, files }))
  }
  return { ...reading, files }
}

/** Null for something that is not an answer about this build. */
export function readAnswer(raw: unknown, buildId: string): BuildAnswer | null {
  const read = Status.safeParse(raw)
  return read.success && read.data.buildId === buildId ? read.data : null
}
