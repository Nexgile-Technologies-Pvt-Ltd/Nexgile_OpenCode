/** Who has said no to what agents do with them. No line says who it is: whoever has an address or a number looks whether it stands there. */
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { classOf } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { pathToRequest, pathToRequests } from '../asked.ts'
import { type ListedNo, markNames, NO_TO, type NoAsked, noAskedOf, type NoTo, pathToNewNo, pathToNoes } from '../said-no.ts'
import { mayNote } from './RequestList.tsx'

export function NoList({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = noAskedOf(address.query())
  const { state, what, search, after } = asked
  const known = useAnswer('said_no.list', { params: { area: area.id }, query: { state, ...(what && { what }), ...(search && { search }), ...(after && { after: Number(after) }) } })
  const { data } = known
  const go = (to: Partial<NoAsked>): void => address.go(pathToNoes(area.id, { ...asked, after: '', ...to }))
  const number = (of: number): string => new Intl.NumberFormat(language).format(of)
  const nothing = nothingOn(t, after, t(search ? 'requests.agents.nobody' : what ? 'requests.agents.nothing' : state === 'over' ? 'requests.agents.empty.over' : 'requests.agents.empty'))
  return (
    <Page
      title={t('requests.agents.title')} above={<Link to={pathToRequests(area.id)} className="mb-3 inline-block text-label underline underline-offset-2">{t('requests.title')}</Link>}
      actions={mayNote(area) ? <Link to={pathToNewNo(area.id)} className={classOf('main')}>{t('requests.agents.add')}</Link> : undefined}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('requests.agents.explained')}</p>
      <div className="mb-4">
        <Segments<NoAsked['state']>
          label={t('requests.agents.which')} field="state" chosen={state} onChoose={(to) => go({ state: to })}
          options={(['open', 'over'] as const).map((id) => ({ id, name: data ? t(`requests.agents.which.${id}.count`, { number: number(data.counts[id]) }) : t(`requests.agents.which.${id}`) }))}
        />
      </div>
      <ListForm values={{ search, what }} from={after} found={data ? { count: data.list.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(to) => go({ search: to.search ?? '', what: to.what as NoTo | '' })}>
        {/* of those that were taken back, nothing is left by which they could be found */}
        {state === 'open' && (
          <ListField label={t('requests.agents.search')} className="min-w-0 flex-1 basis-72">
            <input name="search" type="search" dir="auto" maxLength={320} autoComplete="off" spellCheck={false} className={FIELD} />
          </ListField>
        )}
        <ListField label={t('requests.agents.what')} className="min-w-0 basis-64 max-sm:basis-full">
          <select name="what" className={FIELD}>
            <option value="">{t('requests.agents.what.all')}</option>
            {NO_TO.map((one) => <option key={one} value={one}>{t(`requests.agents.what.${one}`)}</option>)}
          </select>
        </ListField>
      </ListForm>
      <KnownPart known={known} isSecond>
        {data?.list.length === 0 && <Notice>{nothing}</Notice>}
        {data && data.list.length > 0 && <NoTable area={area} list={data.list} at={known.at} refresh={known.refresh} isOver={state === 'over'} />}
        {data && (
          <ListPages
            label={t('requests.pages')}
            back={after ? { text: t('requests.toBegin'), go: () => go({}) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ after: String(data.next) }) }}
          />
        )}
      </KnownPart>
    </Page>
  )
}

/** `isOfRequest`: it stands on the page of the request, so no line says which request it is. */
export function NoTable({ area, list, at, refresh, isOver = false, isOfRequest = false }: { area: AreaOfMe; list: readonly ListedNo[]; at: number | null; refresh(): Promise<void>; isOver?: boolean; isOfRequest?: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const who = ({ id, name }: ListedNo['notedBy']): string => (name !== null ? visible(name) : id.startsWith('key:') ? t('requests.agents.program') : t('shell.somebody'))
  const when = (time: string, by: ListedNo['notedBy']): string => t('requests.agents.byAt', { who: who(by), at: momentIn(language, Date.parse(time)) })
  return (
    <div className="max-w-5xl">
      <Table
        label={t('requests.agents.title')} look="few"
        columns={[
          { id: 'no', name: t('requests.agents.what'), className: 'w-[45%]' }, { id: 'since', name: t('requests.agents.since') },
          isOver ? { id: 'until', name: t('requests.agents.until') } : { id: 'end', name: t('requests.agents.end') },
        ]}
      >
        {list.map((one) => (
          <Row key={one.number} data-no={String(one.number)}>
            <RowName>
              <span id={`no-${one.number}`} className="font-medium">{t(`requests.agents.what.${one.what}`)}</span>
              <span className="block text-secondary">
                {t('requests.agents.number', { number: String(one.number) })}
                {one.marks.length > 0 && ` · ${t('requests.agents.known', { marks: markNames(texts, one.marks) })}`}
                {one.request !== null && !isOfRequest && <> · <Link to={pathToRequest(area.id, one.request)} className="underline underline-offset-2">{t('requests.number', { number: String(one.request) })}</Link></>}
              </span>
            </RowName>
            <Cell of="since">{when(one.notedAt, one.notedBy)}</Cell>
            {isOver ? <Cell of="until">{one.endedAt && one.endedBy && when(one.endedAt, one.endedBy)}</Cell> : <Cell of="end">{mayNote(area) && <End area={area} one={one} at={at} refresh={refresh} />}</Cell>}
          </Row>
        ))}
      </Table>
    </div>
  )
}

function End({ area, one: { number, what }, at, refresh }: { area: AreaOfMe; one: ListedNo; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('requests.agents.end.now')} of={`no-${number}`} title={t('requests.agents.end.title')} confirm={t('requests.agents.end.yes')} reasonLabel={null}
      send={() => client('said_no.end', { params: { area: area.id, number } })}
      failed={({ error, isHeard }) => (error?.reason === 'over' ? <Notice kind="bad" title={t('requests.agents.end.over')} /> : error ? <ErrorWords error={error} /> : <Notice kind="bad" title={t(isHeard ? 'shell.notDone' : 'requests.unsure')} />)}
      refresh={refresh} at={at} said={() => t('requests.agents.end.done')} onDone={refresh} goesAway
    >
      <p className="text-label font-medium">{t(`requests.agents.what.${what}`)} · {t('requests.agents.number', { number: String(number) })}</p>
      <p className="text-label">{t('requests.agents.end.more')}</p>
    </ReasonDialog>
  )
}
