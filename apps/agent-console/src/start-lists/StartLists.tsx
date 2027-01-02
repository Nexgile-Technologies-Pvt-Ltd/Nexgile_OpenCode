/** `areas/<area>/starts/lists`: the lists of starts, the newest first, with how far each is (docs/agents/start-lists.md). Whoever does not see every run of the area has their own here. */
import { serverNow } from '@nexgile/ui/server-clock'
import type { ConsolePageProps } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { ListPages } from '../ui/ListPages.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { sinceIn } from '../ui/time.ts'
import { State } from './parts.tsx'
import { listPath, listsPath } from './paths.ts'
import { nameIn, progressText, WAY } from './words.ts'

/** Above so many somebody looks for one. */
const MANY = 12
const STATES = ['open', 'over'] as const

export function StartLists({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const before = asked.get('before') ?? ''
  const state = STATES.find((one) => one === asked.get('state')) ?? null
  const known = useAnswer('start_lists.list', { params: { area: area.id }, query: { ...(state && { state }), ...(before !== '' && { before }) } }, { every: 15_000 })
  const { data } = known
  const lists = data?.lists ?? []
  const isLong = useIsLong(state !== null || before !== '' || lists.length > MANY)
  const pathOf = (more: Record<string, string>): string => `${listsPath(area.id)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
  const kept: Record<string, string> = state === null ? {} : { state }
  const nothing = t(before !== '' ? 'shell.list.emptyPage' : 'lists.none.found')
  return (
    <Page title={t('lists.title')} above={<p className="mb-3 text-label"><Link to={areaPath(area.id, 'starts')} className={WAY}>{t('starts.title')}</Link></p>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('lists.what')}</p>
      {isLong && (
        <ListForm values={{ state: state ?? '' }} from={before} found={data ? { count: lists.length, hasMore: data.next !== null, nothing } : null} send={t('lists.find')} onSend={(values) => address.go(pathOf(values.state ? { state: values.state } : {}))}>
          <ListField label={t('lists.state')} className="min-w-0 basis-56 max-sm:basis-full">
            <select name="state" defaultValue={state ?? ''} className={FIELD}>
              <option value="">{t('lists.state.all')}</option>
              {STATES.map((one) => <option key={one} value={one}>{t(`lists.state.${one}`)}</option>)}
            </select>
          </ListField>
        </ListForm>
      )}
      <section aria-label={t('lists.title')}>
        <KnownPart known={known}>
          {data && (lists.length === 0 ? (
            isLong ? <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{nothing}</p> : <div className="max-w-3xl"><Notice title={t('lists.none')}><p>{t('lists.none.what')}</p></Notice></div>
          ) : (
            <Table label={t('lists.title')} columns={[{ id: 'name', name: t('lists.name') }, { id: 'progress', name: t('lists.column.progress'), className: 'w-64' }, { id: 'by', name: t('lists.column.by'), className: 'w-48' }]}>
              {lists.map((list) => (
                <Row key={list.id} data-list={list.id}>
                  <RowName>
                    <Link to={listPath(area.id, list.id)} className="font-medium underline underline-offset-2"><bdi>{visible(list.name)}</bdi></Link>
                    <span className="block text-secondary">{visible(list.workflowTitle ?? list.workflow)}</span>
                  </RowName>
                  <Cell of="progress" className="tabular-nums">{progressText(texts, list)}<span className="mt-1 block"><State list={list} /></span></Cell>
                  <Cell of="by">{nameIn(texts, list.by)}<span className="block text-secondary">{sinceIn(language, Date.parse(list.at), serverNow(), data.timeZone)}</span></Cell>
                </Row>
              ))}
            </Table>
          ))}
          <ListPages label={t('lists.pages')} back={before !== '' ? { text: t('lists.newest'), go: () => address.go(pathOf(kept)) } : null} on={data?.next ? { text: t('lists.older'), go: () => address.go(pathOf({ ...kept, before: data.next! })) } : null} />
          {lists.length > 0 && <AreaClock timeZone={data?.timeZone} />}
        </KnownPart>
      </section>
    </Page>
  )
}
