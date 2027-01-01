/** What a database answered to a question of an agent (#2007): a chart, the lines, the file, and how it was asked (docs/agents/questions.md). */
import { type AnswerWords, cellText, HowItWasAsked, readAnswer, sizeText, SourcesAsked, type SourcesWords, type TableAnswer, TableAnswerCard, wayText } from '@nexgile/ui/figures'
import { useMemo } from 'react'
import { type TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import { activeLanguage, formatDateTime, formatList, formatNumber } from '../../format'
import { spreadsheetSeparator } from '../../specs/spreadsheet'
import { ranWords } from './words'

const wordsOf = (t: TFunction, language: string): AnswerWords => ({
  language, yes: t('studio.try.table.yes'), no: t('studio.try.table.no'), nothing: t('studio.try.table.empty'), text: written,
  week: (week, year) => t('studio.try.table.week', { week, year }), quarter: (quarter) => t('studio.try.table.quarter', { quarter }), figure: (title, count) => t('studio.try.table.figure', { title, count }),
  table: t('studio.try.table.table'), chart: t('studio.try.table.chart'), csv: t('studio.try.table.csv'), noLine: t('studio.try.table.noLine'),
  unit: (title, unit) => t('studio.try.table.unit', { title, unit }), firstOf: (shown, all) => t('studio.try.table.firstOf', { shown, all }), all: (count) => t('studio.try.table.all', { count }),
  more: (count) => t('studio.try.table.more', { count }),
})

const sourcesWords = (t: TFunction, language: string): SourcesWords => ({
  language, source: t('studio.try.table.how.sources.source'), askedFor: t('studio.try.table.how.sources.askedFor'), rows: t('studio.try.table.how.sources.rows'), rowsOf: (count) => t('studio.try.table.how.sources.rowsOf', { count }),
  read: t('studio.try.table.how.sources.read'), time: t('studio.try.table.how.sources.time'), statement: t('studio.try.table.how.sources.statement'), statementOf: (source) => t('studio.try.table.how.sources.statementOf', { source }),
  values: t('studio.try.table.how.values'), here: t('studio.try.table.how.sources.here'), together: t('studio.try.table.how.sources.together'), text: written, length: (ms) => ranWords(t, ms),
  ofKeys: (title, count, source) => t('studio.try.table.how.sources.ofKeys', { title, count, source }), notAsked: (title, source) => t('studio.try.table.how.sources.notAsked', { title, source }),
})

/** Whether a model writes what this read asks. */
export const asksTables = ({ reads }: Pick<PackageModel, 'reads'>, { kind, id }: Pick<TryTool, 'kind' | 'id'>): boolean => kind === 'read' && Object.hasOwn(reads, id) && 'question' in reads[id]!.call

/** The answer of such a read, when all of it is here. */
export const tableIn = (model: Pick<PackageModel, 'reads'>, tool: TryTool): TableAnswer | null => (tool.output && 'value' in tool.output && asksTables(model, tool) ? readAnswer(tool.output.value) : null)

export function TableOfTool({ tool, answer, model }: { tool: TryTool; answer: TableAnswer; model: PackageModel }) {
  const { t } = useTranslation()
  const language = activeLanguage()
  const words = useMemo(() => wordsOf(t, language), [t, language])
  const named = (ids: readonly string[], all: Readonly<Record<string, { title: string }>>): string => formatList(ids.map((id) => written(Object.hasOwn(all, id) ? all[id]!.title : id)))
  const { query } = tool
  const title = written(model.reads[tool.id]!.title)
  const about = query && [
    query.ms === null ? null : ranWords(t, query.ms), t('studio.try.table.how.lines', { count: answer.rows.length }), readWords(t, language, query),
  ].filter((part) => part !== null).join(' · ')
  return (
    <div role="group" aria-label={t('studio.try.table.answer')} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-paper p-3" data-try-table={tool.id}>
      <TableAnswerCard answer={answer} words={words} separator={spreadsheetSeparator()} fileName={query && query.numbers.length > 0 ? named(query.numbers, model.numbers) : title}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-label-sm">
          <p dir="auto" className="min-w-0 text-secondary wrap-anywhere">{query ? t('studio.try.table.from', { tables: named(query.tables, model.objects) }) : title}</p>
          {query && <span className="rounded-full bg-success-tint px-2.5 py-0.5 text-label-sm font-medium text-success">{t('studio.try.table.checked')}</span>}
        </div>
        {query?.partly && <p dir="auto" className="text-label-sm wrap-anywhere" data-only-some-rows="">{t('studio.try.table.partly', { tables: named(query.partly, model.objects) })}</p>}
      </TableAnswerCard>
      {query && (
        <HowItWasAsked
          title={t('studio.try.table.how')} about={about!} way={query.way && wayText(query.way, answer.columns, { ...words, say: (key, values) => t(`studio.try.table.way.${key}`, values) })} brief={query.brief === undefined ? undefined : written(query.brief)}
          sql={written(query.sql)} values={query.values.map((value) => written(value))} valuesLabel={t('studio.try.table.how.values')}
          {...(query.sources && { sources: <SourcesAsked label={t('studio.try.table.how.sources.label')} sources={query.sources} together={query.together ?? null} count={answer.rows.length} words={sourcesWords(t, language)} /> })}
          numbers={(query.meanings ?? []).map(({ id, about, formula, where }) => ({
            title: named([id], model.numbers), about: about === null ? null : written(about),
            formula: where === null ? t('studio.try.table.how.formula', { formula: written(formula) }) : t('studio.try.table.how.formulaWhere', { formula: written(formula), where: written(where) }),
          }))}
          facts={[...(answer.facts ?? []), ...(query.notes ?? [])].map((fact) => written(fact))} factsLabel={t('studio.try.table.how.facts')}
        >
          <p className="text-label-sm text-secondary">
            {t(query.sources ? 'studio.try.table.how.whoAcross' : 'studio.try.table.how.who')} {query.numbers.length > 0 && `${t('studio.try.table.how.numbers', { numbers: named(query.numbers, model.numbers) })} `}{query.example !== undefined && `${t('studio.try.table.how.example', { example: named([query.example], model.examples) })} `}{t('studio.try.table.how.today', { day: cellText(query.today, { kind: 'day' }, words) })}{query.at !== undefined && ` ${t('studio.try.table.how.at', { at: formatDateTime(query.at) })}`}
          </p>
        </HowItWasAsked>
      )}
    </div>
  )
}

/** `1.1 MB read of at most 500 MB`, or `1,204 documents looked at` */
function readWords(t: TFunction, language: string, { readBytes, statedBytes, most, documents }: NonNullable<TryTool['query']>): string | null {
  if (documents !== undefined) return t('studio.try.table.how.documents', { count: documents, shown: formatNumber(documents) })
  const size = readBytes ?? statedBytes
  if (size === null) return null
  const read = { size: sizeText(size, language), most: most.bytes === null ? '' : sizeText(most.bytes, language) }
  return t(readBytes === null ? 'studio.try.table.how.said' : most.bytes === null ? 'studio.try.table.how.read' : 'studio.try.table.how.readOf', read)
}
