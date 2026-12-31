/**
 * Suggestions while somebody types in the code editor (SHW-7, docs/cloud/code-completion.md): what goes to the model, and when nothing does. The editor sends
 * the text around the cursor; this adds the names from the language server and what the other open files declare, asks a small model, and makes the answer fit.
 * It writes nothing: a file changes when the person takes the suggestion.
 */
import { open } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import {
  CODE_COMPLETION_LIMITS as LIMITS,
  type CodeCompletionAnswer,
  type CodeCompletionRequest,
  type CodeCompletionSettings,
  type CodeCompletionState,
  type CodeCompletionTrouble,
} from '@nexgile/shared/protocol'
import { ARTIFACT_SECRET_RULES } from '@nexgile/shared/artifacts/secret-check'
import { COMPLETION_SYSTEM_PROMPT, completionPrompt, fitCompletion, outlineOf } from '@nexgile/shared/code-completion'
import type { DayUse } from './day'
import type { HiddenFiles } from './hidden'
import type { CompletionModels } from './models'

export { createDayUse } from './day'
export { createHiddenFiles, repositoryOf } from './hidden'
export { createCompletionModels } from './models'

export interface CodeCompletionOptions {
  models: CompletionModels
  hidden: HiddenFiles
  day: DayUse
  /** What somebody set. */
  settings: () => Partial<CodeCompletionSettings>
  /** The switch of the host; absent: on. */
  isAllowed?: () => boolean
  /** Whether it is on where nobody chose: the desktop app waits for a person, because it costs money. */
  isOnByDefault: boolean
  /** The folder of the project that a file is in: what is hidden is said from there. */
  rootOf: (path: string) => string | Promise<string>
  /** The names in sight, from the language server. */
  names?: (root: string, path: string, place: { line: number; column: number }, limits: { most: number; limitMs: number }) => Promise<string[]>
  /** What a text may not hold when it leaves (the values of the workspace's secrets). */
  clean?: (text: string) => string
  /** What the model wrote as it may stand between the text around the cursor. */
  settle?: (text: string, around: string) => Promise<string>
  log?: (fields: Record<string, unknown>) => void
  now?: () => number
  /** A model that needs longer is too slow for somebody who types. */
  timeoutMs?: number
}

export interface CodeCompletion {
  /** `client` has one question at a time: a newer one ends the one before. */
  suggest(client: string, person: string | null, request: CodeCompletionRequest): Promise<CodeCompletionAnswer>
  state(person: string | null): CodeCompletionState
  forget(client: string): void
  stop(): void
}

const TIMEOUT_MS = 8_000
/** The language server gets this long: names help, but nobody waits for them. */
const NAMES_MS = 120
/** A model that thinks first although it was asked not to needs some room. */
const MAX_TOKENS = 400
/** After so many failures in a row the model is left alone for a while. */
const FAILURES = 3
const REST_MS = 30_000
const MOST_READ_BYTES = 128 * 1024

/** What the host's budgets answer at their end (`apps/cloud-runner/src/spending`). */
const isBudgetEnd = (message: string): boolean => /\bis used up\b/.test(message)

async function beginOf(path: string): Promise<string | null> {
  const file = await open(path, 'r').catch(() => null)
  if (!file) return null
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MOST_READ_BYTES), 0, MOST_READ_BYTES, 0)
    const read = buffer.subarray(0, bytesRead)
    return read.includes(0) ? null : read.toString('utf8')
  } catch {
    return null
  } finally {
    await file.close().catch(() => {})
  }
}

