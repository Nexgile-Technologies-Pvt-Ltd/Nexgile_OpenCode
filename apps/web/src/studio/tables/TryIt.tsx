/**
 * What the table on the page decides (STU-9), also before it is saved: for values that somebody types, and for the settled cases of a test
 * set (docs/agents/test-sets.md). The row that decides is marked in the table.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { Json } from '@nexgile/agent-spec/expr'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { sidesOf, type RuleResult, type TableDraft } from '@nexgile/agent-spec/tables'
import type { StudioTestCase, StudioTestSet } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, MoreButton, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { FIELD, LABEL, ValueField } from '../tests/parts'
import { queryOf } from '../tests/place'
import { useCases } from '../tests/use-cases'
import { useKept } from '../tests/use-kept'
import { decisionWords, type Field } from '../tests/values'
import type { TableQuestion, TriedCase } from './checking'
import type { TableRule } from './rule-file'
import { numbersOf, rowWords } from './table-words'
import { caseOf, isSameDecision } from './tries'
import { useTableAnswer } from './use-table-answer'

export interface TryItProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** The version of the project: after a new one the sets are read again. */
  version: number
  rule: TableRule
  draft: TableDraft
  /** The row that decides what the person looks at, or null. */
  onDecided(row: string | null): void
  onShow(row: string): void
}

const NO_CASES: readonly TriedCase[] = []

