/** How somebody hears what becomes of a task without asking again and again (OPN-4): over an open line, or by waiting for the answer. */
import type { AskedTaskRow } from '@nexgile/agent-runtime/store'
import { hasFeature } from '../features.ts'
import { errorWords } from '../log.ts'
import { type Asking, cancelTask, seenTask, taskRow } from './operations.ts'
import { AskedError, isOver, type StreamEvent, type Task } from './protocol.ts'
import type { Open, SeenTask } from './tasks.ts'

/** So long an answer waits for the end of a task. Proxies cut one in which nothing moves, often after a minute. */
const LONGEST_WAIT_MS = 50_000
/** A step that is at work ends first. Most take less. */
const CANCEL_WAIT_MS = 5_000
/** When no news came for so long, it is looked at once more. */
const LOOK_AGAIN_MS = 10_000
/** A line ends after so long, and whoever still wants to hear comes again. */
export const LONGEST_LINE_MS = 60 * 60_000

/** Over, or waiting for whoever asks. */
const isSettled = ({ state }: SeenTask): boolean => isOver(state) || state === 'TASK_STATE_INPUT_REQUIRED'

/** Calls `look` now, and each time when there may be something new, one after the other. True ends it. */
function following({ runtime, offer: { area } }: Asking, runId: string, look: () => Promise<boolean>, failed: (error: unknown) => void): { close(): void } {
  let [isOpen, isLooking, isMore] = [true, false, false]
  let again: NodeJS.Timeout | undefined
  const close = (): void => {
    isOpen = false
    clearTimeout(again)
    news.close()
  }
  const wake = async (): Promise<void> => {
    isMore = true
    if (isLooking) return
    isLooking = true
    clearTimeout(again)
    try {
      while (isMore && isOpen) {
        isMore = false
        if (await look()) close()
      }
    } catch (error) {
      close()
      failed(error)
    } finally {
      isLooking = false
      if (isOpen) again = setTimeout(() => void wake(), LOOK_AGAIN_MS)
    }
  }
  const news = runtime.programs.news.follow(area, runId, () => void wake())
  void wake()
  return { close }
}

/** The task as soon as it is over or asks something, or as it is after a while. */
export async function whenSettled(asking: Asking, row: AskedTaskRow, { isEnough = isSettled, longestMs = LONGEST_WAIT_MS }: { isEnough?(seen: SeenTask): boolean; longestMs?: number } = {}): Promise<SeenTask> {
  const { runtime, request } = asking
  const { closing } = runtime.programs
  return await new Promise<SeenTask>((resolve, reject) => {
    let last: SeenTask | null = null
    const done = (then: () => void) => {
      clearTimeout(late)
      line.close()
      closing.removeEventListener('abort', stop)
      request.signal.removeEventListener('abort', stop)
      then()
    }
    const stop = (): void => done(() => (last ? resolve(last) : void seenTask(asking, row).then(resolve, reject)))
    const late = setTimeout(stop, longestMs)
    const line = following(asking, row.runId, async () => {
      last = await seenTask(asking, await taskRow(asking, row.runId))
      if (!isEnough(last)) return false
      done(() => resolve(last!))
      return true
    }, (error) => done(() => reject(error)))
    closing.addEventListener('abort', stop)
    request.signal.addEventListener('abort', stop)
  })
}

/** Ends the run of a task, and gives it as it is then. A step that takes longer ends later, and nothing begins after it. */
export async function canceled(asking: Asking, id: string): Promise<Task> {
  const row = await cancelTask(asking, id)
  return (await whenSettled(asking, row, { isEnough: ({ state }) => isOver(state), longestMs: CANCEL_WAIT_MS })).task
}

const sameOpen = (one: Open | null, other: Open | null): boolean => one?.id === other?.id

/**
 * The words of an answer while the agent writes them (TLK-3), as its person reads them in the Console: pieces of the artifact "answer". One with
 * `append: false` is the whole text so far, because what stood there was written anew. What counts is the artifact at the end, whose last chunk it is.
 */
