/** What people asked, what is due first in front. The address has the search in it. */
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn } from '../../ui/time.ts'
import { classOf } from '../../ui/Button.tsx'
import { type Asked, askedOf, pathToRequest, pathToRequests } from '../asked.ts'
import { pathToNoes } from '../said-no.ts'
import { type Kind, KINDS, lawNames, type ListedRequest, whoIn } from '../words.ts'
import { MayHaveAsked } from './MayHaveAsked.tsx'

export const mayNote = ({ roles }: Pick<AreaOfMe, 'roles'>): boolean => roles.includes('operator')

export function RequestList({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const { state, what, search, after } = asked
  const known = useAnswer('person_requests.list', { params: { area: area.id }, query: { state, ...(what && { what }), ...(search && { search }), ...(after && { after }) } })
  const { data } = known
  const go = (to: Partial<Asked>): void => address.go(pathToRequests(area.id, { ...asked, after: '', ...to }))
  const number = (of: number): string => new Intl.NumberFormat(language).format(of)
  const nothing = nothingOn(t, after, t(search || what ? 'requests.nothing' : state === 'over' ? 'requests.empty.over' : 'requests.empty'))
  return (
    <Page title={t('requests.title')} actions={mayNote(area) ? <Link to={areaPath(area.id, 'requests', 'new')} className={classOf('main')}>{t('requests.new')}</Link> : undefined}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('requests.explained')} <Link to={pathToNoes(area.id)} className="underline underline-offset-2">{t('requests.agents.title')}</Link></p>
      <KnownPart known={known}>
        {data && data.counts.late > 0 && (
          <div className="mb-4 max-w-4xl">
            <Notice kind="bad" title={t('requests.late.some', { count: data.counts.late, number: number(data.counts.late) })} data-late={String(data.counts.late)} />
          </div>
        )}
      </KnownPart>
      {state === 'open' && !search && !what && !after && <MayHaveAsked area={area} />}
      <div className="mb-4">
        <Segments<Asked['state']>
          label={t('requests.which')} field="state" chosen={state} onChoose={(to) => go({ state: to })}
          options={(['open', 'over'] as const).map((id) => ({ id, name: data ? t(`requests.which.${id}.count`, { number: number(data.counts[id]) }) : t(`requests.which.${id}`) }))}
        />
      </div>
      <ListForm values={{ search, what }} from={after} found={data ? { count: data.requests.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(to) => go({ search: to.search ?? '', what: to.what as Kind | '' })}>
        <ListField label={t(state === 'over' ? 'requests.search.over' : 'requests.search')} className="min-w-0 flex-1 basis-64">
          <input name="search" type="search" maxLength={200} className={FIELD} />
        </ListField>
        <ListField label={t('requests.what')} className="min-w-0 basis-56 max-sm:basis-full">
          <select name="what" className={FIELD}>
            <option value="">{t('requests.what.all')}</option>
            {KINDS.map((one) => <option key={one} value={one}>{t(`requests.what.${one}`)}</option>)}
          </select>
        </ListField>
      </ListForm>
      <KnownPart known={known} isSecond>
        {data?.requests.length === 0 && <Notice>{nothing}</Notice>}
        {data && data.requests.length > 0 && (
          <div className="max-w-5xl">
            <Table
              label={t('requests.title')} look="few"
              columns={[{ id: 'request', name: t('requests.column.request'), className: 'w-[38%]' }, { id: 'came', name: t('requests.came') }, { id: 'due', name: t(state === 'over' ? 'requests.done' : 'requests.due') }, { id: 'state', name: t('requests.state') }]}
            >
              {data.requests.map((one) => (
                <Row key={one.number} data-request={String(one.number)} data-late={one.isLate ? '' : undefined}>
                  <RowName>
                    <Link to={pathToRequest(area.id, one.number)} className="font-medium underline-offset-2 hover:underline">
                      <bdi>{one.who ? t('requests.name', { what: t(`requests.what.${one.what}`), who: whoIn(t, one) }) : t('requests.name.over', { what: t(`requests.what.${one.what}`), number: String(one.number) })}</bdi>
                    </Link>
                    <span className="block text-secondary">{t('requests.number', { number: String(one.number) })} · {lawNames(t, one.laws)}</span>
                  </RowName>
                  <Cell of="came">{dayIn(language, one.came)}</Cell>
                  <Cell of="due">{state === 'over' ? one.done && dayIn(language, one.done) : dayIn(language, one.due)}</Cell>
                  <Cell of="state"><RequestState request={one} /></Cell>
                </Row>
              ))}
            </Table>
          </div>
        )}
        {data && (
          <ListPages
            label={t('requests.pages')}
            back={after ? { text: t('requests.toBegin'), go: () => go({}) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ after: data.next! }) }}
          />
        )}
      </KnownPart>
    </Page>
  )
}

/** Where it stands, in a word or two. */
export function RequestState({ request: { state, isLate, answer, needsProof, proof, work } }: { request: Pick<ListedRequest, 'state' | 'isLate' | 'answer' | 'needsProof' | 'proof' | 'work'> }) {
  const { t } = useTexts()
  const words = state !== 'open' ? t(state === 'over' ? `requests.answer.${answer!}` : 'requests.state.waits') : needsProof && !proof ? t('requests.state.proof') : work === 'look' ? t('requests.state.looks') : work === 'delete' ? t('requests.state.deletes') : t('requests.state.decide')
  return (
    <span className="inline-flex max-w-full flex-wrap gap-1.5">
      {isLate && <Pill tone="bad">{t('requests.late')}</Pill>}
      <Pill tone={state === 'over' && answer === 'done' ? 'good' : state === 'over' ? 'none' : 'info'}>{words}</Pill>
    </span>
  )
}
