/** Code of one repository that is probably never used (DBR-8, `@nexgile/protocol`'s code-unused.ts), for people and the agent. */
import type { UnusedCode } from '@nexgile/code-graph'
import type { CodeUnusedAnswer, CodeUnusedRequest } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from './answers.ts'
import { askForData } from './uses.ts'

/** A look at a large repository takes longer than a caller waits for an answer: it is told that the look goes on. */
const WAIT_MS = 8_000
/** How long an answer waits for whoever was told to ask again: a page that nobody looks at does not ask. */
const KEPT_MS = 10 * 60_000
/** Once one has it, how long it is there for the others who asked for the same look. */
const SHARED_MS = 20_000

interface Question {
  request: CodeUnusedRequest
  folder: string
  workspaceRootPath: string
}

interface Look {
  answer: Promise<CodeUnusedAnswer>
  /** When it is forgotten; null while it runs. */
  end: ReturnType<typeof setTimeout> | null
}

/** The looks of this process that run, or whose answer waits for somebody. */
const looks = new WeakMap<CodeGraphAccess['graphs'], Map<string, Look>>()

export async function answerCodeUnused(access: CodeGraphAccess, question: Question, { waitMs = WAIT_MS, keptMs = KEPT_MS, sharedMs = SHARED_MS } = {}): Promise<CodeUnusedAnswer> {
  const known = looks.get(access.graphs) ?? new Map<string, Look>()
  looks.set(access.graphs, known)
  const key = JSON.stringify([question.request.repository, question.request.forReview === true, question.folder, question.workspaceRootPath])
  const forgetIn = (look: Look, ms: number) => {
    if (look.end) clearTimeout(look.end)
    look.end = setTimeout(() => { if (known.get(key) === look) known.delete(key) }, ms)
    look.end.unref?.()
  }
  let look = known.get(key)
  if (!look) {
    const started: Look = { answer: lookThrough(access, question), end: null }
    look = started
    known.set(key, started)
    const startedAt = Date.now()
    const ended = () => {
      // Nobody was told to ask again
      if (Date.now() - startedAt < waitMs) known.delete(key)
      // A failure waits as well: asked anew, it would fail again as slowly
      else forgetIn(started, keptMs)
    }
    started.answer.then(ended, ended)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const goesOn = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitMs) })
  try {
    const answer = await Promise.race([look.answer, goesOn])
    if (answer === null) return { state: 'building', phase: 'looking', current: 0, total: 0 }
    forgetIn(look, sharedMs)
    return answer
  } finally {
    clearTimeout(timer)
  }
}

async function lookThrough(access: CodeGraphAccess, { request, folder, workspaceRootPath }: Question): Promise<CodeUnusedAnswer> {
  const answer = await askForData<UnusedCode>(access, 'unused', request.forReview ? { forReview: true } : {}, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const { found, foundTotal, named, namedTotal, startable, startableTotal, files, cut } = answer.found
  return { state: 'answered', graph: answer.graph, found, foundTotal, named, namedTotal, startable, startableTotal, files, cut }
}
