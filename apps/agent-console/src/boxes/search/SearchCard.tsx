/**
 * "Search in the web" on the page that says where everything runs: the services with which the connections of the area search, and one question tried with
 * each. A try is a run like every other: the rules for content, the limits of the connection and its list of sites hold, and it stands in the record.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { type FormEvent, useId, useMemo, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { numberOf, pauseOf } from '../../systems/tries/words.ts'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import { changedDayIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { isWeb } from '../../ui/web.ts'
import type { Where } from '../where.ts'
import { type Asked, countriesIn, countryIn, type Finds, type Found, foundIn, inputOf, type Look, piecesOf, type Search, SINCE, type Tried, writtenIn } from './tries.ts'

interface SearchCardProps {
  area: AreaOfMe
  known: Pick<Shown<Where>, 'refresh'>
  searches: readonly Search[]
  /** An area for real work tries nothing. */
  isForTests: boolean
  timeZone: string
}
/** What was begun with one press: each has a number of its own. */
interface Begun { of: Search; finds: { id: string; what: Finds } | null; answer: string | null }

/** Of two connections with the same service, each says which one it is. */
const nameOf = (search: Search, all: readonly Search[]): string => (all.filter(({ service }) => service === search.service).length > 1 ? `${search.name} (${visible(search.connection)})` : search.name)