export function TryIt({ client, params, version, rule, draft, onDecided, onShow }: TryItProps) {
  const { t } = useTranslation()
  const id = useId()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project is a reason to ask again
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.get', { params }, { signal }), [client, params, version])
  const { value: tests } = useKept(ask)
  const sets = (tests?.sets ?? []).filter(({ tests: of }) => of.kind === 'rule' && of.id === rule.id)
  const [chosen, setChosen] = useState('')
  const set = sets.find((one) => one.id === chosen)
  const { columns } = draft
  const fields = useMemo(() => {
    const { input, output } = sidesOf(rule, { columns })
    return { shape: input, input: fieldPlaces(input), decision: fieldPlaces(output) }
  }, [rule, columns])
  const shared = { rule, draft, fields, onDecided, onShow }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {sets.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-from`} className={LABEL}>{t('studio.tables.try.from')}</label>
          <select id={`${id}-from`} value={set ? chosen : ''} onChange={(event) => { setChosen(event.target.value); onDecided(null) }} className={`${FIELD} h-9 w-full`} data-try-from="">
            <option value="">{t('studio.tables.try.typed')}</option>
            {sets.map(({ id: one, title }) => <option key={one} value={one}>{title}</option>)}
          </select>
        </div>
      )}
      {set ? <Settled key={set.id} {...shared} client={client} params={params} set={set} /> : <Typed {...shared} />}
    </div>
  )
}

interface Shared extends Pick<TryItProps, 'rule' | 'draft' | 'onDecided' | 'onShow'> {
  fields: { shape: ObjectData; input: readonly Field[]; decision: readonly Field[] }
}

/** The same question as long as the table and the cases are the same. */
const useQuestion = (rule: TableRule, draft: TableDraft, cases: readonly TriedCase[]): TableQuestion | null => useMemo(() => (cases.length === 0 ? null : { rule, draft, cases }), [rule, draft, cases])

const rowOf = (result: RuleResult | undefined): string | null => (result?.ok ? (result.row ?? null) : null)

function Typed({ rule, draft, fields, onDecided, onShow }: Shared) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const { input, wrong } = useMemo(() => caseOf(fields.shape, fields.input, typed), [fields, typed])
  const isAsked = Object.values(typed).some((text) => text.trim() !== '')
  const cases = useMemo(() => (isAsked && wrong.size === 0 ? [{ input: input as Json, at: new Date().toISOString() }] : NO_CASES), [isAsked, input, wrong])
  const question = useQuestion(rule, draft, cases)
  const answered = useTableAnswer(question)
  const result = question ? answered?.answer.results?.[0] : undefined
  const row = rowOf(result)
  useEffect(() => onDecided(row), [row, onDecided])
  useEffect(() => () => onDecided(null), [onDecided])
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); if (row !== null) onShow(row) }} className="flex min-w-0 flex-col gap-3" data-try="typed">
      {fields.input.map((field) => <ValueField key={field.id} id={`${id}-${field.id}`} field={field} label={field.title} value={typed[field.id] ?? ''} isWrong={wrong.has(field.id)} onChange={(value) => setTyped({ ...typed, [field.id]: value })} />)}
      <div role="status" className="min-w-0 empty:sr-only">
        {question && answered && (answered.answer.results
          ? <Decision result={result} fields={fields.decision} draft={draft} onShow={onShow} />
          : <p data-try-broken="">{t('studio.tables.try.broken')}</p>)}
      </div>
    </form>
  )
}

function Decision({ result, fields, draft, onShow }: { result: RuleResult | undefined; fields: readonly Field[]; draft: TableDraft; onShow(row: string): void }) {
  const { t } = useTranslation()
  if (!result) return null
  const numbers = numbersOf(draft.rows)
  if (!result.ok) {
    const { rows = [] } = result
    const words = result.code === 'no_row' ? t('studio.tables.try.noRow') : result.code === 'several_rows' ? t('studio.tables.try.severalRows', { rows: rows.map((id) => rowWords(t, numbers, id)).join(', ') }) : result.message
    return <p dir="auto" className="font-medium text-destructive wrap-anywhere" data-try-refused={result.code}>{words}</p>
  }
  const { row, output } = result
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 rounded-md bg-fill-selected p-2" data-try-decided={row}>
      <p dir="auto" className="font-medium wrap-anywhere">{t('studio.tables.try.decides', { row: rowWords(t, numbers, row!), decision: decisionWords(t, output, fields) })}</p>
      <button type="button" onClick={() => onShow(row!)} className={`rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`} data-show-row={row}>{t('studio.tables.try.show')}</button>
    </div>
  )
}

const atOf = ({ day }: StudioTestCase): string => (day ? `${day}T12:00:00Z` : new Date().toISOString())

/** The cases of a set that are ready, each with what people decided and what the table on the page says. */
function Settled({ client, params, set, rule, draft, fields, onDecided, onShow }: Shared & Pick<TryItProps, 'client' | 'params'> & { set: StudioTestSet }) {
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
  const numbers = numbersOf(draft.rows)
  const judged = (cases ?? []).flatMap((one, index) => {
    const result = results?.[index]
    return result ? [{ one, result, isRight: one.right !== null && result.ok && isSameDecision(one.right, result.output) }] : []
  })
  const differ = judged.filter(({ isRight }) => !isRight).length
  const openRow = rowOf(judged.find(({ one }) => one.id === open)?.result)
  useEffect(() => onDecided(openRow), [openRow, onDecided])
  useEffect(() => () => onDecided(null), [onDecided])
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
              type="button" aria-pressed={open === one.id} onClick={() => { setOpen(one.id); const row = rowOf(result); if (row !== null) onShow(row) }}
              className={`flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-start wrap-anywhere hover:bg-fill-hover ${FOCUS} ${open === one.id ? 'border-accent bg-fill-selected' : 'border-border'}`}
              data-tried-case={one.id} data-tried-row={rowOf(result) ?? ''} data-tried-right={isRight}
            >
              <span dir="auto">{decisionWords(t, one.input, fields.input)}</span>
              <span dir="auto" className={isRight ? 'text-secondary' : 'font-medium text-destructive'}>
                {result.ok ? t('studio.tables.try.decides', { row: rowWords(t, numbers, result.row!), decision: decisionWords(t, result.output, fields.decision) }) : result.code === 'no_row' ? t('studio.tables.try.noRow') : result.message}
              </span>
              {!isRight && one.right && <span dir="auto">{t('studio.tables.try.people', { decision: decisionWords(t, one.right, fields.decision) })}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more && <MoreButton onMore={next} reading={reading} className="self-start" data-more-cases="">{t('studio.tables.try.more')}</MoreButton>}
    </div>
  )
}
