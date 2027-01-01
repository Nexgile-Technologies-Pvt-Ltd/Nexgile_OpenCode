/** Small pieces of the page of a try (STU-10). */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CARD, SECTION_TITLE } from '../layout'
import { written } from '@nexgile/agent-spec/signs'
import type { TryValue } from '@nexgile/agent-spec/studio-link'
import { formatBytes } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { Values } from '../tests/parts'
import { withNames } from '../given/given'
import { placesIn, valueWords, type Field, type Fields } from '../tests/values'
import { tryProblem } from './words'

/** A refusal as a notice in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = tryProblem(t, error)
  if ('text' in problem) return <Notice>{problem.text}</Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** With a `heading` the focus can go there, when the section is the answer to what a person did. */
export function Section({ title, name, heading, children }: { title: string; name: string; heading?: RefObject<HTMLHeadingElement>; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-try-part={name}>
      <h2 id={id} ref={heading} tabIndex={heading && -1} className={SECTION_TITLE}>{title}</h2>
      {children}
    </section>
  )
}

/** More fields than somebody reads one below the other are shown as JSON. */
const MOST_FIELDS = 40
const isGroup = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Long text scrolls inside, with the keyboard too. */
function Json({ text, label }: { text: string; label: string }) {
  return (
    <pre dir="ltr" tabIndex={0} role="group" aria-label={label} className="max-h-80 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent">{written(text)}</pre>
  )
}

/** A value of a try under its name: with the words of the package, as JSON when it has none, and the beginning of a long one. */
export function Shown({ label, value, fields, name, files }: { label: string; value: TryValue | null; fields: readonly Field[]; name: string; /** The names of the files in it, by their number. */ files?: Readonly<Record<string, string>> }) {
  const { t } = useTranslation()
  if (value === null) return null
  const show = (): ReactNode => {
    if ('cut' in value) {
      return (
        <>
          <p className="text-secondary" data-cut={value.bytes}>{t('studio.try.value.beginning', { size: formatBytes(value.bytes) })}</p>
          <Json text={value.cut} label={label} />
        </>
      )
    }
    const whole = withNames(value.value, files)
    if (isGroup(whole) && placesIn(whole).length <= MOST_FIELDS) return <Values values={whole} fields={fields} />
    if (typeof whole === 'object' && whole !== null) return <Json text={JSON.stringify(whole, null, 2)} label={label} />
    return <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{valueWords(t, whole, undefined)}</p>
  }
  return (
    <div className="flex min-w-0 flex-col gap-1" data-try-value={name}>
      <p className="text-label-sm font-medium text-secondary">{label}</p>
      {show()}
    </div>
  )
}