export function SearchCard({ area, known, searches, isForTests, timeZone }: SearchCardProps) {
  const { t, language } = useTexts()
  const { client, voice } = useConsole()
  const [titleId, wrongId] = [useId(), useId()]
  const [chosen, setChosen] = useState(searches.find(({ forTests }) => forTests)?.connection ?? searches[0]?.connection ?? null)
  const [asked, setAsked] = useState<Asked>({ words: '', country: '', since: '' })
  const [isMissing, setMissing] = useState(false)
  const [begun, setBegun] = useState<Begun | null>(null)
  const { state, send } = useSend(known.refresh)
  const nameOfRequest = useMemo(namesOfRequests, [])
  /** The same question once more is another try, but only after the first one has begun. */
  const [round, setRound] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const countries = useMemo(() => countriesIn(language), [language])
  const search = searches.find(({ connection }) => connection === chosen) ?? searches[0]
  const mayTry = maySee({ needs: 'connections.tries.start' }, area.roles)
  const isOff = state.kind === 'sends'
  const others = search?.finds.filter((one) => one !== 'pages') ?? []

  const tryIt = (what: Finds): void => {
    if (!search) return
    if (asked.words.trim() === '') {
      setMissing(true)
      field.current?.focus()
      return
    }
    const begin = async (tried: Tried): Promise<string> => {
      const body = { action: tried, input: inputOf(tried, asked) }
      const { id } = await client('connections.tries.start', { params: { area: area.id, connection: search.connection }, body: { id: numberOf(nameOfRequest({ ...body, connection: search.connection, round })), ...body } })
      return id
    }
    void send(
      async () => ({ finds: { id: await begin(what), what }, answer: search.answers && what === 'pages' ? await begin('answer') : null }),
      (now) => {
        setRound(round + 1)
        setBegun({ of: search, ...now })
        voice.say(t('websearch.began'))
      },
    )
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    tryIt('pages')
  }
  return (
    <section aria-labelledby={titleId} data-search className={`@container max-w-6xl space-y-3 ${CARD}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={titleId} className="text-label-lg font-semibold">
          {t('websearch.title')}
        </h2>
        {searches.length > 0 && <Segments label={t('websearch.with')} field="service" options={searches.map((one) => ({ id: one.connection, name: nameOf(one, searches) }))} chosen={search?.connection ?? null} onChoose={setChosen} />}
      </div>
      {!search ? (
        <p className="text-label text-secondary">{t('websearch.none')}</p>
      ) : (
        <>
          <p className="text-label text-secondary">{t(search.answers ? 'websearch.what.answers' : 'websearch.what', { service: search.name, sites: search.sites === null ? t('websearch.sites.all') : t('websearch.sites', { count: search.sites }) })}</p>
          {!isForTests || !search.forTests ? (
            <p className="text-label">{t(isForTests ? 'websearch.not.connection' : 'websearch.not.area', { connection: visible(search.connection) })}</p>
          ) : (
            mayTry && (
              <form onSubmit={submit} noValidate className="space-y-1">
                <div className="grid gap-2 @3xl:grid-cols-[minmax(0,1fr)_12rem_10rem_auto]">
                  <input
                    ref={field} aria-label={t('websearch.question')} placeholder={t('websearch.question')} value={asked.words} maxLength={400} aria-required aria-invalid={isMissing} aria-describedby={isMissing ? wrongId : undefined} className={FIELD}
                    onChange={(event) => { setAsked({ ...asked, words: event.target.value }); setMissing(false) }}
                  />
                  <select aria-label={t('websearch.country')} value={asked.country} className={FIELD} onChange={(event) => setAsked({ ...asked, country: event.target.value })}>
                    <option value="">{search.country === null ? t('websearch.country.any') : t('websearch.country.usual', { country: countryIn(language, search.country) })}</option>
                    {countries.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <select aria-label={t('websearch.since')} value={asked.since} className={FIELD} onChange={(event) => setAsked({ ...asked, since: event.target.value })}>
                    <option value="">{t('websearch.since.any')}</option>
                    {SINCE.map((one) => (
                      <option key={one} value={one}>
                        {t(`websearch.since.${one}`)}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" look="main" disabled={isOff}>
                    {t(isOff ? 'reason.sends' : 'websearch.try')}
                  </Button>
                </div>
                {isMissing && (
                  <p id={wrongId} className="text-label font-medium text-destructive">
                    {t('websearch.question.missing')}
                  </p>
                )}
              </form>
            )
          )}
          <div role="alert" className="empty:hidden">
            {state.kind === 'unsure' && <Notice kind="bad">{t('websearch.unsure')}</Notice>}
          </div>
          {state.kind === 'error' && <NotBegun error={state.error} />}
          {begun && <CameBack key={begun.finds?.id} area={area} begun={begun} timeZone={timeZone} />}
          {others.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-label">
              <span className="min-w-0 text-secondary">{t('websearch.also', { service: search.name })}</span>
              {others.map((one) =>
                isForTests && search.forTests && mayTry ? (
                  <Button key={one} disabled={isOff} aria-label={t('websearch.also.try', { what: t(`websearch.finds.${one}`) })} onClick={() => tryIt(one)}>
                    {t(`websearch.finds.${one}`)}
                  </Button>
                ) : (
                  <Pill key={one}>{t(`websearch.finds.${one}`)}</Pill>
                ),
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

const REFUSED: Readonly<Record<string, TextKey>> = { area_not_for_tests: 'websearch.not.area', connection_not_for_tests: 'websearch.not.now' }
function NotBegun({ error }: { error: ApiError }) {
  const { t } = useTexts()
  const known = error.reason ? REFUSED[error.reason] : undefined
  return known ? <div role="alert"><Notice kind="bad">{t(known)}</Notice></div> : <ErrorNotice error={error} />
}

function CameBack({ area, begun: { of, finds, answer }, timeZone }: { area: AreaOfMe; begun: Begun; timeZone: string }) {
  return (
    <div className={`grid items-start gap-4 ${finds && answer ? '@3xl:grid-cols-2' : ''}`}>
      {finds && <FoundList area={area} of={of} id={finds.id} what={finds.what} timeZone={timeZone} isBeside={answer !== null} />}
      {answer && <AnswerBox area={area} of={of} id={answer} timeZone={timeZone} />}
    </div>
  )
}

interface OneTry { area: AreaOfMe; of: Search; id: string; timeZone: string }
const useLook = ({ area, of, id }: OneTry) => useAnswer('connections.tries.look', { params: { area: area.id, connection: of.connection, try: id } }, { every: (last) => pauseOf(last, serverNow()) })
const valueOf = (look: Look | undefined): unknown => (look?.output && 'value' in look.output ? look.output.value : null)

function FoundList({ what, isBeside, ...one }: OneTry & { what: Finds; /** An answer stands on its right side. */ isBeside: boolean }) {
  const { t, language } = useTexts()
  const { data: look, error } = useLook(one)
  const found = look?.state === 'done' ? foundIn(valueOf(look)) : []
  const columns = useMemo((): Column[] => [{ id: 'found', name: t('websearch.found') }, { id: 'from', name: t('websearch.from'), className: 'w-2/5' }], [t])
  useHeard(() => (look?.state === 'done' ? t('websearch.found.count', { count: found.length }) : null), { when: look?.state, isAnswer: true })
  const where = ({ site, day, about }: Found) => (
    <>
      {visible(site)}
      {day !== null && !Number.isNaN(Date.parse(day)) && (
        <>
          {' · '}
          <span className="whitespace-nowrap">{changedDayIn(language, day, one.timeZone)}</span>
        </>
      )}
      {about && ` · ${visible(about)}`}
    </>
  )
  return (
    <div data-found={what} data-state={look?.state ?? 'works'} className="min-w-0 space-y-2 text-label">
      {found.length > 0 ? (
        <div className={isBeside ? '-mx-4 @3xl:mr-0' : '-mx-4'}>
          <Table label={t(`websearch.finds.${what}`)} columns={columns} look="tiny" isInCard>
            {found.map((page, index) => (
              <Row key={`${index} ${page.address}`}>
                <RowName>
                  <OutsideLink address={page.address}>{visible(page.title)}</OutsideLink>
                </RowName>
                <Cell of="from">{where(page)}</Cell>
              </Row>
            ))}
          </Table>
        </div>
      ) : (
        look?.state === 'done' && <p>{t('websearch.found.none')}</p>
      )}
      <HowItStands {...one} look={look} error={error} />
    </div>
  )
}

function AnswerBox(one: OneTry) {
  const { t, language } = useTexts()
  const { data: look, error } = useLook(one)
  const id = useId()
  const written = look?.state === 'done' ? writtenIn(valueOf(look)) : null
  return (
    <section aria-labelledby={id} data-answer data-state={look?.state ?? 'works'} className="min-w-0 space-y-2 rounded-lg border bg-sunken px-4 py-3 text-label contain-paint">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={id} className="font-semibold">
          {t('websearch.answer', { service: one.of.name })}
        </h3>
        <Pill tone="info">{t('websearch.outside')}</Pill>
      </div>
      {written && (
        <>
          <p className="break-words whitespace-pre-wrap">
            {piecesOf(written).map((piece, index) =>
              typeof piece === 'string' ? (
                <span key={index}>{visible(piece)}</span>
              ) : (
                <OutsideLink key={index} address={piece.address} label={t('websearch.source', { number: piece.number, title: visible(piece.title) })}>
                  {`[${piece.number}]`}
                </OutsideLink>
              ),
            )}
          </p>
          {written.sources.length > 0 && (
            <ol aria-label={t('websearch.sources')} className="space-y-0.5">
              {written.sources.map((source) => (
                <li key={source.number} className="break-words">
                  {source.number}. <OutsideLink address={source.address}>{visible(source.title)}</OutsideLink>{' '}
                  <span className="text-secondary">{[visible(source.site), source.day !== null && !Number.isNaN(Date.parse(source.day)) && changedDayIn(language, source.day, one.timeZone)].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      <HowItStands {...one} look={look} error={error} />
      <p className="text-secondary">{t('websearch.stranger')}</p>
    </section>
  )
}

/** That it is on its way, why nothing came, and where the whole try stands. */
function HowItStands({ area, id, look, error }: Pick<OneTry, 'area' | 'id'> & { look: Look | undefined; error: ApiError | null | undefined }) {
  const { t } = useTexts()
  if (!look) return error ? <Failed error={error} /> : <p className="text-secondary">{t('websearch.works')}</p>
  if (look.state === 'works') return <p className="text-secondary">{t('websearch.works')}</p>
  return (
    <>
      {look.state === 'waits' && (
        <Notice title={t('websearch.held')}>
          {look.problem && (
            <p lang="en" className="wrap-anywhere">
              {visible(look.problem.message)}
            </p>
          )}
        </Notice>
      )}
      {look.state === 'stopped' && <p>{t('websearch.stopped')}</p>}
      {look.problem && look.state !== 'waits' && (
        <div role="alert">
          <Notice kind="bad" title={t('websearch.failed')}>
            <p lang="en" className="wrap-anywhere">
              {visible(look.problem.message)}
            </p>
          </Notice>
        </div>
      )}
      {area.sees.runs && (
        <Link to={areaPath(area.id, 'runs', id)} className="inline-block text-secondary underline underline-offset-2">
          {t('websearch.record')}
        </Link>
      )}
    </>
  )
}

/** Only an address of the web becomes a link. */
const OutsideLink = ({ address, label, children }: { address: string; label?: string; children: string }) =>
  isWeb(address) ? (
    <a href={address} target="_blank" rel="noopener noreferrer" aria-label={label} className="underline underline-offset-2 wrap-anywhere">
      {children}
    </a>
  ) : (
    <span className="wrap-anywhere">{children}</span>
  )
