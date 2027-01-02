/** The question of the page "Are we affected?" and what is known of the weakness that it is about. */
import { type FormEvent, type RefObject, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Search } from 'lucide-react'
import { PACKAGE_ANSWER_LIMITS as L, type PackageAnswer, type PackageWeakness } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { PrimaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { packagesPath } from '../asked'
import { CARD, FIELD, LINK, SeverityMark } from '../parts'
import { ofSystem, whenWithin } from './words'

/** How a question is written; the names are made up. */
const EXAMPLES = ['left-stream before 2.4.1', 'pypi:csv-tools 5.1.0', 'CVE-2026-12345'] as const
const SHOWN = 3

export function Question({ question, slug, answer, isLooking, input, onLook }: {
  question: string
  slug: string
  answer: PackageAnswer | null
  isLooking: boolean
  input: RefObject<HTMLInputElement>
  onLook(question: string): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState(question)
  // another address says another question: a link of the page, or the way back in the browser
  useEffect(() => setTyped(question), [question])
  const unclear = answer?.asked.kind === 'unclear' ? answer.asked.why : null
  const weaknesses = answer?.weaknesses ?? []
  const look = (event: FormEvent) => {
    event.preventDefault()
    const words = typed.trim().replace(/\s+/g, ' ')
    if (words === '') input.current?.focus()
    else onLook(words)
  }
  const hasExamples = question === '' || unclear !== null
  return (
    <div className={`${CARD} flex flex-col gap-2 p-4`} data-question-card="">
      <form role="search" aria-label={t('web.security.packages.title')} onSubmit={look} className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <span className="relative flex min-w-0 flex-1 basis-60">
          <label htmlFor={`${id}-question`} className="sr-only">{t('web.security.packages.question.label')}</label>
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <input
            ref={input} id={`${id}-question`} type="search" value={typed} maxLength={L.questionChars} dir="auto" spellCheck={false} autoCapitalize="off" autoCorrect="off" enterKeyHint="search"
            aria-describedby={`${id}-says`} aria-invalid={unclear ? true : undefined} onChange={({ target }) => setTyped(target.value)} className={`${FIELD} h-10 w-full ps-9 font-medium`} data-question=""
          />
        </span>
        <PrimaryButton type="submit" disabled={isLooking} className="min-h-10 flex-1 sm:flex-none" data-look="">{t('web.security.packages.question.look')}</PrimaryButton>
      </form>
      <div id={`${id}-says`} className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary empty:hidden">
        {unclear && <p role="alert" className="text-destructive" data-unclear={unclear}>{t(unclear === 'range' ? 'web.security.packages.question.rangeUnclear' : 'web.security.packages.question.nameUnclear')}</p>}
        {hasExamples && (
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-examples="">
            <span>{t('web.security.packages.question.hint')}</span>
            {EXAMPLES.map((example) => <code key={example} className="rounded-sm bg-sunken px-1.5 py-0.5 text-foreground">{example}</code>)}
          </p>
        )}
        {weaknesses.slice(0, SHOWN).map((one) => <Weakness key={one.id} weakness={one} />)}
        {weaknesses.length > SHOWN && (
          <details data-more-weaknesses={weaknesses.length - SHOWN}>
            <summary className={`${LINK} inline-flex min-h-6 cursor-pointer items-center`}>{t('web.security.packages.question.moreWeaknesses', { count: weaknesses.length - SHOWN, number: formatNumber(weaknesses.length - SHOWN) })}</summary>
            <div className="mt-1 flex min-w-0 flex-col gap-1">{weaknesses.slice(SHOWN).map((one) => <Weakness key={one.id} weakness={one} />)}</div>
          </details>
        )}
        {answer && answer.asked.kind === 'package' && !answer.asked.system && answer.systems.length > 1 && <OtherSystems question={question} slug={slug} answer={answer} />}
      </div>
    </div>
  )
}

/** "GHSA-…: version 2.4.0 sends files to a stranger. Known since 6 Jan 2027, 21:14." */
function Weakness({ weakness: { id, ids, url, severity, isMalicious, summary, publishedAt } }: { weakness: PackageWeakness }) {
  const { t } = useTranslation()
  const others = ids.filter((one) => one !== id).slice(0, 3)
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-weakness={id}>
      {severity && <SeverityMark severity={severity} />}
      <a href={url} target="_blank" rel="noreferrer" className={`${LINK} inline-flex min-h-6 items-center gap-1`}>{id}<ExternalLink aria-hidden="true" className="size-3 shrink-0" /><span className="sr-only">{t('web.security.detail.newTab')}</span></a>
      {others.length > 0 && <span>{others.join(', ')}</span>}
      {isMalicious && <span className="font-medium text-destructive" data-malicious="">{t('web.security.packages.malicious')}</span>}
      <span dir="auto" className="min-w-0 text-foreground wrap-anywhere">{written(summary)}</span>
      {publishedAt && <span>{t('web.security.packages.knownSince', { time: whenWithin(t, publishedAt) })}</span>}
    </p>
  )
}

/** Two systems can have different packages with the same name. */
function OtherSystems({ question, slug, answer: { systems } }: { question: string; slug: string; answer: PackageAnswer }) {
  const { t } = useTranslation()
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-systems={systems.join(' ')}>
      <span>{t('web.security.packages.question.systems')}</span>
      {systems.map((system) => {
        const own = ofSystem(question, system)
        return own && <ShellLink key={system} href={packagesPath(slug, own)} className={`${LINK} inline-flex min-h-6 items-center`}>{system}</ShellLink>
      })}
    </p>
  )
}