/** A key that stands in the code never leaves, whoever wrote it there. */
const withoutKeys = (text: string) => ARTIFACT_SECRET_RULES.reduce((left, { pattern }) => left.replace(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`), '***'), text)

/** A character is never cut in two. */
const endOf = (text: string, most: number) => text.slice(-most).replace(/^[\uDC00-\uDFFF]/, '')
const startOf = (text: string, most: number) => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')

export function createCodeCompletion(options: CodeCompletionOptions): CodeCompletion {
  const { models, hidden, day } = options
  const now = options.now ?? Date.now
  const asking = new Map<string, AbortController>()
  let failures = 0
  let restsUntil = 0
  let lastTrouble: CodeCompletionTrouble = 'failed'

  const settings = (): CodeCompletionSettings => {
    const set = options.settings()
    return { isOn: set.isOn ?? options.isOnByDefault, chosen: set.chosen ?? null, dayUsd: Math.min(LIMITS.mostDayUsd, set.dayUsd ?? LIMITS.dayUsd), inComments: set.inComments ?? true }
  }
  const nameFor = (person: string | null) => person ?? 'me'

  const context = async (root: string, person: string | null, request: CodeCompletionRequest, signal: AbortSignal) => {
    const nameIn = (path: string) => relative(root, path).split(sep).join('/')
    const outlines = async () => {
      const open: { file: string; text: string }[] = []
      for (const path of request.open.filter(one => one !== request.path)) {
        if (open.length >= LIMITS.openFiles || signal.aborted) break
        const itsRoot = await options.rootOf(path)
        if (await hidden.isHidden(itsRoot, path, person)) continue
        const text = await beginOf(path)
        const outline = text === null ? '' : outlineOf(text)
        if (outline) open.push({ file: itsRoot === root ? nameIn(path) : path.slice(path.lastIndexOf(sep) + 1), text: outline })
      }
      return open
    }
    const [names, open] = await Promise.all([
      options.names?.(request.root ?? root, request.path, request, { most: LIMITS.names, limitMs: NAMES_MS }).catch(() => []) ?? [],
      outlines(),
    ])
    return { file: nameIn(request.path), languageId: request.languageId, before: endOf(request.before, LIMITS.before), after: startOf(request.after, LIMITS.after), names, open }
  }

  return {
    state(person) {
      const now = settings()
      const isOn = now.isOn && (options.isAllowed?.() ?? true)
      const model = isOn ? models.pick(now) : null
      const trouble = !isOn ? 'off' : !model ? 'noModel' : day.isOver(nameFor(person), now.dayUsd) ? 'dayLimit' : null
      return { ...now, model, trouble, todayUsd: day.of(nameFor(person)).usd }
    },

    async suggest(client, person, request) {
      const mine = new AbortController()
      asking.get(client)?.abort()
      asking.set(client, mine)
      const who = nameFor(person)
      const answer = (text: string, trouble?: CodeCompletionTrouble): CodeCompletionAnswer =>
        mine.signal.aborted ? { text: '', isDropped: true } : { text, ...(trouble ? { trouble } : {}), todayUsd: day.of(who).usd }
      try {
        const current = settings()
        if (!current.isOn || !(options.isAllowed?.() ?? true)) return answer('', 'off')
        const model = models.pick(current)
        if (!model) return answer('', 'noModel')
        if (day.isOver(who, current.dayUsd)) return answer('', 'dayLimit')
        const root = await options.rootOf(request.path)
        if (await hidden.isHidden(root, request.path, person)) return answer('', 'hidden')
        if (now() < restsUntil) return answer('', lastTrouble)
        const said = await context(root, person, request, mine.signal)
        if (mine.signal.aborted) return answer('')
        const prompt = withoutKeys(completionPrompt(said))
        const from = now()
        try {
          const { text, costUsd } = await models.ask({
            model,
            person,
            systemPrompt: COMPLETION_SYSTEM_PROMPT,
            prompt: options.clean?.(prompt) ?? prompt,
            maxTokens: MAX_TOKENS,
            signal: mine.signal,
            timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
          })
          failures = 0
          day.add(who, costUsd)
          const fits = fitCompletion(options.settle ? await options.settle(text, `${said.before}\n${said.after}`) : text, said)
          options.log?.({ result: fits ? 'suggested' : 'nothing', ms: now() - from, language: request.languageId, letters: fits.length })
          return answer(fits)
        } catch (error) {
          if (mine.signal.aborted) return answer('')
          const message = error instanceof Error ? error.message : String(error)
          lastTrouble = isBudgetEnd(message) ? 'budget' : /timed out|output limit/i.test(message) ? 'slow' : 'failed'
          if (++failures >= FAILURES || lastTrouble === 'budget') {
            failures = 0
            restsUntil = now() + REST_MS
          }
          // Never what the provider wrote: it can hold what was sent
          options.log?.({ result: lastTrouble, ms: now() - from, language: request.languageId })
          return answer('', lastTrouble)
        }
      } finally {
        if (asking.get(client) === mine) asking.delete(client)
      }
    },

    forget(client) {
      asking.get(client)?.abort()
      asking.delete(client)
    },

    stop() {
      for (const one of asking.values()) one.abort()
      asking.clear()
      models.stop()
    },
  }
}
