/**
 * Asking the made-up company (PRV-5): eleven questions whose answers are known. Each answer names what it rests on, and there is none as soon as something of it
 * does not count: so whoever tries the map sees what a decision does.
 */
import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, formatList, formatMoney, numberFormat } from '../../format'
import { Notice, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { entryName } from '../../studio/ontology/entry-words'
import { StateChip } from '../Chips'
import { EXAMPLE_NAME } from '../paths'
import { type ExampleCompany, type ExampleQuestion, nameOfSource, QUESTIONS } from './lumina'
import type { Row } from './memory'

export interface ExampleAskProps {
  company: ExampleCompany
  hrefOf(tab: string, search?: string): string
  /** `?ask=turnover-november` is the question that is open. */
  search: string
}

/** Somebody reads the question in German where it is written in German too. */
const wordsOf = ({ question, de }: ExampleQuestion): { text: string; lang: string } => (de !== undefined && activeLanguage().startsWith('de') ? { text: de, lang: 'de' } : { text: question, lang: 'en' })
const entryQuery = ({ kind, content: { id } }: Row): string => new URLSearchParams({ entry: `${kind}/${id}` }).toString()

/** With the unit as people write it: `€42,483,535.19`, `79.21 %`, `11,421 customers`. */
export function valueWords(value: number, unit: string): string {
  if (unit === 'EUR') return formatMoney(Math.round(value * 100), 'EUR')
  const locale = activeLanguage()
  if (unit === '%') return numberFormat(locale, { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value / 100)
  return `${numberFormat(locale, { maximumFractionDigits: 2 }).format(value)} ${unit}`
}

export function ExampleAsk({ company, hrefOf, search }: ExampleAskProps) {
  const { t } = useTranslation()
  const wanted = new URLSearchParams(search).get('ask')
  const open = QUESTIONS.find(({ id }) => id === wanted)
  const heading = useRef<HTMLHeadingElement>(null)
  const title = useId()
  const asked = open?.id
  useEffect(() => { if (asked !== undefined) heading.current?.focus() }, [asked])
  return (
    <div className="mx-auto flex max-w-5xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 min-[56rem]:flex-row-reverse min-[56rem]:items-start" data-example-ask="">
      <div className="min-w-0 flex-1">
        {open ? <Answer key={open.id} question={open} company={company} hrefOf={hrefOf} headingRef={heading} />
          : (
            <div className="rounded-xl border border-dashed border-border p-6">
              <h2 className="text-label-lg font-semibold">{t('companyMap.example.ask.title', { company: EXAMPLE_NAME })}</h2>
              <p className="mt-1 text-label text-secondary">{t('companyMap.example.ask.text')}</p>
            </div>
          )}
      </div>
      <section aria-labelledby={title} className="min-w-0 min-[56rem]:w-96 min-[56rem]:flex-none">
        <h2 id={title} className="text-label font-semibold">{t('companyMap.example.ask.questions')}</h2>
        <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1.5">
          {QUESTIONS.map((question) => {
            const { text, lang } = wordsOf(question)
            return (
              <li key={question.id}>
                <ShellLink href={hrefOf('ask', `ask=${question.id}`)} aria-current={question === open ? 'true' : undefined} lang={lang} className="flex min-h-11 min-w-0 items-center rounded-lg border border-border bg-raised px-3 py-2 text-label outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-[current=true]:border-accent aria-[current=true]:bg-accent-tint" data-example-question={question.id}>{text}</ShellLink>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

function Answer({ question, company, hrefOf, headingRef }: { question: ExampleQuestion; company: ExampleCompany; hrefOf: ExampleAskProps['hrefOf']; headingRef: React.Ref<HTMLHeadingElement> }) {
  const { t } = useTranslation()
  const answer = company.answerTo(question)
  const { text, lang } = wordsOf(question)
  const rests = question.rests.map((key) => company.memory.rows.get(key)!)
  const main = rests[0]
  const how = main?.approved?.content.description
  const title = 'entry' in answer ? entryName({ id: answer.entry.content.id, title: String(answer.entry.content.title ?? '') }) : ''
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-raised p-5 shadow-lift-1" data-example-answer={answer.is}>
      <h2 ref={headingRef} tabIndex={-1} lang={lang} className="text-label-lg font-semibold outline-none text-pretty">{text}</h2>
      {answer.is === 'answer' && (answer.rows.length === 1 && answer.rows[0]![0] === null
        ? <p className="text-display font-semibold tabular-nums wrap-anywhere" data-example-value="">{valueWords(answer.rows[0]![1], question.unit)}</p>
        : (
          <table className="w-full max-w-md text-label" data-example-value="">
            <thead className="sr-only"><tr><th scope="col">{t('companyMap.example.ask.name')}</th><th scope="col">{t('companyMap.example.ask.value')}</th></tr></thead>
            <tbody>{answer.rows.map(([name, value]) => <tr key={name} className="border-b border-border last:border-0"><th scope="row" className="py-1.5 pe-4 text-start font-medium wrap-anywhere">{name}</th><td className="py-1.5 text-end tabular-nums">{valueWords(value, question.unit)}</td></tr>)}</tbody>
          </table>
        ))}
      {answer.is === 'none' && <Notice tone="info">{t(answer.ask ? 'companyMap.example.ask.asksBack' : 'companyMap.example.ask.none', { says: answer.says })}</Notice>}
      {'entry' in answer && (
        <div className="flex min-w-0 flex-col items-start gap-3" data-example-why="">
          <Notice tone="info">{answer.is === 'outdated' ? t('companyMap.example.ask.outdated', { name: title, reason: answer.entry.outdated ?? '' }) : t(`companyMap.example.ask.${answer.is}`, { name: title })}</Notice>
          <ShellLink href={hrefOf('entries', entryQuery(answer.entry))} className={`${SECONDARY_BUTTON_CLASS} gap-1.5`} data-example-look="">{t('companyMap.example.ask.look', { name: title })}<ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" /></ShellLink>
        </div>
      )}
      {answer.is === 'answer' && typeof how === 'string' && (
        <div><h3 className="text-label-sm font-medium text-secondary">{t('companyMap.example.ask.how')}</h3><p dir="auto" className="text-label text-pretty">{written(how)}</p></div>
      )}
      {rests.length > 0 && (
        <div>
          <h3 className="text-label-sm font-medium text-secondary">{t('companyMap.example.ask.rests')}</h3>
          <ul role="list" className="mt-1 flex min-w-0 flex-wrap gap-2">
            {rests.map((row) => (
              <li key={`${row.kind}/${row.content.id}`}>
                <ShellLink href={hrefOf('entries', entryQuery(row))} className="inline-flex min-h-8 min-w-0 items-center gap-2 rounded-lg border border-border px-2.5 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" data-example-rest={row.content.id}>
                  <span dir="auto" className="wrap-anywhere">{entryName({ id: row.content.id, title: String(row.content.title ?? '') })}</span><StateChip item={{ state: row.state }} />
                </ShellLink>
              </li>
            ))}
          </ul>
        </div>
      )}
      {answer.is === 'answer' && <p className="text-label-sm text-secondary" data-example-sources="">{t('companyMap.example.ask.sources', { sources: formatList(question.sources.map(nameOfSource)) })}</p>}
    </section>
  )
}
