/**
 * Two people have the same form open, and it is sent whole. Whoever saves second is refused (409 `version_conflict`): the page
 * behind the form reads again, and the form says what the other one saved. The next save replaces it, by somebody who knows.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../pages/page-parts'
import { dropSecondClick } from '../../settings/components/second-click'
import { codeOf } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { ChangedWords, wordings } from './ChangedWords'

/** What such a form says, before the page has read what is there now. */
export const CHANGED_MEANWHILE = { key: 'specs.meanwhile.changed', stale: true } as const

/** What a list of people says when somebody else gave or took the access that was to be changed. The list reads again. */
export const changedAccess = (name: string): SpecsProblem => ({ key: 'specs.meanwhile.access', values: { name } })

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** The refusals that say: this is not what was there any more. */
const FASTER: ReadonlySet<string | undefined> = new Set(['version_conflict', 'stale_revision'])

/** What somebody read before they pressed. `until`: what is waited for before it is held, meanwhile it follows the page. */
export interface Held<T> {
  value: T
  until: 'read' | 'other' | null
}
/** With each look at the page: whether what it shows now is what the person goes on from. */
export const holdOn = <T,>(held: Held<T>, live: T, isRead: boolean): Held<T> =>
  (held.until === 'read' ? isRead : held.until === 'other' && !same(held.value, live)) ? { value: live, until: null } : held
/** After a refusal, which the dialog says. What the page shows may still be the old one: then the next other one counts. */
export const afterRefusal = <T,>(held: Held<T>, live: T): Held<T> => (held.until === 'read' ? held : { value: live, until: same(held.value, live) ? 'other' : null })

/**
 * What a form or a decision says it was opened with, so that the server can tell that somebody was faster: the page behind an open dialog
 * reads itself again, and its newest version is one that the person has not read. `live` is what the page shows now: the next press is about
 * that once its person was told, and a further change is refused again.
 *
 * `isRead`: false while the page still reads what the dialog is opened with.
 */
export function useOpenedWith<T>(live: T, isRead = true) {
  const [held, setHeld] = useState<Held<T>>({ value: live, until: isRead ? null : 'read' })
  const [isTold, setIsTold] = useState(false)
  const newest = useRef(live)
  newest.current = live
  const now = holdOn(held, live, isRead)
  if (now !== held) setHeld(now)
  const seen = now.until === null ? now.value : live
  const refused = () => {
    // the second half of a double click is no answer to what the dialog says now
    dropSecondClick(window)
    setIsTold(true)
    setHeld((was) => afterRefusal(was, newest.current))
  }
  const send = async <R,>(call: (seen: T) => Promise<R>): Promise<R> => {
    try {
      return await call(seen)
    } catch (error) {
      if (FASTER.has(codeOf(error))) refused()
      throw error
    }
  }
  return { seen, send, refused, isTold }
}

/** What stands there now, as the other person saved it; without `children` they took back what was there. */
export function SavedMeanwhile({ by, children }: { by?: string | null; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div data-saved-meanwhile="">
      <Notice tone="info">
        {children ? (
          <>
            <p>{by ? t('specs.meanwhile.nowBy', { name: by }) : t('specs.meanwhile.now')}</p>
            <div dir="auto" className="my-1 max-h-40 overflow-y-auto whitespace-pre-wrap font-medium wrap-anywhere">{children}</div>
            <p>{t('specs.meanwhile.replace')}</p>
          </>
        ) : (
          <p>{t('specs.meanwhile.takenBack')}</p>
        )}
      </Notice>
    </div>
  )
}

/** The fields that somebody else changed while this person changed them too, as they are now. Nothing to show: nothing is there. */
export function BothChanged({ fields, how }: { fields: readonly (readonly [label: string, words: ReactNode] | false)[]; /** How this person puts their own words in its place, where nothing is called Save. */ how?: string }) {
  const { t } = useTranslation()
  const shown = fields.filter((one) => one !== false)
  if (shown.length === 0) return null
  return (
    <div data-saved-meanwhile="">
      <Notice tone="info">
        <p>{t('specs.meanwhile.now')}</p>
        <Named fields={shown} />
        <p>{how ?? t('specs.meanwhile.replace')}</p>
      </Notice>
    </div>
  )
}

/** For a decision about something: what somebody else changed in it while the dialog was open, so that nobody decides about old words. */
export function ChangedSince<Row>({ row, fields }: { row: Row; fields(row: Row): readonly (readonly [label: string, words: string])[] }) {
  const { t } = useTranslation()
  const [opened] = useState(row)
  const was = new Map(fields(opened))
  const now = fields(row).flatMap(([label, words]) => (was.get(label) === words ? [] : [[label, <NowAndBefore now={words} before={was.get(label) ?? ''} />] as const]))
  if (now.length === 0) return null
  return (
    <div data-changed-since="">
      <Notice tone="info">
        <p>{t('specs.meanwhile.decide')}</p>
        <Named fields={now} />
      </Notice>
    </div>
  )
}

/** The words as they are, the new ones marked, and below them what they were. */
function NowAndBefore({ now, before }: { now: string; before: string }) {
  const { t } = useTranslation()
  const marked = wordings(before || null, now || null)
  return (
    <>
      {now ? <ChangedWords parts={marked.after} /> : t('specs.meanwhile.empty')}
      {before && <span className="block font-normal text-foreground/75" data-was="">{t('specs.meanwhile.was')} <ChangedWords parts={marked.before} removed /></span>}
    </>
  )
}

function Named({ fields }: { fields: readonly (readonly [label: string, words: ReactNode])[] }) {
  const { t } = useTranslation()
  return (
    <dl className="my-1 flex max-h-40 flex-col gap-1.5 overflow-y-auto">
      {fields.map(([label, words]) => (
        <div key={label}>
          <dt className="text-foreground/75">{label}</dt>
          <dd dir="auto" className="font-medium whitespace-pre-wrap wrap-anywhere">{words || t('specs.meanwhile.empty')}</dd>
        </div>
      ))}
    </dl>
  )
}
