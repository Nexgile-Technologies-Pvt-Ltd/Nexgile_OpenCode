/**
 * Two records of one customer were made one in another system: what every agent and every program remembers about the old number is brought to the one that is left.
 * The Runtime brings all of it or nothing, and says why not.
 */
import { useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { aboutText, whoseText } from '../words.ts'
import { NotDone } from './entry.tsx'

const REFUSED = {
  held: 'memories.move.refused.held', same: 'memories.move.refused.same', full: 'memories.move.refused.full', objected: 'memories.move.refused.objected', wrong: 'memories.move.refused.wrong',
} as const satisfies Record<string, TextKey>

interface MoveSubjectProps {
  area: string
  id: string
  memory: Answer<'memory.get'>
  at: number | null
  refresh(): void
  /** What is known of it, because the news that the memory of this page is gone can come before the answer, or instead of it. */
  onMove(move: Move | null): void
  /** `to`: the memory in which the entries of this page stand now. */
  onDone(to: string): void
}

/** `isLost`: no answer came. */
export interface Move {
  to: string
  isLost: boolean
}

export function MoveSubject({ area, id, memory, at, refresh, onMove, onDone }: MoveSubjectProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const [to, setTo] = useState('')
  const [isEmpty, setEmpty] = useState(false)
  const moved = useRef<Answer<'memory.move'> | null>(null)
  // all of them go or none, so the page knows how many also where the answer got lost and it only sees that they are gone from here
  const brought = (): number => moved.current?.entries ?? [memory.entries.length, ...memory.others.map(({ entries }) => entries)].reduce((all, some) => all + some)
  const notMoved = (failure: Failure) => {
    const why = failure.error?.reason
    return why != null && Object.hasOwn(REFUSED, why) ? <Notice kind="bad" title={t(REFUSED[why as keyof typeof REFUSED])} /> : <NotDone failure={failure} />
  }
  return (
    <ReasonDialog
      isForm
      label={t('memories.move')}
      confirmLook="main"
      title={t('memories.move.title', { about: aboutText(texts, memory.about, memory.agent === '') })}
      confirm={t('memories.move.now')}
      reasonLabel={t('memory.reason')}
      onOpen={() => {
        setTo('')
        setEmpty(false)
      }}
      isReady={() => {
        setEmpty(to.trim() === '')
        return to.trim() !== ''
      }}
      send={async (reason) => {
        onMove({ to: to.trim(), isLost: false })
        try {
          moved.current = await client('memory.move', { params: { area, memory: id }, body: { to: to.trim(), reason } })
        } catch (error) {
          onMove(error instanceof ApiError ? null : { to: to.trim(), isLost: true })
          throw error
        }
      }}
      failed={notMoved}
      refresh={refresh}
      at={at}
      said={() => t('memories.move.done', { count: brought(), to: visible(to.trim()) })}
      onDone={() => moved.current && onDone(moved.current.memory)}
      goesAway
    >
      <p className="text-label">{t('memories.move.more')}</p>
      <ul className="list-disc space-y-1 ps-5 text-label">
        {[{ ...memory, entries: memory.entries.length }, ...memory.others].map((one) => (
          <li key={`${one.package}/${one.agent}`} className="break-words">
            {whoseText(texts, one)}: {t('memory.count', { count: one.entries })}
          </li>
        ))}
      </ul>
      <Field field="to" label={t('memories.move.to')} hint={t('memories.move.to.more')} error={isEmpty ? t('memories.move.to.missing') : null}>
        {(field) => <input {...field} name="to" type="text" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={300} value={to} onChange={({ target }) => setTo(target.value)} />}
      </Field>
    </ReasonDialog>
  )
}
