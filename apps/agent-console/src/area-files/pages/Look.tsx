/** What stands above the list: what somebody looks for, and how many files there are. A choice holds at once, and what is typed as soon as the person pauses. */
import { type ReactNode, useEffect, useRef } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { AGES, KINDS, type Looked, MOST_LETTERS, ONLY, ORIGINS } from '../look.ts'

/** So long after the last letter. */
const PAUSE_MS = 500

interface LookProps {
  looked: Looked
  /** `isTyped`: the address before is not one to come back to. */
  onLook(looked: Looked, how: { isTyped: boolean }): void
  /** At the end of the line. */
  children: ReactNode
}

export function Look({ looked, onLook, children }: LookProps) {
  const { t } = useTexts()
  const field = useRef<HTMLInputElement>(null)
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** What was looked for last from this field. */
  const sent = useRef(looked.search)
  const now = useRef({ looked, onLook })
  now.current = { looked, onLook }
  // "back" and links fill the field anew. What somebody has typed since the last look stays
  useEffect(() => {
    if (looked.search !== sent.current && field.current) field.current.value = looked.search
    sent.current = looked.search
  }, [looked.search])
  useEffect(() => () => clearTimeout(pause.current), [])
  const look = (isTyped: boolean): void => {
    clearTimeout(pause.current)
    const search = (field.current?.value ?? '').trim()
    if (search === now.current.looked.search) return
    sent.current = search
    now.current.onLook({ ...now.current.looked, search }, { isTyped })
  }
  const choose = (part: Partial<Looked>): void => {
    clearTimeout(pause.current)
    // what is typed and not yet looked for counts too
    const search = (field.current?.value ?? '').trim()
    sent.current = search
    onLook({ ...looked, search, ...part }, { isTyped: false })
  }
  return (
    <form
      role="search"
      className="mb-4 flex flex-wrap items-center gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        look(false)
      }}
    >
      <label className="relative min-w-0 flex-1 basis-60 sm:max-w-80">
        <span className="sr-only">{t('areaFiles.search')}</span>
        <Icon name="search" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-secondary" />
        <input
          ref={field}
          name="search"
          type="search"
          maxLength={MOST_LETTERS}
          defaultValue={looked.search}
          placeholder={t('areaFiles.search')}
          onChange={() => {
            clearTimeout(pause.current)
            pause.current = setTimeout(() => look(true), PAUSE_MS)
          }}
          className={`${FIELD} ps-9`}
        />
      </label>
      <Choice label={t('areaFiles.kind')} all={t('areaFiles.kind.all')} value={looked.kind} options={wordsOf(t, KINDS)} onChoose={(kind) => choose({ kind: kind as Looked['kind'] })} />
      <Choice label={t('areaFiles.origin')} all={t('areaFiles.origin.all')} value={looked.origin} options={wordsOf(t, ORIGINS)} onChoose={(origin) => choose({ origin: origin as Looked['origin'] })} />
      <Choice
        label={t('areaFiles.age')}
        all={t('areaFiles.age.all')}
        value={looked.age}
        options={[...new Set([...AGES, ...(looked.age === '' ? [] : [looked.age])])].sort((a, b) => Number(a) - Number(b)).map((days) => [days, t('areaFiles.age.older', { count: Number(days) })])}
        onChoose={(age) => choose({ age })}
      />
      <Choice label={t('areaFiles.only')} all={t('areaFiles.only.all')} value={looked.only} options={wordsOf(t, ONLY)} onChoose={(only) => choose({ only: only as Looked['only'] })} />
      <div className="text-label text-secondary sm:ms-auto sm:text-end">{children}</div>
    </form>
  )
}

const wordsOf = (t: ReturnType<typeof useTexts>['t'], words: Readonly<Record<string, TextKey>>): Array<[string, string]> => Object.entries(words).map(([id, key]) => [id, t(key)])

function Choice({ label, all, value, options, onChoose }: { label: string; all: string; value: string; options: ReadonlyArray<readonly [string, string]>; onChoose(value: string): void }) {
  return (
    <label className="max-sm:flex-1 max-sm:basis-32">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(event) => onChoose(event.target.value)} className={FIELD}>
        <option value="">{all}</option>
        {options.map(([id, words]) => (
          <option key={id} value={id}>
            {words}
          </option>
        ))}
      </select>
    </label>
  )
}
