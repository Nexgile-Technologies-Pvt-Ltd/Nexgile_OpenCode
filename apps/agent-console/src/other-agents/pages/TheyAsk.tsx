/** Which of our workflows and agents others may ask over A2A: a switch for the area, one for each of them, who may ask, the card that they read, and what came of it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useDeferredValue, useId, useMemo, useState } from 'react'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Choices } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { useOpensLater } from '../../ui/opens-later.ts'
import { Asking, type Failure, type ReasonDialogProps } from '../../ui/ReasonDialog.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { momentIn } from '../../ui/time.ts'
import { type Asked, callersFor, canAsk, cardText, chosenOf, keyOf, matches, type Offer, offerPath, shortCard } from '../asked.ts'

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10
const FEW_CALLERS = 12
const COLUMNS = { yes: 'sm:grid sm:grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-3', no: 'sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-3' } as const

export function TheyAsk({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('asked.list', { params: { area: area.id } })
  const mayChange = maySee({ needs: 'asked.change' }, area.roles)
  const { data: asked } = known
  const shared = useShared(known)
  const [turns, setTurns] = useState<{ on: boolean; seen: number } | null>(null)
  const opens = useOpensLater<boolean>((on) => {
    if (asked && asked.on !== on) setTurns({ on, seen: asked.version })
  })
  const name = t('a2a.they')
  return (
    <section aria-labelledby="they" className="min-w-0 space-y-4 rounded-lg border bg-paper p-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="they" className="text-title">
          {name}
        </h2>
        {asked && !mayChange && <Pill tone={asked.on ? 'good' : 'none'}>{t(asked.on ? 'a2a.they.isOn' : 'a2a.they.isOff')}</Pill>}
        {asked && mayChange && <Switch isOn={asked.on} aria-label={name} aria-haspopup="dialog" onTurn={opens.press} />}
      </div>
      <KnownPart known={known} isSecond>
        {asked && <Offers area={area} asked={asked} known={known} mayChange={mayChange} />}
        <AreaClock timeZone={asked?.timeZone} />
      </KnownPart>
      {turns && asked && <TurnArea area={area.id} asked={asked} turns={turns} shared={shared} close={() => setTurns(null)} done={() => void known.refresh()} />}
    </section>
  )
}

type Known = Pick<ReturnType<typeof useAnswer<'asked.list'>>, 'at' | 'refresh'>
type Shared = Pick<ReasonDialogProps, 'reasonLabel' | 'failed' | 'refresh' | 'at'>
function useShared({ at, refresh }: Known): Shared {
  const { t } = useTexts()
  return { reasonLabel: t('a2a.they.reason'), failed: (failure) => <Refused failure={failure} />, refresh: () => void refresh(), at }
}

function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'a2a.they.unsure')}</Notice>
  return error.reason === 'changed_meanwhile' ? <Notice kind="bad">{t('a2a.they.changed')}</Notice> : <ErrorWords error={error} />
}

/** The switch of the area. */
function TurnArea({ area, asked, turns, shared, close, done }: { area: string; asked: Asked; turns: { on: boolean; seen: number }; shared: Shared; close(): void; done(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const way = turns.on ? 'on' : 'off'
  return (
    <Asking
      {...shared}
      look="main"
      title={t(`a2a.they.${way}.title`)}
      confirm={t(`a2a.they.${way}.now`)}
      send={(reason) => client('asked.switch', { params: { area }, body: { ...turns, reason } })}
      hasArrived={() => asked.on === turns.on && asked.version > turns.seen}
      said={() => t(`a2a.they.${way}.done`)}
      onDone={done}
      close={close}
    >
      <p className="text-label">{t(`a2a.they.${way}.more`)}</p>
    </Asking>
  )
}

function Offers({ area, asked, known, mayChange }: { area: AreaOfMe; asked: Asked; known: Known; mayChange: boolean }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const query = address.query()
  const [search, setSearch] = useOpened('find an agent', '')
  const words = useDeferredValue(lookedFor(search.trim()))
  const { offers } = asked
  const shown = useMemo(() => (words === '' ? offers : offers.filter((one) => matches(one, words))), [offers, words])
  const isLong = useIsLong(offers.length > FEW)
  const chosen = chosenOf(offers, query.get('card'))
  /** What an administrator is changing now: who may ask, or also whether anybody may. */
  const [changing, setChanging] = useState<{ offer: Offer; on: boolean } | null>(null)
  const now = changing && offers.find((one) => keyOf(one) === keyOf(changing.offer))
  const opens = useOpensLater<{ of: Offer; on: boolean | null }>(({ of, on }) => {
    const offer = offers.find((one) => keyOf(one) === keyOf(of))
    if (offer && offer.on !== on) setChanging({ offer, on: on ?? offer.on })
  })
  const columns = COLUMNS[mayChange ? 'yes' : 'no']
  const shared = useShared(known)
  if (offers.length === 0) return <Notice>{t('a2a.they.none')}</Notice>
  return (
    <>
      {!asked.on && <Notice>{t(offers.some(({ on }) => on) ? 'a2a.they.rests' : 'a2a.they.off')}</Notice>}
      {isLong && (
        <label className="block text-label">
          <span className="mb-1 block text-secondary">{t('a2a.they.search', { count: offers.length })}</span>
          <input type="search" value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
        </label>
      )}
      <div className="min-w-0">
        <div aria-hidden className={`hidden border-b border-subtle pb-2 text-label text-secondary ${columns}`}>
          {mayChange && <span />}
          <span>{t('a2a.they.what')}</span>
          <span>{t('a2a.they.who')}</span>
        </div>
        {shown.length === 0 ? (
          <p className="py-3 text-label">{t('a2a.they.nothing')}</p>
        ) : (
          <ul className={`divide-y divide-subtle ${isLong ? 'max-h-[26rem] overflow-y-auto overscroll-contain' : ''}`}>
            {shown.map((offer) => (
              <OfferRow key={keyOf(offer)} offer={offer} to={offerPath(area.id, offer, query.get('search') ?? '')} isChosen={chosen === offer} columns={columns} timeZone={asked.timeZone} change={mayChange ? (on) => opens.press({ of: offer, on }) : null} />
            ))}
          </ul>
        )}
      </div>
      {chosen && <TheirCard key={keyOf(chosen)} area={area} offer={chosen} isRead={asked.on && chosen.on && chosen.release !== null} days={asked.days} timeZone={asked.timeZone} />}
      {changing && <ChangeOffer area={area} before={changing.offer} now={now ?? null} on={changing.on} shared={shared} close={() => setChanging(null)} done={() => void known.refresh()} />}
    </>
  )
}

/** `change` null: this person only reads. Its `on` null: who may ask changes, and whether anybody may stays as it is. */
function OfferRow({ offer, to, isChosen, columns, timeZone, change }: { offer: Offer; to: string; isChosen: boolean; columns: string; /** Of the area. */ timeZone: string; change: ((on: boolean | null) => void) | null }) {
  const { t, language } = useTexts()
  const id = useId()
  const { title, packageTitle, name, release, on, needs, callers, asked, kind } = offer
  const cannot = !on && (needs !== null || release === null)
  const label = t('runs.quoted', { text: visible(title) })
  return (
    <li className={`py-3 [contain-intrinsic-size:auto_9rem] [content-visibility:auto] sm:[contain-intrinsic-size:auto_6rem] ${columns}`}>
      {change && <Switch isOn={on} disabled={cannot} aria-label={t('a2a.they.may', { title: label })} aria-describedby={cannot ? `${id}-why` : undefined} aria-haspopup="dialog" onTurn={change} className="mt-0.5 max-sm:float-end" />}
      <div className="min-w-0">
        <h3 className="wrap-anywhere">
          <Link to={to} aria-current={isChosen ? 'true' : undefined} className="font-semibold underline-offset-2 hover:underline aria-[current]:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {visible(title)}
          </Link>{' '}
          {release !== null && <span className="text-label">{release}</span>}
        </h3>
        <p className="text-label text-secondary wrap-anywhere">
          {/* several can have the same title */}
          {[...(packageTitle === title ? [] : [visible(packageTitle)]), visible(name), ...(kind === 'agent' ? [t('a2a.they.talks')] : [])].join(' · ')}
        </p>
        {release === null && (
          <p id={`${id}-why`} className="text-label wrap-anywhere">
            {t('a2a.they.gone')}
          </p>
        )}
        {release !== null && needs === 'sign_in' && (
          <p id={`${id}-why`} className="text-label wrap-anywhere">
            {t('a2a.they.needsSignIn')}
          </p>
        )}
      </div>
      <div className="min-w-0 text-label">
        <p className="wrap-anywhere">
          <span className="sr-only">{t('a2a.they.who')}: </span>
          {callers.length === 0 ? t('a2a.they.nobody') : callers.map(({ name, hasEnded }) => (hasEnded ? t('a2a.they.ended', { name: visible(name) }) : visible(name))).join(', ')}
        </p>
        {asked.tasks > 0 && <p className="text-secondary">{t('a2a.they.asked', { count: asked.tasks, at: momentIn(language, Date.parse(asked.lastAt!), timeZone) })}</p>}
        {change && release !== null && callers.length > 0 && (
          <Button className="mt-1" aria-label={t('a2a.they.choose.of', { title: label })} aria-haspopup="dialog" onClick={() => change(null)}>
            {t('a2a.they.choose')}
          </Button>
        )}
      </div>
    </li>
  )
}

interface ChangeOfferProps {
  area: AreaOfMe
  /** As it was when the dialog was opened: a change by somebody else since then is not overwritten. */
  before: Offer
  /** Null: it is gone. */
  now: Offer | null
  on: boolean
  shared: Shared
  close(): void
  done(): void
}

function ChangeOffer({ area, before, now, on, shared, close, done }: ChangeOfferProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [chosen, setChosen] = useState<readonly string[]>(() => before.callers.map(({ key }) => key))
  const { kind, package: pack, name, version: seen } = before
  const title = visible(before.title)
  const way = !on && before.on ? 'close' : on && !before.on ? 'open' : 'who'
  return (
    <Asking
      {...shared}
      look="main"
      isForm={way !== 'close'}
      title={t(`a2a.they.${way}.title`, { title })}
      confirm={t(`a2a.they.${way}.now`)}
      send={(reason) => client('asked.change', { params: { area: area.id }, body: { kind, package: pack, name, on, callers: [...chosen], seen, reason } })}
      hasArrived={() => now !== null && now.version > seen && now.on === on && JSON.stringify(now.callers.map(({ key }) => key).sort()) === JSON.stringify([...chosen].sort())}
      said={() => t(`a2a.they.${way}.done`, { title })}
      onDone={done}
      close={close}
    >
      <p className="text-label">{t(way === 'close' ? 'a2a.they.close.more' : before.forPeople && !before.forPrograms ? 'a2a.they.open.people' : 'a2a.they.open.more')}</p>
      {way !== 'close' && <Callers area={area} offer={before} chosen={chosen} choose={setChosen} />}
    </Asking>
  )
}

function Callers({ area, offer, chosen, choose }: { area: AreaOfMe; offer: Offer; chosen: readonly string[]; choose(keys: readonly string[]): void }) {
  const { t } = useTexts()
  const known = useAnswer('asked.callers', { params: { area: area.id } })
  const [search, setSearch] = useState('')
  const words = lookedFor(search.trim())
  const all = useMemo(() => callersFor(offer, known.data?.callers ?? []), [offer, known.data])
  const shown = words === '' ? all : all.filter(({ key, name, clientId }) => chosen.includes(key) || [name, clientId ?? ''].some((text) => lookedFor(text).includes(words)))
  const toKeys = (
    <Link to={areaPath(area.id, 'access')} className="text-label underline underline-offset-2">
      {t('a2a.they.callers.add')}
    </Link>
  )
  return (
    <KnownPart known={known} isSecond>
      {all.length === 0 ? (
        <Notice>
          <p>{t('a2a.they.callers.none')}</p>
          {toKeys}
        </Notice>
      ) : (
        <Choices field="callers" label={t('a2a.they.who')} error={null}>
          {all.length > FEW_CALLERS && <input type="search" aria-label={t('a2a.they.callers.search')} placeholder={t('a2a.they.callers.search')} value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)} className={`mb-2 ${FIELD}`} />}
          <div className={all.length > FEW_CALLERS ? 'max-h-60 overflow-y-auto overscroll-contain' : ''}>
            {shown.map((one) => {
              const isChosen = chosen.includes(one.key)
              const cannot = !canAsk(offer, one)
              return (
                <label key={one.key} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0"
                    checked={isChosen}
                    disabled={!isChosen && (cannot || one.hasEnded)}
                    onChange={({ target }) => choose(target.checked ? [...chosen, one.key] : chosen.filter((key) => key !== one.key))}
                  />
                  <span className="min-w-0 wrap-anywhere">
                    {visible(one.name)}
                    <span className="block text-secondary">
                      {one.hasEnded ? t('a2a.they.callers.ended') : cannot ? t('a2a.they.callers.noPerson') : one.clientId !== null ? t('a2a.they.callers.client', { client: visible(one.clientId) }) : t('a2a.they.callers.key')}
                    </span>
                  </span>
                </label>
              )
            })}
            {shown.length === 0 && <p className="py-1 text-label">{t('a2a.they.callers.nothing')}</p>}
          </div>
          <p className="mt-2">{toKeys}</p>
        </Choices>
      )}
    </KnownPart>
  )
}

