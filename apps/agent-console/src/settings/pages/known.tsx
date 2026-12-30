/** What speaks against a change and does not forbid it (CNX-2): the person reads it, ticks that they know, and sends the change once more. The record keeps that they knew. */
import { useId, useRef, useState, type ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { visible } from '../../ui/outside.ts'

/** What the Runtime calls it, in `fields` of the answer: `knows.no_tools`. One of a newer Runtime stands there with its own sentence alone. */
const TITLES: Readonly<Record<string, TextKey>> = { no_tools: 'changes.doubt.noTools', has_moved: 'changes.doubt.hasMoved' }

export interface Known {
  /** A dialog that opens again begins with nothing that anybody knows. */
  begin(): void
  /** For the body of the request. */
  knows(): { knows?: string[] }
  /** What the person reads and ticks. Null: it was refused for another reason. */
  asks(failure: Pick<Failure, 'error'>): ReactNode
}

export function useKnown(): Known {
  const { t } = useTexts()
  const id = useId()
  const [isKnown, setKnown] = useState(false)
  const asked = useRef<string[]>([])
  return {
    begin() {
      asked.current = []
      setKnown(false)
    },
    knows: () => (isKnown && asked.current.length > 0 ? { knows: asked.current } : {}),
    asks({ error }) {
      if (error?.reason !== 'to_confirm') return null
      const codes = [...new Set(error.fields.flatMap(({ field }) => (field.startsWith('knows.') ? [field.slice('knows.'.length)] : [])))]
      asked.current = codes
      const title = codes.length === 1 ? TITLES[codes[0]!] : undefined
      return (
        <Notice kind="bad" title={t(title ?? 'changes.doubt')}>
          {error.fields.map(({ message }) => (
            // the names of the agents are only in the sentence of the Runtime
            <p key={message} lang="en" className="wrap-anywhere">
              {visible(message)}
            </p>
          ))}
          <label className="mt-2 flex min-h-8 items-center gap-2 font-medium pointer-coarse:min-h-11">
            <input type="checkbox" className="size-4 shrink-0" checked={isKnown} aria-describedby={id} onChange={(event) => setKnown(event.target.checked)} />
            {t('changes.doubt.known')}
          </label>
          <p id={id}>{t('changes.doubt.record')}</p>
        </Notice>
      )
    },
  }
}
