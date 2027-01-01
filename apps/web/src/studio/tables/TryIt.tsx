/**
 * What the table on the page decides (STU-9), also before it is saved: for values that somebody types, and for the settled cases of a test
 * set (docs/agents/test-sets.md). The rows that decide are marked in the table.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { Json } from '@nexgile/agent-spec/expr'
import { givesList, type ObjectData } from '@nexgile/agent-spec/schema'
import { choiceOf, sameChoice, sidesOf, type RuleResult, type TableDraft } from '@nexgile/agent-spec/tables'
import type { StudioTestCase, StudioTestSet } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { FieldMissing, FOCUS, LINK, MoreButton, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { FIELD, LABEL, ValueField } from '../tests/parts'
import { queryOf } from '../tests/place'
import { useCases } from '../tests/use-cases'
import { useKept } from '../tests/use-kept'
import { decisionWords, valueWords, type Field } from '../tests/values'
import type { TableQuestion, TriedCase } from './checking'
import { givesIn, outputWords, resultWords, rowGives, type Gives } from './result-words'
import type { TableRule } from './rule-file'
import { numbersOf, rowWords, type RowNumbers } from './table-words'
import { caseOf, isSameDecision } from './tries'
import { useTableAnswer } from './use-table-answer'
import { shownIn, variantIn, type Part } from './variants/edits'
import { choicesOf, partWords } from './variants/words'

export interface TryItProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** The version of the project: after a new one the sets are read again. */
  version: number
  rule: TableRule
  /** The whole table, with its variants. */
  draft: TableDraft
  /** The variant that is shown beside. A case that somebody types begins with a value of it. */
  part?: Part
  /** The rows that decide what the person looks at, and the variant that they are of. */
  onDecided(rows: ReadonlySet<string>, part: Part): void
  onShow(row: string, part: Part): void
  /** It stands below the table, and not beside it. */
  isWide?: boolean
}

const NO_CASES: readonly TriedCase[] = []
const NO_ROWS: ReadonlySet<string> = new Set()