/** The card of one of them, who has asked it, and what was refused. */
function TheirCard({ area, offer, isRead, days, timeZone }: { area: AreaOfMe; offer: Offer; isRead: boolean; days: number; timeZone: string }) {
  const { t, language } = useTexts()
  const id = useId()
  const { asked, refused, release } = offer
  const cardOf = t(isRead ? 'a2a.they.card' : 'a2a.they.card.would', { title: visible(offer.title) })
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 border-t border-subtle pt-4">
      <h3 id={id} className="text-label-lg font-semibold wrap-anywhere">
        {cardOf}
      </h3>
      {release === null ? <p className="text-label">{t('a2a.they.gone')}</p> : <CardText area={area.id} offer={offer} name={cardOf} />}
      <h4 className="text-label font-medium">{t('a2a.they.askers', { count: days })}</h4>
      {asked.tasks === 0 ? (
        <p className="text-label text-secondary">{t('a2a.they.askers.none')}</p>
      ) : (
        <>
          <p className="text-label">{t(asked.failed === 0 ? 'a2a.they.tasks' : 'a2a.they.tasks.failed', { count: asked.tasks, failed: asked.failed })}</p>
          <ul className="space-y-1 text-label">
            {asked.by.map((one) => (
              <li key={one.key} className="wrap-anywhere">
                {t('a2a.they.asker', { name: visible(one.name), count: one.tasks, at: moment(one.lastAt) })}
              </li>
            ))}
          </ul>
        </>
      )}
      {refused.length > 0 && (
        <>
          <h4 className="text-label font-medium">{t('a2a.they.refused')}</h4>
          <ul className="space-y-2 text-label">
            {refused.map((one, index) => (
              <li key={index} className="wrap-anywhere">
                {t('a2a.they.refused.of', { name: one.name === null ? t('a2a.they.refused.unknown') : visible(one.name), count: one.count, at: moment(one.lastAt) })}
                {/* the Runtime speaks English */}
                <span lang="en" className="block text-secondary">
                  {visible(one.message)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function CardText({ area, offer: { kind, package: pack, name }, name: label }: { area: string; offer: Offer; name: string }) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const known = useAnswer('asked.card', { params: { area }, query: { kind, package: pack, name } })
  const { data } = known
  return (
    <KnownPart known={known} isSecond>
      {data && (
        <div className="space-y-3">
          <CopyText text={data.url} name={t('a2a.they.address')} label={t('a2a.they.address.copy')} copied="a2a.they.copied" notCopied="a2a.they.copied.not" />
          <pre role="group" aria-label={label} className="rounded-md border bg-fill-selected/40 px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
            <code>{visible(isWhole ? JSON.stringify(data.card, null, 2) : cardText(shortCard(data.card)))}</code>
          </pre>
          <Button aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
            {t(isWhole ? 'a2a.they.card.short' : 'a2a.they.card.whole')}
          </Button>
        </div>
      )}
    </KnownPart>
  )
}

const BECOMES = ['task', 'talk', 'input', 'cancel', 'artifact', 'callBack'] as const

/** What the words of the protocol mean here. */
export function Becomes({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const more: Partial<Record<(typeof BECOMES)[number], ReactNode>> = {
    callBack: isHere({ feature: 'programs' }, area) && maySee({ needs: 'webhooks.list' }, area.roles) && (
      <Link to={areaPath(area.id, 'programs')} className="underline underline-offset-2">
        {t('a2a.becomes.hosts')}
      </Link>
    ),
  }
  return (
    <section aria-labelledby="becomes" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="becomes" className="text-title">
        {t('a2a.becomes')}
      </h2>
      <table className="mt-3 w-full border-collapse text-start text-label">
        <thead>
          <tr className="border-b border-subtle text-secondary">
            <th scope="col" className="w-2/5 py-2 pe-3 text-start font-normal">
              {t('a2a.becomes.there')}
            </th>
            <th scope="col" className="py-2 text-start font-normal">
              {t('a2a.becomes.here')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-subtle">
          {BECOMES.map((one) => (
            <tr key={one} className="align-top">
              <th scope="row" className="py-2.5 pe-3 text-start font-normal">
                {t(`a2a.becomes.${one}`)}
              </th>
              <td className="py-2.5">
                {t(`a2a.becomes.${one}.here`)} {more[one]}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