async function piecesOf({ runtime, offer: { area }, asker }: Asking, { conversationId, turnId }: AskedTaskRow, say: (piece: { text: string; isMore: boolean }) => void): Promise<{ close(): void }> {
  const nothing = { close() {} }
  if (conversationId === null || !asker.person || !hasFeature(runtime.settings, area, 'programs')) return nothing
  let whole = ''
  const line = await runtime.live.follow({ areaId: area, personId: asker.person.id, conversation: conversationId }, {
    send(frames) {
      const before = whole
      let from = whole.length
      for (const frame of frames) {
        if (frame.type !== 'text' || frame.turn !== Number(turnId)) continue
        from = Math.min(from, frame.from)
        whole = whole.slice(0, frame.from) + frame.text
      }
      if (whole === before) return
      const isMore = from === before.length && before !== ''
      say({ text: isMore ? whole.slice(from) : whole, isMore })
    },
    // the task itself says how it ends
    end() {},
  })
  return line ?? nothing
}

/**
 * An open line: first the task, then each change, and at its end what it brought out. `isAnswer`: for whoever has just sent a message, it also ends
 * when the task asks something; whoever only follows hears of the answer too.
 */
export async function streamOf(asking: Asking, row: AskedTaskRow, { isAnswer, wrap }: { isAnswer: boolean; wrap(event: StreamEvent): unknown }): Promise<Response> {
  const { runtime, request, asker } = asking
  const { closing } = runtime.programs
  if (closing.aborted) throw new AskedError('AWAY', 'This Runtime ends. Ask again in a moment.', { headers: { 'retry-after': '1' } })
  const first = await seenTask(asking, row)
  if (!isAnswer && isOver(first.state)) throw new AskedError('UNSUPPORTED_OPERATION', 'This task is over: nothing comes any more. Read it once.', { about: { taskId: row.runId, state: first.state } })
  const answer = await runtime.streams.answer(request, asker.key, async (out) => {
    const say = (events: StreamEvent[]): void => out.send(events.map((event) => ({ data: wrap(event) })))
    const { id: taskId, contextId } = first.task
    let last = first
    say([{ task: first.task }])
    const ends = (seen: SeenTask): boolean => isOver(seen.state) || (seen.state === 'TASK_STATE_INPUT_REQUIRED' && (isAnswer || !sameOpen(seen.open, first.open)))
    if (isOver(first.state) || (isAnswer && ends(first))) {
      out.end()
      return { close() {} }
    }
    const end = (): void => out.end()
    closing.addEventListener('abort', end)
    let isSaid = false
    const pieces = await piecesOf(asking, row, ({ text, isMore }) => {
      if (!isSaid) say([{ artifactUpdate: { taskId, contextId, artifact: { artifactId: 'answer', name: 'Answer', parts: [{ text }] }, append: isMore, lastChunk: false } }])
    })
    const line = following(asking, row.runId, async () => {
      const seen = await seenTask(asking, await taskRow(asking, row.runId))
      if (changed(last.task, seen.task)) {
        // the end is the last that is said
        isSaid ||= isOver(seen.state)
        say([...(isOver(seen.state) ? (seen.task.artifacts ?? []).map((artifact) => ({ artifactUpdate: { taskId, contextId, artifact, append: false, lastChunk: true } })) : []), { statusUpdate: { taskId, contextId, status: seen.task.status } }])
      }
      last = seen
      if (!ends(seen)) return false
      out.end()
      return true
    }, (error) => {
      runtime.log.warn('task_line_ended', { area: asking.offer.area, ...errorWords(error) })
      out.end()
    })
    return {
      close() {
        closing.removeEventListener('abort', end)
        pieces.close()
        line.close()
      },
    }
  }, { isPlain: true, isOn: () => hasFeature(runtime.settings, asking.offer.area, 'a2a'), longestMs: asker.until === null ? LONGEST_LINE_MS : Math.min(LONGEST_LINE_MS, Math.max(0, asker.until.getTime() - runtime.clock.now().getTime())) })
  return answer!
}

const changed = (one: Task, other: Task): boolean => one.status.state !== other.status.state || one.status.message?.messageId !== other.status.message?.messageId
