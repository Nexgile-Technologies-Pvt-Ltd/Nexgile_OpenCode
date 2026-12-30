/** What commits would change that an agent wants to bring into a Git repository, for the people who say yes to it (docs/agents/repositories.md). */
import { listActsOnWorkbench } from '@nexgile/agent-runtime/store'
import { testsIn } from '@nexgile/agent-runtime/workbenches'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import type { ApprovalView } from './approval-view.ts'

const Line = z.object({ is: z.enum(['same', 'new', 'gone']), text: z.string() })
const FileOfChange = z.object({
  path: z.string(),
  /** It had this name before. */
  from: z.string().optional(),
  is: z.enum(['new', 'changed', 'gone', 'moved']),
  /** `program`: it can be run. `link`: it only leads to another file. `other`: a commit of another repository. */
  kind: z.enum(['file', 'program', 'link', 'folder', 'other']),
  added: z.int(),
  removed: z.int(),
  /** The changed lines with three others around them. `before` and `after`: the number of the first one, then and now. */
  hunks: z.array(z.object({ before: z.int(), after: z.int(), lines: z.array(Line) })),
  /** One of the two has no line break at its end, and the other one has. */
  isEndOther: z.literal(true).optional(),
  /** Nobody can read it line by line. */
  isBinary: z.literal(true).optional(),
  /** So many lines are other ones that only their number stands here. */
  isLong: z.literal(true).optional(),
  /** The rules of the area let whoever asks read none of it. */
  isHidden: z.literal(true).optional(),
  /** Names for `approvals.change_picture`. Null: it is new, or gone. */
  pictures: z.object({ type: z.string(), before: z.string().nullable(), after: z.string().nullable() }).optional(),
  /** In bytes. */
  size: z.object({ before: z.int().nullable(), after: z.int().nullable() }),
})
export const ChangeView = z.object({
  files: z.array(FileOfChange),
  added: z.int(),
  removed: z.int(),
  /** The oldest first. */
  commits: z.array(z.object({ id: z.string(), title: z.string(), at: Time })),
  /**
   * The last command on the workbench before the question whose output ends as that of tests does. The agent has run it, so it is something to look at. `isBeforeChanges`: files were
   * written after it. Null: none has run in this repository.
   */
  tests: z.object({ command: z.string(), passed: z.int(), failed: z.int(), at: Time, isBeforeChanges: z.boolean() }).nullable(),
})

/** So many of the last acts are looked through for the tests. */
const LOOKED_AT = 100
const SIZE = { ofOne: 200_000, ofAll: 2_000_000 }
const MOST_COMMAND = 500

/** Whoever decides, or has decided, reads the true values. */
const isTrueFor = ({ you, decisions }: ApprovalView): boolean => you.may || decisions.some(({ isMine }) => isMine)

/** Null: nobody can say it any more. The commits themselves are gone with the folder of the workbench. */
export async function changeView(runtime: Runtime, area: string, view: ApprovalView, signal: AbortSignal): Promise<z.input<typeof ChangeView> | null> {
  const { push, run } = view
  if (push === null) return null
  const found = await runtime.workbenches.changeOf({ areaId: area, runId: run.id, repository: push.repository, commit: push.commit }, { isTrue: isTrueFor(view) }, signal)
  if (found === null) return null
  const { files, added, removed, commits } = found
  return { files, added, removed, commits: commits.map((one) => ({ ...one, at: new Date(one.at) })), tests: await testsOf(runtime, area, view, push) }
}

export async function changePicture(runtime: Runtime, area: string, view: ApprovalView, picture: string, signal: AbortSignal): Promise<{ type: string; bytes: Uint8Array } | null> {
  const { push, run } = view
  return push && (await runtime.workbenches.pictureOfChange({ areaId: area, runId: run.id, repository: push.repository, commit: push.commit, picture }, { isTrue: isTrueFor(view) }, signal))
}

async function testsOf({ store, record }: Runtime, area: string, { run, askedAt }: ApprovalView, { step, repository }: NonNullable<ApprovalView['push']>): Promise<z.input<typeof ChangeView>['tests']> {
  const acts = await store.inArea(area, (tx) => listActsOnWorkbench(tx, { runId: run.id, step }, { limit: LOOKED_AT }), 'inbox.tests')
  const events = await record.withNumbers({ areaId: area, runId: run.id, numbers: acts.map(({ number }) => number), size: SIZE })
  const name = repository.slice(repository.lastIndexOf('/') + 1)
  let isBeforeChanges = false
  for (const { event, at } of events.toReversed()) {
    if (event.type !== 'workbench.did' || new Date(at) > new Date(askedAt)) continue
    const isIn = event.folder?.startsWith(`/work/${name}`) || event.on?.includes(name)
    const tests = (event.act === 'run' || event.act === 'look_at') && isIn && typeof event.output === 'string' ? testsIn(event.output) : null
    if (tests !== null) return { command: (event.on ?? '').slice(0, MOST_COMMAND).toWellFormed(), ...tests, at: new Date(at), isBeforeChanges }
    if ((event.act === 'write' || event.act === 'change') && event.end === 'done') isBeforeChanges = true
  }
  return null
}
