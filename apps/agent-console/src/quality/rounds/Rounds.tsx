/** `areas/<area>/quality/rounds`: every round of judging that somebody has asked for, the newest first, with a search by its name. */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { sinceIn } from '../../ui/time.ts'
import { HIGHEST, scoreIn } from '../results.ts'
import { choosePath, roundPath, roundsPath } from './address.ts'
import { stateText } from './words.ts'

const ON_A_PAGE = 50
const WORKING_MS = 5_000
const OVER_MS = 30_000
/** Above so many somebody looks for one. */
const MANY = 12

export function Rounds({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, before, isMine] = [asked.get('search') ?? '', asked.get('before') ?? '', asked.get('mine') === 'true']
  const params = { area: area.id }
  const known = useAnswer('quality_rounds.list', { params, query: { ...(search !== '' && { search }), ...(before !== '' && { before }), ...(isMine && { mine: 'true' }), limit: ON_A_PAGE } }, { every: (last) => (last?.rounds.some(({ state }) => state === 'working') ? WORKING_MS : OVER_MS) })
  const zone = useAnswer('area.get', { params }).data?.timeZone ?? 'UTC'
  const { data } = known
  const rounds = data?.rounds ?? []
  const isLong = useIsLong(search !== '' || isMine || before !== '' || rounds.length > MANY)
  const pathOf = (more: Record<string, string>): string => `${roundsPath(area.id)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
  const kept: Record<string, string> = { ...(search !== '' && { search }), ...(isMine && { mine: 'true' }) }
  const nothing = t(before !== '' ? 'shell.list.emptyPage' : 'rounds.list.nothing')
  return (
    <Page
      title={t('rounds.title')}
      above={
        <p className="mb-3 text-label">
          <Link to={areaPath(area.id, 'quality')} className="underline underline-offset-2">{t('quality.back')}</Link>
        </p>
      }
      actions={maySee({ needs: 'quality_rounds.start' }, area.roles) && <LinkButton look="main" to={choosePath(area)}>{t('rounds.choose')}</LinkButton>}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('rounds.what')}</p>
      {isLong && (
        <ListForm values={{ search, mine: isMine ? 'true' : '' }} from={before} found={data ? { count: rounds.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(values) => address.go(pathOf({ ...(values.search && { search: values.search }), ...(values.mine && { mine: 'true' }) }))} className="max-w-3xl">
          <ListField label={t('rounds.search')} className="min-w-0 flex-1 basis-64">
            <input type="search" name="search" defaultValue={search} maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          <label className="inline-flex min-h-9 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input type="checkbox" name="mine" value="true" defaultChecked={isMine} className="size-4 shrink-0" />
            {t('rounds.mine')}
          </label>
        </ListForm>
      )}
      <section aria-labelledby="rounds">
        <h2 id="rounds" className="sr-only">{t('rounds.all')}</h2>
        <KnownPart known={known}>
          {data && (rounds.length === 0 ? (
            isLong ? <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{nothing}</p> : (
              <div className="max-w-3xl">
                <Notice title={t('rounds.none')}>
                  <p>{t(!maySee({ needs: 'quality_rounds.start' }, area.roles) ? 'rounds.none.other' : isHere({ feature: 'runs' }, area) ? 'rounds.none.you' : 'rounds.none.all')}</p>
                </Notice>
              </div>
            )
          ) : (
            <Table
              label={t('rounds.title')} look="few"
              columns={[{ id: 'name', name: t('rounds.column.name') }, { id: 'state', name: t('rounds.column.state'), className: 'w-56' }, { id: 'average', name: t('rounds.column.average'), className: 'w-28' }, { id: 'low', name: t('rounds.column.low'), className: 'w-24' }, { id: 'by', name: t('rounds.column.by'), className: 'w-48' }]}
            >
              {rounds.map((round) => (
                <Row key={round.id} data-round={round.id}>
                  <RowName>
                    <Link to={roundPath(area.id, round.id)} className="font-medium underline underline-offset-2"><bdi>{visible(round.name)}</bdi></Link>
                    <span className="block text-secondary">{new Intl.ListFormat(language, { type: 'unit' }).format(round.judges.map(({ title }) => visible(title)))}</span>
                  </RowName>
                  <Cell of="state" className="tabular-nums">{stateText(texts, round)}</Cell>
                  <Cell of="average" className="tabular-nums">{round.average === null ? null : <>{scoreIn(language, round.average)} <span className="text-secondary">{t('quality.card.of', { most: HIGHEST })}</span></>}</Cell>
                  <Cell of="low" className="tabular-nums">{round.judged === 0 ? null : round.low.toLocaleString(language)}</Cell>
                  <Cell of="by">{round.by.name === null ? t('shell.somebody') : visible(round.by.name)}<span className="block text-secondary">{sinceIn(language, Date.parse(round.askedAt), serverNow(), zone)}</span></Cell>
                </Row>
              ))}
            </Table>
          ))}
          <ListPages
            label={t('rounds.pages')}
            back={before !== '' ? { text: t('rounds.newest'), go: () => address.go(pathOf(kept)) } : null}
            on={data?.next ? { text: t('rounds.older'), go: () => address.go(pathOf({ ...kept, before: data.next! })) } : null}
          />
          {rounds.length > 0 && <AreaClock timeZone={zone} />}
        </KnownPart>
      </section>
    </Page>
  )
}