export function TryIt({ client, params, version, rule, draft, part = null, onDecided, onShow, isWide = false }: TryItProps) {
  const { t } = useTranslation()
  const id = useId()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project is a reason to ask again
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.get', { params }, { signal }), [client, params, version])
  const answer = useKept(ask)
  const tests = answer.value
  const sets = (tests?.sets ?? []).filter(({ tests: of }) => of.kind === 'rule' && of.id === rule.id)
  const [chosen, setChosen] = useState('')
  const set = sets.find((one) => one.id === chosen)
  const { columns, fits, whole } = draft
  const asked = useMemo(() => {
    const { input, output } = sidesOf(rule, { fits, ...(columns && { columns }), ...(whole && { whole }) })
    return { fields: { shape: input, input: fieldPlaces(input) }, gives: givesIn(output, fits) }
  }, [rule, columns, fits, whole])
  const shared = { rule, draft, part, ...asked, onDecided, onShow, isWide }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {!tests && <FieldMissing answer={answer} label={t('studio.tables.try.from')} />}
      {sets.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-from`} className={LABEL}>{t('studio.tables.try.from')}</label>
          <select id={`${id}-from`} value={set ? chosen : ''} onChange={(event) => { setChosen(event.target.value); onDecided(NO_ROWS, null) }} className={`${FIELD} h-9 w-full ${isWide ? 'max-w-md' : ''}`} data-try-from="">
            <option value="">{t('studio.tables.try.typed')}</option>
            {sets.map(({ id: one, title }) => <option key={one} value={one}>{title}</option>)}
          </select>
        </div>
      )}
      {set ? <Settled key={set.id} {...shared} client={client} params={params} set={set} /> : <Typed {...shared} />}
    </div>
  )
}

interface Shared extends Pick<TryItProps, 'rule' | 'draft' | 'onDecided' | 'onShow' | 'isWide'> {
  part: Part
  fields: { shape: ObjectData; input: readonly Field[] }
  gives: Gives
}

/** The same question as long as the table and the cases are the same. */
const useQuestion = (rule: TableRule, draft: TableDraft, cases: readonly TriedCase[]): TableQuestion | null => useMemo(() => (cases.length === 0 ? null : { rule, draft, cases }), [rule, draft, cases])

/** The rows that decide: one of them, or each that has a part in the result. */
const rowsOf = (result: RuleResult | undefined): string[] => (!result?.ok ? [] : result.row !== undefined ? [result.row] : (result.rows ?? []).map(({ row }) => row))
/** The same set as long as the same rows decide, so that the page does not draw the table again. */
function useDecided(rows: readonly string[], part: Part, onDecided: TryItProps['onDecided']): void {
  const words = rows.join(' ')
  useEffect(() => onDecided(words === '' ? NO_ROWS : new Set(words.split(' ')), part), [words, part, onDecided])
  useEffect(() => () => onDecided(NO_ROWS, null), [onDecided])
}

/**
 * What stands in the field that chooses the variant when somebody looks at this part: a value of the variant, and for the basis one that no variant has, where
 * the field says its values. What leads there already stays.
 */
export function valueFor(draft: TableDraft, shape: ObjectData, part: Part, now: string): string {
  const { variants } = draft
  if (!variants) return now
  const partOf = (value: string) => variants.of.find(({ values }) => values.some((one) => sameChoice(one) === sameChoice(value)))?.id ?? null
  if (now.trim() !== '' && partOf(now) === part) return now
  return part === null ? (choicesOf(choiceOf({ input: shape }, variants.by)).find((value) => partOf(value) === null) ?? '') : (variantIn(draft, part)?.values[0] ?? '')
}

function Typed({ rule, draft, part, fields, gives, onDecided, onShow, isWide }: Shared) {
  const { t } = useTranslation()
  const id = useId()
  const by = draft.variants?.by ?? ''
  const withPart = (now: Readonly<Record<string, string>>) => (by === '' ? now : { ...now, [by]: valueFor(draft, fields.shape, part, now[by] ?? '') })
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>(() => withPart({}))
  // whoever goes to another variant tries that one, with the same values otherwise
  const [about, setAbout] = useState(`${by} ${part ?? ''}`)
  if (about !== `${by} ${part ?? ''}`) {
    setAbout(`${by} ${part ?? ''}`)
    setTyped(withPart(typed))
  }
  const { input, wrong } = useMemo(() => caseOf(fields.shape, fields.input, typed), [fields, typed])
  // the variant alone is no case yet, where the table asks for more
  const isAsked = fields.input.some(({ id: name }) => (name !== by || fields.input.length === 1) && (typed[name] ?? '').trim() !== '')
  const cases = useMemo(() => (isAsked && wrong.size === 0 ? [{ input: input as Json, at: new Date(serverNow()).toISOString() }] : NO_CASES), [isAsked, input, wrong])
  const question = useQuestion(rule, draft, cases)
  const answered = useTableAnswer(question)
  const result = question ? answered?.answer.results?.[0] : undefined
  const rows = rowsOf(result)
  const decidedBy = result?.variant ?? null
  useDecided(rows, decidedBy, onDecided)
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); if (rows[0] !== undefined) onShow(rows[0], decidedBy) }} className="flex min-w-0 flex-col gap-3" data-try="typed">
      <div className={isWide ? 'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] items-end gap-3' : 'contents'}>{fields.input.map((field) => <ValueField key={field.id} id={`${id}-${field.id}`} field={field} label={field.title} value={typed[field.id] ?? ''} isWrong={wrong.has(field.id)} onChange={(value) => setTyped({ ...typed, [field.id]: value })} />)}</div>
      <div role="status" className="min-w-0 empty:sr-only">
        {question && answered && (answered.answer.results
          ? <Decision result={result} basis={question ? answered.answer.basis?.[0] : undefined} gives={gives} draft={draft} onShow={(row) => onShow(row, decidedBy)} />
          : <p data-try-broken="">{t('studio.tables.try.broken')}</p>)}
      </div>
    </form>
  )
}

/** What the table says about one case. */
export function Decision({ result, basis, gives, draft, onShow }: { result: RuleResult | undefined; /** What the basis alone says, of a table with variants. */ basis?: RuleResult; gives: Gives; draft: TableDraft; onShow(row: string): void }) {
  const { t } = useTranslation()
  if (!result) return null
  const by = result.variant
  const numbers = numbersOf(shownIn(draft, by ?? null).rows)
  const words = result.ok || result.code !== 'no_variant' ? resultWords(t, numbers, result, gives) : t('studio.tables.variants.refuses')
  const decision = <OneDecision result={result} words={words} gives={gives} numbers={numbers} onShow={onShow} />
  if (by === undefined) return decision
  const isSame = basis?.ok === true && result.ok && JSON.stringify(basis.output) === JSON.stringify(result.output)
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-try-variant={by ?? 'basis'}>
      {decision}
      <p dir="auto" className="text-secondary wrap-anywhere">{by === null ? t('studio.tables.variants.try.basis') : t('studio.tables.variants.try.variant', { variant: partWords(t, draft, by) })}</p>
      {by !== null && basis && <p dir="auto" className="text-secondary wrap-anywhere" data-try-in-basis={isSame ? 'same' : 'other'}>{isSame ? t('studio.tables.variants.try.sameInBasis') : t('studio.tables.variants.try.inBasis', { words: resultWords(t, numbersOf(draft.rows), basis, gives) })}</p>}
    </div>
  )
}

function OneDecision({ result, words, gives, numbers, onShow }: { result: RuleResult; words: string; gives: Gives; numbers: RowNumbers; onShow(row: string): void }) {
  const { t } = useTranslation()
  if (!result.ok) return <p dir="auto" className="font-medium text-destructive wrap-anywhere" data-try-refused={result.code}>{words}</p>
  const { row } = result
  if (row === undefined) return <Together result={result} words={words} gives={gives} numbers={numbers} onShow={onShow} />
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 rounded-md bg-fill-selected p-2" data-try-decided={row}>
      <p dir="auto" className="font-medium wrap-anywhere">{words}</p>
      <button type="button" onClick={() => onShow(row)} className={`rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`} data-show-row={row}>{t('studio.tables.try.show')}</button>
    </div>
  )
}

/** Every row that has a part in the result, each with what it gives, and what comes out of them. */
function Together({ result, words, gives, numbers, onShow }: { result: Extract<RuleResult, { ok: true }>; words: string; gives: Gives; numbers: RowNumbers; onShow(row: string): void }) {
  const { t } = useTranslation()
  const { fits } = gives
  const { rows = [], output } = result
  const [[name, value] = ['', null]] = Object.entries(output)
  const field = gives.whole.find(({ id }) => id === name)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md bg-fill-selected p-2" data-try-together={rows.length}>
      <p dir="auto" className="sr-only">{words}</p>
      {rows.length === 0 && <p dir="auto" aria-hidden="true" className="font-medium wrap-anywhere">{words}</p>}
      {rows.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1.5">
          <ul role="list" className="contents" data-try-rows="">
            {rows.map((one, index) => (
              <li key={one.row} className="flex min-w-0 items-center gap-1.5">
                {fits === 'sum' && index > 0 && <span aria-hidden="true">+</span>}
                <button type="button" onClick={() => onShow(one.row)} title={rowWords(t, numbers, one.row)} className={`min-w-0 rounded-md border border-border bg-raised px-2 py-1 text-start font-medium wrap-anywhere hover:border-accent ${FOCUS}`} data-try-row={one.row}>
                  <span dir="auto">{fits === 'count' ? t('studio.tables.row.number', { number: numbers.get(one.row) ?? '' }) : t('studio.tables.try.rowGives', { row: one.row === 'otherwise' ? t('studio.tables.row.otherwise') : t('studio.tables.row.number', { number: numbers.get(one.row) ?? '' }), value: rowGives(t, one, gives) })}</span>
                </button>
              </li>
            ))}
          </ul>
          {!givesList(fits) && <p dir="auto" className="flex min-w-0 items-baseline gap-1.5" data-try-result=""><span aria-hidden="true">{fits === 'sum' ? '=' : '→'}</span><strong className="font-semibold">{valueWords(t, value, field?.type)}</strong><span>{field?.title ?? name}</span></p>}
        </div>
      )}
    </div>
  )
}

const atOf = ({ day }: StudioTestCase): string => (day ? `${day}T12:00:00Z` : new Date(serverNow()).toISOString())

/** The cases of a set that are ready, each with what people decided and what the table on the page says. */
function Settled({ client, params, set, rule, draft, fields, gives, onDecided, onShow }: Shared & Pick<TryItProps, 'client' | 'params'> & { set: StudioTestSet }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { cases, more, error, reading, next, again } = useCases(client, params, set.id, 'ready', '', 0)
  const [open, setOpen] = useState<string | null>(null)
  const tried = useMemo(() => (cases ?? []).map((one): TriedCase => ({ input: one.input as Json, at: atOf(one) })), [cases])
  const question = useQuestion(rule, draft, tried)
  const answered = useTableAnswer(question)
  const { results = null } = answered?.answer ?? {}
  // while more cases are read, an answer about fewer of them is still right for these
  const isBroken = answered !== null && results === null
  const numbersFor = useMemo(() => {
    const known = new Map<Part, RowNumbers>()
    return (by: Part) => { const numbers = known.get(by) ?? numbersOf(shownIn(draft, by).rows); known.set(by, numbers); return numbers }
  }, [draft])
  const judged = (cases ?? []).flatMap((one, index) => {
    const result = results?.[index]
    return result ? [{ one, result, isRight: one.right !== null && result.ok && isSameDecision(one.right, result.output) }] : []
  })
  const differ = judged.filter(({ isRight }) => !isRight).length
  const opened = judged.find(({ one }) => one.id === open)?.result
  useDecided(rowsOf(opened), opened?.variant ?? null, onDecided)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-try="settled">
      {error !== null && <Problem error={error} onRetry={again} />}
      {cases?.length === 0 && <p className="text-secondary">{t('studio.tables.try.noCases')}</p>}
      {set.cases.open > 0 && <p data-try-open={set.cases.open}><ShellLink href={studioProjectPath(org.slug, params.projectId, 'tests', queryOf({ set: set.id, list: 'open' }))} className={LINK}>{t('studio.tables.try.open', { count: set.cases.open })}</ShellLink></p>}
      {isBroken && <p data-try-broken="">{t('studio.tables.try.broken')}</p>}
      <SaidHere>{judged.length > 0 && <p className="font-medium" data-try-differ={differ}>{differ === 0 ? t('studio.tables.try.allRight', { count: judged.length }) : t('studio.tables.try.differ', { count: differ, all: judged.length })}</p>}</SaidHere>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5">
        {judged.map(({ one, result, isRight }) => (
          <li key={one.id}>
            <button
              type="button" aria-pressed={open === one.id} onClick={() => { setOpen(one.id); const [row] = rowsOf(result); if (row !== undefined) onShow(row, result.variant ?? null) }}
              className={`flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-start wrap-anywhere hover:bg-fill-hover ${FOCUS} ${open === one.id ? 'border-accent bg-fill-selected' : 'border-border'}`}
              data-tried-case={one.id} data-tried-row={rowsOf(result).join(' ')} data-tried-right={isRight}
            >
              <span dir="auto">{decisionWords(t, one.input, fields.input)}</span>
              <span dir="auto" className={isRight ? 'text-secondary' : 'font-medium text-destructive'}>
                {result.variant != null && `${t('studio.tables.variants.try.of', { variant: partWords(t, draft, result.variant) })} `}{resultWords(t, numbersFor(result.variant ?? null), result, gives)}
              </span>
              {!isRight && one.right && <span dir="auto">{t('studio.tables.try.people', { decision: outputWords(t, one.right, gives) })}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more && <MoreButton onMore={next} reading={reading} className="self-start" data-more-cases="">{t('studio.tables.try.more')}</MoreButton>}
    </div>
  )
}
