/** What people say about the answers of a conversation (DAT-6), as its page has it: it reads it, says whether an answer was right, and takes that back. Null where the part is off. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { StudioAnswerMark, StudioMarkAnswer } from '@nexgile/platform-client'
import { useGap } from '../../gaps'
import type { StudioClient } from '../../home-store'
import { usePress } from '../../meanwhile'
import { useKeptFresh } from '../../tests/use-kept'
import { tryProblem } from '../words'

/** One answer out of tables: the try, and in it the step and the read that gave the rows. */
export interface AnswerPlace { tryId: string; step: string; read: string }

export interface MarkDesk {
  projectId: string
  /** Null while they are read for the first time. */
  marks: readonly StudioAnswerMark[] | null
  /** Why they could not be read. */
  error: unknown
  again(): void
  mayEdit: boolean
  /** Where a press is on its way. */
  busy: string | null
  /** Why the last press was refused, and at which place. */
  refused: { at: string; error: unknown } | null
  /** `at`: the place of the button. */
  say(at: string, of: AnswerPlace, what: { right: true; question?: string } | { right: false; what: 'number' | 'time' | 'rows'; words: string }): Promise<boolean>
  takeBack(at: string, of: AnswerPlace): Promise<boolean>
  /** The page of an entry of the business map. */
  hrefOf(entry: { kind: string; id: string }): string
}

export const MarkDeskContext = createContext<MarkDesk | null>(null)
export const useMarkDesk = (): MarkDesk | null => useContext(MarkDeskContext)

const NOBODY: ReadonlyMap<string, StudioAnswerMark | null> = new Map()

/** `chatId` null: the conversation has not begun. */
export function useMarks(client: StudioClient, params: { orgId: string; projectId: string }, chatId: string | null, mayEdit: boolean, hrefOf: MarkDesk['hrefOf'], onMarked: () => void): MarkDesk | null {
  const isOn = useGap('dat', params.orgId)
  const read = useCallback((signal: AbortSignal) => client.call('studio.answers.ofChat', { params: { ...params, chatId: chatId! } }, { signal }), [client, params, chatId])
  const { value, error, again } = useKeptFresh(isOn && chatId !== null ? read : null)
  /** What the presses here said since the last reading. Null: taken back. */
  const [said, setSaid] = useState(NOBODY)
  // whatever is read after a press knows it, and what somebody did in another tab
  useEffect(() => setSaid(NOBODY), [value])
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<MarkDesk['refused']>(null)
  const press = usePress(tryProblem)
  const send = useCallback(async (at: string, { tryId, read: tool }: AnswerPlace, sent: () => Promise<StudioAnswerMark | null>): Promise<boolean> => {
    const now = press()
    setBusy(at)
    setRefused(null)
    try {
      const mark = await sent()
      setSaid((known) => new Map(known).set(`${tryId} ${tool}`, mark))
      onMarked()
      return true
    } catch (caught) {
      setRefused({ at, error: caught })
      now.failed(caught)
      return false
    } finally {
      setBusy(null)
      again()
    }
  }, [again, press, onMarked])
  const say = useCallback<MarkDesk['say']>((at, { tryId, step, read: tool }, what) => {
    const body: StudioMarkAnswer = { step, read: tool, ...what }
    return send(at, { tryId, step, read: tool }, () => client.call('studio.answers.mark', { params: { ...params, tryId }, body }))
  }, [client, params, send])
  const takeBack = useCallback<MarkDesk['takeBack']>((at, of) => send(at, of, async () => {
    await client.call('studio.answers.unmark', { params: { ...params, tryId: of.tryId }, query: { read: of.read } })
    return null
  }), [client, params, send])
  const marks = useMemo(() => {
    if (value === null && said.size === 0) return null
    const others = (value?.marks ?? []).filter((mark) => !mark.mine || !said.has(`${mark.tryId} ${mark.read}`))
    return [...others, ...[...said.values()].flatMap((mark) => mark ?? [])]
  }, [value, said])
  const { projectId } = params
  return useMemo(() => (isOn ? { projectId, marks, error, again, mayEdit, busy, refused, say, takeBack, hrefOf } : null), [isOn, projectId, marks, error, again, mayEdit, busy, refused, say, takeBack, hrefOf])
}
