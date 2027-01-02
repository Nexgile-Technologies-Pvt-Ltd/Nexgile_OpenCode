/** `areas/<area>/runs/rechecks`: every recheck of the area, the newest first, with how far each is (docs/agents/rechecks.md). */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ConsolePageProps, maySee } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { FIELD } from '../ui/field.ts'
import { Link, LinkButton } from '../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { ListPages } from '../ui/ListPages.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { sinceIn } from '../ui/time.ts'
import { recheckPath, rechecksPath } from './paths.ts'
import { nameIn, progressText, WAY } from './words.ts'

/** Above so many somebody looks for one. */
const MANY = 12
const STATES = ['open', 'ended'] as const

export function Rechecks({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const before = asked.get('before') ?? ''
  const state = STATES.find((one) => one === asked.get('state')) ?? null
  const known = useAnswer('rechecks.list', { params: { area: area.id }, query: { ...(state && { state }), ...(before !== '' && { before }) } }, { every: 30_000 })
  const { data } = known
  const rechecks = data?.rechecks ?? []
  const isLong = useIsLong(state !== null || before !== '' || rechecks.length > MANY)
  const pathOf = (more: Record<string, string>): string => `${rechecksPath(area.id)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
  const kept: Record<string, string> = state === null ? {} : { state }
  const mayBegin = maySee({ needs: 'rechecks.begin' }, area.roles)
  const nothing = t(before !== '' ? 'shell.list.emptyPage' : 'rechecks.none.found')
  return (
    <Page
      title={t('rechecks.title')}
      above={<p className="mb-3 text-label"><Link to={areaPath(area.id, 'runs')} className={WAY}>{t('rechecks.ways.all')}</Link></p>}
      actions={mayBegin && <LinkButton look="main" to={areaPath(area.id, 'runs')}>{t('rechecks.choose')}</LinkButton>}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('rechecks.what')}</p>
      {isLong && (
        <ListForm values={{ state: state ?? '' }} from={before} found={data ? { count: rechecks.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(values) => address.go(pathOf(values.state ? { state: values.state } : {}))}>
          <ListField label={t('rechecks.state')} className="min-w-0 basis-56 max-sm:basis-full">
            <select name="state" defaultValue={state ?? ''} className={FIELD}>
              <option value="">{t('rechecks.state.all')}</option>
              {STATES.map((one) => <option key={one} value={one}>{t(`rechecks.state.${one}`)}</option>)}
            </select>
          </ListField>
        </ListForm>
      )}
      <section aria-labelledby="rechecks">
        <h2 id="rechecks" className="sr-only">{t('rechecks.all')}</h2>
        <KnownPart known={known}>
          {data && (rechecks.length === 0 ? (
            isLong ? <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{nothing}</p> : <div className="max-w-3xl"><Notice title={t('rechecks.none')}><p>{t(mayBegin ? 'rechecks.none.you' : 'rechecks.none.others')}</p></Notice></div>
          ) : (
            <Table label={t('rechecks.title')} columns={[{ id: 'name', name: t('rechecks.name') }, { id: 'progress', name: t('rechecks.column.progress'), className: 'w-64' }, { id: 'by', name: t('rechecks.column.by'), className: 'w-48' }]}>
              {rechecks.map((recheck) => (
                <Row key={recheck.id} data-recheck={recheck.id}>
                  <RowName><Link to={recheckPath(area.id, recheck.id)} className="font-medium underline underline-offset-2"><bdi>{visible(recheck.name)}</bdi></Link></RowName>
                  <Cell of="progress" className="tabular-nums">
                    {progressText(texts, recheck)}
                    {recheck.ended && <span className="block text-secondary">{t('rechecks.ended.short', { since: sinceIn(language, Date.parse(recheck.ended.at), serverNow(), data.timeZone) })}</span>}
                  </Cell>
                  <Cell of="by">{nameIn(texts, recheck.by)}<span className="block text-secondary">{sinceIn(language, Date.parse(recheck.at), serverNow(), data.timeZone)}</span></Cell>
                </Row>
              ))}
            </Table>
          ))}
          <ListPages label={t('rechecks.pages')} back={before !== '' ? { text: t('rechecks.newest'), go: () => address.go(pathOf(kept)) } : null} on={data?.next ? { text: t('rechecks.older'), go: () => address.go(pathOf({ ...kept, before: data.next! })) } : null} />
          {rechecks.length > 0 && <AreaClock timeZone={data?.timeZone} />}
        </KnownPart>
      </section>
    </Page>
  )
}
