/** The runs of a set in the order in which they were drawn: which became a test, which is a double of another one, and why of the others nothing came. */
import { useId } from 'react'
import { caseInWords } from '../../runs/name.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type CaseSet, type RunInSet, whyNotText } from './words.ts'

const STATES = ['made', 'double', 'cannot', 'left_out'] as const satisfies ReadonlyArray<RunInSet['state']>
const SAYS = ['corrected', 'confirmed', 'wrong', 'taken_back', 'open'] as const satisfies ReadonlyArray<NonNullable<RunInSet['says']>>
const ON_A_PAGE = 50
const isOneOf = <T extends string>(all: readonly T[], one: string | null): one is T => (all as readonly (string | null)[]).includes(one)

interface SetRunsProps {
  area: string
  set: CaseSet
  /** `state`, `says` and `after` of the address. */
  asked: URLSearchParams
  /** The test that stands open above. */
  open: string | null
  pathOf(more: Readonly<Record<string, string>>): string
}

export function SetRuns({ area, set, asked, open, pathOf }: SetRunsProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const id = useId()
  const state = isOneOf(STATES, asked.get('state')) ? (asked.get('state') as (typeof STATES)[number]) : null
  const says = isOneOf(SAYS, asked.get('says')) ? (asked.get('says') as (typeof SAYS)[number]) : null
  const after = /^\d{1,3}$/.test(asked.get('after') ?? '') ? asked.get('after')! : null
  const known = useAnswer('case_sets.runs', { params: { area, set: set.id }, query: { ...(state && { state }), ...(says && { says }), ...(after && { after: Number(after) }) } }, { every: 30_000 })
  const { data } = known
  const runs = data?.runs ?? []
  const kept = { ...(state && { state }), ...(says && { says }) }
  /** The test that stands open above does not close because somebody turns a page down here. */
  const beside: Readonly<Record<string, string>> = open === null ? {} : { test: open }
  const nothing = t(after !== null ? 'shell.list.emptyPage' : 'caseSets.runs.none')
  const isOneWorkflow = new Set(runs.flatMap(({ workflow }) => workflow ?? [])).size < 2
  return (
    <section aria-labelledby={id} data-set-runs className="min-w-0">
      <h2 id={id} tabIndex={-1} className="mb-2 text-label-lg font-semibold">{t('caseSets.runs')}</h2>
      <ListForm values={{ state: state ?? '', says: says ?? '' }} from={after ?? ''} found={data ? { count: runs.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(values) => address.go(pathOf({ ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')), ...beside }))}>
        <ListField label={t('caseSets.runs.state')} className="min-w-0 basis-56 max-sm:basis-full">
          <select name="state" defaultValue={state ?? ''} className={FIELD}>
            <option value="">{t('caseSets.runs.all', { count: set.runs })}</option>
            {STATES.map((one) => <option key={one} value={one}>{t('caseTests.state.count', { state: t(`caseSets.became.${one}`), count: set.counts[one] })}</option>)}
          </select>
        </ListField>
        <ListField label={t('caseSets.runs.says')} className="min-w-0 basis-56 max-sm:basis-full">
          <select name="says" defaultValue={says ?? ''} className={FIELD}>
            <option value="">{t('caseSets.runs.says.all')}</option>
            {SAYS.map((one) => <option key={one} value={one}>{t('caseTests.state.count', { state: t(`caseSets.says.${one}`), count: set.says[one] })}</option>)}
          </select>
        </ListField>
      </ListForm>
      <KnownPart known={known} isSecond>
        {data && (runs.length === 0 ? <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{nothing}</p> : (
          <Table label={t('caseSets.runs')} columns={[{ id: 'run', name: t('caseSets.column.run'), className: 'w-1/4' }, { id: 'became', name: t('caseSets.column.became'), className: 'w-3/10' }, { id: 'result', name: t('caseSets.column.result'), className: 'w-1/6' }, { id: 'says', name: t('caseSets.column.says') }]}>
            {runs.map((run) => {
              const name = visible(caseInWords(t, run, false))
              return (
                <Row key={run.run} data-run={run.run} data-state={run.state} isOpen={run.test !== null && run.test === open}>
                  <RowName>
                    <Link to={areaPath(area, 'runs', run.run)} className="font-medium underline underline-offset-2"><bdi>{name}</bdi></Link>
                    {(!isOneWorkflow || run.version !== null) && <span className="block text-secondary">{[...(isOneWorkflow || run.workflow === null ? [] : [visible(run.workflowTitle ?? run.workflow)]), ...(run.version === null ? [] : [visible(run.version)])].join(' · ')}</span>}
                  </RowName>
                  <Cell of="became">
                    {run.state === 'made' ? (
                      <Link to={pathOf({ ...kept, ...(after && { after }), test: run.test! })} aria-label={t('caseSets.look.at', { name })} aria-current={run.test === open ? 'true' : undefined} className="underline underline-offset-2">{t('caseSets.became.made')}</Link>
                    ) : run.state !== 'waits' && t(`caseSets.became.${run.state}`)}
                    {run.reason !== null && <span className="block text-secondary">{whyNotText(texts, run.reason)}</span>}
                    {run.sameAs !== null && <span className="block text-secondary">{t(run.state === 'double' ? 'caseSets.sameAs' : 'caseSets.otherwise')} <Link to={areaPath(area, 'runs', run.sameAs.run)} className="underline underline-offset-2"><bdi>{visible(caseInWords(t, run.sameAs, false))}</bdi></Link></span>}
                    {run.asks && <span className="block font-medium">{t(run.notes.includes('names_not_found') ? 'caseSets.asks.letters' : 'caseSets.asks')}</span>}
                  </Cell>
                  <Cell of="result">{run.result && visible(run.result)}</Cell>
                  <Cell of="says">{run.says && t(`caseSets.says.${run.says}`)}</Cell>
                </Row>
              )
            })}
          </Table>
        ))}
        <ListPages label={t('caseSets.runs.pages')} back={after === null ? null : { text: t('caseSets.runs.first'), go: () => address.go(pathOf({ ...kept, ...beside })) }} on={data?.next ? { text: t('caseSets.runs.next', { count: ON_A_PAGE }), go: () => address.go(pathOf({ ...kept, ...beside, after: String(data.next) })) } : null} />
      </KnownPart>
    </section>
  )
}
