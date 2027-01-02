/** `areas/<area>/quality/test-sets`: every set of tests that somebody has made out of many runs, the newest first, with a search by its name (EVA-6). */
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
import { byName, testPath } from '../words.ts'
import { makePath, setPath, setsPath } from './address.ts'
import { SET_STATES, type SetState, stateText } from './words.ts'

const MAKING_MS = 5_000
const EVERY_MS = 30_000
/** Above so many somebody looks for one. */
const MANY = 12
const isState = (text: string | null): text is SetState => (SET_STATES as readonly (string | null)[]).includes(text)

export function Sets({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, before] = [asked.get('search') ?? '', asked.get('before') ?? '']
  const state = isState(asked.get('state')) ? (asked.get('state') as SetState) : null
  const known = useAnswer('case_sets.list', { params: { area: area.id }, query: { ...(search !== '' && { search }), ...(state && { state }), ...(before !== '' && { before }) } }, { every: (last) => (last?.sets.some((one) => one.state === 'making') ? MAKING_MS : EVERY_MS) })
  const { data } = known
  const sets = data?.sets ?? []
  const isLong = useIsLong(search !== '' || state !== null || before !== '' || sets.length > MANY)
  const pathOf = (more: Record<string, string>): string => `${setsPath(area.id)}${Object.keys(more).length === 0 ? '' : `?${new URLSearchParams(more).toString()}`}`
  const kept: Record<string, string> = { ...(search !== '' && { search }), ...(state && { state }) }
  const mayMake = maySee({ needs: 'case_sets.make' }, area.roles)
  const nothing = t(before !== '' ? 'shell.list.emptyPage' : 'caseSets.none.found')
  return (
    <Page
      title={t('caseSets.title')}
      above={<p className="mb-3 text-label"><Link to={testPath(area.id)} className="underline underline-offset-2">{t('caseTests.all')}</Link></p>}
      actions={mayMake && <LinkButton look="main" to={isHere({ feature: 'runs' }, area) ? areaPath(area.id, 'runs') : makePath(area.id, {})}>{t('caseSets.choose.runs')}</LinkButton>}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('caseSets.what')}</p>
      {data && data.caseTests !== 'on' && <div className="mb-4 max-w-3xl"><Notice>{t(`caseTests.is.${data.caseTests}`)}</Notice></div>}
      {isLong && (
        <ListForm values={{ search, state: state ?? '' }} from={before} found={data ? { count: sets.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={(values) => address.go(pathOf(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''))))} className="max-w-3xl">
          <ListField label={t('caseSets.search')} className="min-w-0 flex-1 basis-56">
            <input type="search" name="search" defaultValue={search} maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          <ListField label={t('caseTests.state')} className="min-w-0 basis-56 max-sm:basis-full">
            <select name="state" defaultValue={state ?? ''} className={FIELD}>
              <option value="">{t('caseSets.state.all')}</option>
              {SET_STATES.map((one) => <option key={one} value={one}>{t(one === 'making' ? 'caseSets.making' : `caseTests.state.${one}`)}</option>)}
            </select>
          </ListField>
        </ListForm>
      )}
      <section aria-labelledby="sets">
        <h2 id="sets" className="sr-only">{t('caseSets.all')}</h2>
        <KnownPart known={known}>
          {data && (sets.length === 0 ? (
            isLong ? <p className="rounded-lg border bg-paper px-4 py-6 text-secondary">{nothing}</p> : <div className="max-w-3xl"><Notice title={t('caseSets.none')}><p>{t(mayMake ? 'caseSets.none.you' : 'caseSets.none.other')}</p></Notice></div>
          ) : (
            <Table label={t('caseSets.title')} columns={[{ id: 'name', name: t('caseSets.column.name') }, { id: 'state', name: t('caseTests.state'), className: 'w-56' }, { id: 'tests', name: t('caseSets.column.tests'), className: 'w-20' }, { id: 'by', name: t('caseSets.column.by'), className: 'w-48' }]}>
              {sets.map((set) => (
                <Row key={set.id} data-set={set.id}>
                  <RowName>
                    <Link to={setPath(area.id, set.id)} className="font-medium underline underline-offset-2"><bdi>{visible(set.name)}</bdi></Link>
                    <span className="block text-secondary">{visible(set.packageTitle ?? set.package)}</span>
                  </RowName>
                  <Cell of="state" className="tabular-nums">{stateText(texts, set)}</Cell>
                  <Cell of="tests" className="tabular-nums">{set.state === 'making' ? null : set.counts.made.toLocaleString(language)}</Cell>
                  <Cell of="by">{byName(texts, set.made)}<span className="block text-secondary">{sinceIn(language, Date.parse(set.made.at), serverNow(), data.timeZone)}</span></Cell>
                </Row>
              ))}
            </Table>
          ))}
          <ListPages label={t('caseSets.pages')} back={before !== '' ? { text: t('caseSets.newest'), go: () => address.go(pathOf(kept)) } : null} on={data?.next ? { text: t('caseSets.older'), go: () => address.go(pathOf({ ...kept, before: data.next! })) } : null} />
          {sets.length > 0 && <AreaClock timeZone={data?.timeZone} />}
        </KnownPart>
      </section>
    </Page>
  )
}
