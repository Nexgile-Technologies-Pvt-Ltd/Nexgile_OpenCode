/** What a database answered to the question of a person: a chart, the lines, the file, and how it was asked (docs/agents/questions.md). */
import { type AnswerWords, cellText, HowItWasAsked, readAnswer, sizeText, SourcesAsked, type SourcesWords, TableAnswerCard, wayText } from '@nexgile/ui/figures'
import { useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import type { Texts } from '../../i18n/index.ts'
import { lengthIn, tagOf } from '../../runs/lengths.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { momentIn } from '../../ui/time.ts'

type Query = NonNullable<Answer<'conversations.tool'>['query']>

const wordsOf = ({ t, language }: Texts): AnswerWords => ({
  language: tagOf(language), yes: t('figures.yes'), no: t('figures.no'), nothing: t('figures.empty'), text: visible,
  week: (week, year) => t('figures.week', { week, year }), quarter: (quarter) => t('figures.quarter', { quarter }), figure: (title, count) => t('figures.figure', { title, count }),
  table: t('figures.table'), chart: t('figures.chart'), csv: t('figures.csv'), noLine: t('figures.noLine'),
  unit: (title, unit) => t('figures.unit', { title, unit }), firstOf: (shown, all) => t('figures.firstOf', { shown, all }), all: (count) => t('figures.all', { count }), more: (count) => t('figures.more', { count }),
})

export function TableCard({ area, conversation, id }: { area: string; conversation: string; id: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { data, error, isLost } = useAnswer('conversations.tool', { params: { area, conversation, tool: id } })
  const words = useMemo(() => wordsOf(texts), [texts])
  const answer = useMemo(() => (data?.values === 'shown' ? readAnswer(data.data) : null), [data])
  if (error) return <ErrorNotice error={error} />
  if (!data) return <Waiting isLost={isLost} />
  const list = new Intl.ListFormat(tagOf(language), { type: 'conjunction' })
  const named = (all: Query['tables']): string => list.format(all.map(({ title }) => visible(title)))
  if (!answer) return data.values === 'shown' ? null : <p className="text-label text-secondary">{t(`chat.tool.values.${data.values}`)}</p>
  const { query } = data
  return (
    <div role="group" aria-label={t('figures.answer')} className="min-w-0 space-y-3 rounded-2xl border border-subtle bg-paper p-4">
      <TableAnswerCard answer={answer} words={words} separator={separatorFor(language)} fileName={`${query?.numbers.map(({ title }) => title).join(', ') || data.title} ${data.at.slice(0, 10)}`}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-label">
          <p className="min-w-0 break-words text-secondary">{query ? t('figures.from', { tables: named(query.tables) }) : visible(data.title)}</p>
          {query && <Pill tone="good">{t('figures.checked')}</Pill>}
        </div>
        {query?.partly && <p className="break-words text-label" data-only-some-rows="">{t('figures.partly', { tables: named(query.partly) })}</p>}
      </TableAnswerCard>
      {query && (
        <HowItWasAsked
          title={t('figures.how')}
          about={aboutOf(texts, query, answer.rows.length)}
          way={query.way && wayText(query.way, answer.columns, { ...words, say: (key, values) => t(`figures.way.${key}`, values) })}
          brief={query.brief && visible(query.brief)}
          sql={visible(query.sql)}
          values={query.values.map(visible)}
          valuesLabel={t('figures.how.values')}
          {...(query.sources && { sources: <SourcesAsked label={t('figures.how.sources.label')} sources={query.sources} together={query.together ?? null} count={answer.rows.length} words={sourcesWords(texts)} /> })}
          numbers={query.numbers.map(({ title, about, formula, where }) => ({
            title: visible(title), about: about === null ? null : visible(about),
            formula: formula === null ? null : where === null ? t('figures.how.formula', { formula: visible(formula) }) : t('figures.how.formulaWhere', { formula: visible(formula), where: visible(where) }),
          }))}
          facts={[...(answer.facts ?? []), ...query.notes].map(visible)}
          factsLabel={t('figures.how.facts')}
        >
          <p className="text-label text-secondary">
            {t(query.sources ? 'figures.how.whoAcross' : 'figures.how.who')} {query.numbers.length > 0 && `${t('figures.how.numbers', { numbers: named(query.numbers) })} `}{query.example && `${t('figures.how.example', { example: visible(query.example.title) })} `}{t('figures.how.today', { day: cellText(query.today, { kind: 'day' }, words) })} {t('figures.how.at', { at: momentIn(language, Date.parse(data.at)) })}
          </p>
        </HowItWasAsked>
      )}
    </div>
  )
}

const sourcesWords = ({ t, language }: Texts): SourcesWords => ({
  language: tagOf(language), source: t('figures.how.sources.source'), askedFor: t('figures.how.sources.askedFor'), rows: t('figures.how.sources.rows'), rowsOf: (count) => t('figures.how.sources.rowsOf', { count }),
  read: t('figures.how.sources.read'), time: t('figures.how.sources.time'), statement: t('figures.how.sources.statement'), statementOf: (source) => t('figures.how.sources.statementOf', { source }), values: t('figures.how.values'),
  here: t('figures.how.sources.here'), together: t('figures.how.sources.together'), text: visible, length: (ms) => lengthIn(language, ms),
  ofKeys: (title, count, source) => t('figures.how.sources.ofKeys', { title, count, source }), notAsked: (title, source) => t('figures.how.sources.notAsked', { title, source }),
})

/** `0.4 s · 24 lines · 1.1 MB read of at most 500 MB`, or `1,204 documents looked at` */
function aboutOf({ t, language }: Texts, { ms, readBytes, statedBytes, most, documents }: Query, count: number): string {
  const looked = documents === undefined ? null : t('figures.how.documents', { count: documents, shown: new Intl.NumberFormat(tagOf(language)).format(documents) })
  const [size, isSaid] = [readBytes ?? statedBytes, readBytes === null]
  const read = size === null ? null : { size: sizeText(size, tagOf(language)), most: most.bytes === null ? '' : sizeText(most.bytes, tagOf(language)) }
  return [ms === null ? null : lengthIn(language, ms), t('figures.how.lines', { count }), looked ?? (read && t(isSaid ? 'figures.how.said' : most.bytes === null ? 'figures.how.read' : 'figures.how.readOf', read))].filter((part) => part !== null).join(' · ')
}
