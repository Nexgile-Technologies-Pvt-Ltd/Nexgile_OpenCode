/** Where something of the person is: each place with how far the program is, what was found there, and what a person says about it. */
import { useRef, useState } from 'react'
import { pathTo as addressPath } from '../../event-addresses/asked.ts'
import { areaPath } from '../../state/address.ts'
import { listPath } from '../../start-lists/paths.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import type { Texts } from '../../i18n/index.ts'
import { addressOf } from '../../runs/filter.ts'
import { useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { type Decision, decisionsOf, type Find, type LookedPlace, madeIn } from '../words.ts'
import { CopyLink, LookAgain, NotDone, type PartProps, Refused, Step } from './RequestPage.tsx'

const sum = ({ found }: LookedPlace): number => Object.values(found).reduce((all, count) => all + count, 0)

export function WhereItIs(parts: PartProps) {
  const { t, language } = useTexts()
  const { request } = parts
  const { places, work, mayChange, state, what, after } = request
  const { looked, events, accounts } = places!
  const number = (of: number): string => new Intl.NumberFormat(language).format(of)
  const all = looked.reduce((sums, place) => sums + sum(place), 0)
  const isDone = looked.every((place) => place.state === 'looked') && work !== 'look'
  const undecided = looked.reduce((sums, { found }) => sums + found.found, 0)
  const mayDecide = decisionsOf(what).length > 0
  return (
    <Step id="places" name={t('requests.step.places')} more={mayChange && <span className="flex flex-wrap gap-2">{isDone && all > 0 && <CopyLink {...parts} />}{state === 'open' && <LookAgain {...parts} />}</span>}>
      <p className="text-label text-secondary">{t(`requests.places.${what as 'know' | 'copy' | 'correct' | 'delete' | 'explain'}`)}</p>
      {isDone && all === 0 && <Notice title={t('requests.places.nothing')} data-nothing="" />}
      {isDone && what === 'delete' && undecided === 0 && all > 0 && work === null && looked.every(({ found }) => found.delete === 0) && <Notice kind="good" title={t('requests.places.decided')} />}
      {after !== null && <p className="text-label" data-after="">{t('requests.places.after', { at: momentIn(language, Date.parse(after)) })}</p>}
      <ul role="list" className="space-y-3">
        {looked.map((place) => <li key={place.place}><OnePlace {...parts} place={place} mayDecide={mayDecide && mayChange} /></li>)}
      </ul>
      {(events ?? 0) > 0 && <p className="text-label" data-events={String(events)}>{t('requests.events', { count: events!, number: number(events!) })}</p>}
      {(accounts ?? 0) > 0 && <p className="text-label" data-accounts={String(accounts)}>{t('requests.accounts', { count: accounts!, number: number(accounts!) })}</p>}
    </Step>
  )
}

function OnePlace({ area, request, at, refresh, place: one, mayDecide }: PartProps & { place: LookedPlace; mayDecide: boolean }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { place, state, found, seen, of, notRead, at: lookedAt } = one
  const { number, version, what } = request
  const total = sum(one)
  const name = t(`requests.place.${place}`)
  const count = (many: number): string => new Intl.NumberFormat(language).format(many)
  const said = state === 'waits' ? t('requests.place.waits') : state === 'failed' ? t('requests.place.failed') : state === 'looks' ? (of ? t('requests.place.looks.of', { seen: count(seen ?? 0), of: count(of) }) : t('requests.place.looks')) : total === 0 ? t('requests.place.nothing') : t('requests.place.found', { count: total, number: count(total) })
  // where nobody has to decide, what was found is not open
  const isDecided = what === 'delete' || what === 'correct'
  const parts = (['found', 'delete', 'gone', 'right', 'stays', 'not_them'] as const).filter((is) => found[is] > 0 && (is !== 'found' || isDecided))
  const isMany = mayDecide && found.found > 1 && state === 'looked'
  /** Everything that this person has seen here, and nothing that another search has found since they opened the question. */
  const saw = useSaw(version)
  // over once the request is known as it is now, see `send` below
  const all = (as: Decision) => async () => {
    await saw.send((version) => client('person_requests.decide', { params: { area: area.id, request: number }, body: { version, place, ids: null, as } }))
    await refresh()
  }
  return (
    <section aria-label={name} className="rounded-md border px-3 py-3" data-place={place} data-place-state={state}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 tabIndex={-1} className="min-w-0 text-label font-semibold">{name}</h3>
        <span className="text-label text-secondary">{said}</span>
      </div>
      <p className="text-label text-secondary">{t(`requests.place.${place}.more`)}</p>
      {state === 'failed' && lookedAt !== null && <p className="text-label text-destructive">{t('requests.place.failed.more', { at: momentIn(language, Date.parse(lookedAt)) })}</p>}
      {notRead > 0 && <p className="mt-1 text-label" data-not-read={String(notRead)}>{t('requests.place.notRead', { count: notRead, number: count(notRead) })}</p>}
      {total > 0 && mayDecide && parts.length > 0 && <p className="mt-2 flex flex-wrap gap-1.5">{parts.map((is) => <Pill key={is} tone={TONES[is]}>{t(`requests.find.${is}.count`, { number: count(found[is]) })}</Pill>)}</p>}
      {isMany && (
        <div className="mt-2 flex flex-wrap gap-2">
          {decisionsOf(what).filter((as) => as !== 'not_them').map((as) => (
            <ReasonDialog
              key={as} confirmLook={as === 'delete' ? 'danger' : 'main'} label={t(`requests.all.${as as 'delete' | 'right' | 'stays'}`, { number: count(found.found) })} named={`${t(`requests.all.${as as 'delete' | 'right' | 'stays'}`, { number: count(found.found) })}: ${name}`}
              title={t(`requests.all.${as as 'delete' | 'right' | 'stays'}.title`, { count: found.found, number: count(found.found), place: name })} confirm={t(`requests.do.${as}`)} reasonLabel={null}
              onOpen={saw.open} send={all(as)} failed={(failure) => <NotDone {...failure} />} refresh={refresh} at={at} hasArrived={() => found.found === 0}
              said={() => t('requests.decided')} onDone={refresh} goesAway={() => document.querySelector<HTMLElement>(`[data-place="${place}"] h3`)}
            >
              {as === 'delete' && <p className="text-label">{t('requests.delete.more')}</p>}
            </ReasonDialog>
          ))}
        </div>
      )}
      {total > 0 && <Finds area={area} request={request} at={at} refresh={refresh} place={one} mayDecide={mayDecide} />}
    </section>
  )
}
const TONES: Record<Find['state'], PillTone> = { found: 'info', delete: 'info', gone: 'good', right: 'good', stays: 'none', not_them: 'none' }

function Finds({ area, request, refresh, place: { place }, mayDecide }: Omit<PartProps, 'act'> & { place: LookedPlace; mayDecide: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [after, setAfter] = useState('')
  const known = useAnswer('person_requests.finds', { params: { area: area.id, request: request.number }, query: { place, ...(after && { after }) } }, { every: request.work === null ? 15_000 : 2_000 })
  const list = useRef<HTMLUListElement>(null)
  // the counts of the request belong to it
  const both = async (): Promise<void> => {
    await Promise.all([refresh(), known.refresh()])
  }
  const act = useActWith({ ...known, refresh: both }, { unsure: 'requests.unsure', refused: (error) => <Refused error={error} /> })
  // it is over once the request is known as it is now: the next decision names that state, and would be refused otherwise as if somebody else had been faster
  const send = (id: string, as: Decision | 'found', version = request.version) => async () => {
    await client('person_requests.decide', { params: { area: area.id, request: request.number }, body: { version, place, ids: [id], as } })
    await refresh()
  }
  const saw = useSaw(request.version)
  const focusOn = (id: string): void => [...(list.current?.querySelectorAll<HTMLElement>('[data-find]') ?? [])].find((row) => row.dataset.find === id)?.querySelector<HTMLElement>('[tabindex]')?.focus()
  const { data } = known
  return (
    <div className="mt-3">
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {act.trouble}
            <ul role="list" ref={list} className="divide-y border-t">
              {data.finds.map((find) => {
                const { id, state, what } = find
                const name = nameOf(t, find)
                const decide = (as: Decision | 'found'): void => void act.run(send(id, as), { isDone: (now) => now.finds.some((one) => one.id === id && one.state === as), said: t('requests.decided'), onDone: () => focusOn(id) })
                return (
                  <li key={id} data-find={id} data-find-state={state} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5">
                    <div className="min-w-0 flex-1 basis-60 text-label">
                      <p tabIndex={-1} className="font-medium wrap-anywhere"><FindName area={area} find={find} name={name} /></p>
                      <Meta find={find} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {mayDecide && state !== 'found' && <Pill tone={TONES[state]}>{t(`requests.find.${state}`)}</Pill>}
                      {mayDecide && what !== null && state === 'found' && decisionsOf(request.what).map((as) => (as === 'delete' ? (
                        <ReasonDialog
                          key={as} confirmLook="danger" label={t('requests.do.delete')} named={`${t('requests.do.delete')}: ${name}`} title={t('requests.delete.title', { name })} confirm={t('requests.do.delete')} reasonLabel={null}
                          onOpen={saw.open} send={() => saw.send((version) => send(id, as, version)())} failed={(failure) => <NotDone {...failure} />} refresh={() => void both()} at={known.at} hasArrived={() => state !== 'found'}
                          said={() => t('requests.decided')} onDone={() => void both()} goesAway={() => [...(list.current?.querySelectorAll<HTMLElement>('[data-find]') ?? [])].find((row) => row.dataset.find === id)?.querySelector<HTMLElement>('[tabindex]') ?? null}
                        >
                          <p className="text-label">{t(place === 'cases' ? 'requests.delete.case' : 'requests.delete.more')}</p>
                        </ReasonDialog>
                      ) : <Button key={as} disabled={act.isBusy} aria-label={`${t(`requests.do.${as}`)}: ${name}`} onClick={() => decide(as)}>{t(`requests.do.${as}`)}</Button>))}
                      {mayDecide && what !== null && state !== 'found' && state !== 'gone' && request.state !== 'over' && <Button disabled={act.isBusy} aria-label={`${t('requests.do.found')}: ${name}`} onClick={() => decide('found')}>{t('requests.do.found')}</Button>}
                    </div>
                  </li>
                )
              })}
            </ul>
            <ListPages label={t('requests.finds.pages', { place: t(`requests.place.${place}`) })} back={after ? { text: t('requests.toBegin'), go: () => setAfter('') } : null} on={data.next === null ? null : { text: t('agents.list.more'), go: () => setAfter(data.next!) }} />
          </>
        )}
      </KnownPart>
    </div>
  )
}

/** What it is, and what it is called there: `Case 4711`. A document of others has no name for this person. */
function nameOf(t: Texts['t'], { what, owner }: Find): string {
  if (what === null) return owner === null ? t('requests.find.closed') : t('requests.find.closed.owner', { owner: visible(owner) })
  if (what.kind === 'line') return t('requests.find.line', { list: visible(what.name ?? ''), line: what.line ?? 0 })
  return what.name === null ? t(`requests.find.kind.${what.kind}`) : t('requests.find.name', { kind: t(`requests.find.kind.${what.kind}`), name: visible(what.name) })
}

function FindName({ area, find: { what, state }, name }: { area: PartProps['area']; find: Find; name: string }) {
  const to = what === null || state === 'gone' ? null : wayTo(area.id, what)
  return to === null ? <bdi>{name}</bdi> : <Link to={to} className="underline underline-offset-2"><bdi>{name}</bdi></Link>
}
function wayTo(area: string, { kind, name, package: packageId, id, arrival, line }: NonNullable<Find['what']>): string | null {
  switch (kind) {
    case 'case': return areaPath(area, 'runs') + addressOf({ ...(packageId !== null && { package: packageId }), ...(name !== null && { case: name }) })
    case 'memory': case 'proposal': return id === null ? null : areaPath(area, 'memory', id)
    case 'entry': return id === null ? null : areaPath(area, 'memory', 'values', id)
    case 'document': case 'question': return id === null ? null : areaPath(area, 'knowledge-bases', id)
    case 'line': return id === null || line === null ? null : listPath(area, id, line > 1 ? { after: String(line - 1) } : {})
    case 'message': return id === null ? null : addressPath(area, { open: { kind: 'address', address: id, event: arrival ?? '' } })
    default: return null
  }
}

/** Where it stands, since when, and why it is still there. */
function Meta({ find: { what, why, tries, state } }: { find: Find }) {
  const { t, language } = useTexts()
  if (what === null) return null
  const words = [
    ...madeIn(what).map(visible), what.at !== null && momentIn(language, Date.parse(what.at)),
    what.kind === 'memory' && t(what.isAbout ? 'requests.find.about' : 'requests.find.names'), what.isOpen && state !== 'gone' && t('requests.find.open'),
  ].filter((one) => one !== false)
  return (
    <>
      <p className="text-secondary wrap-anywhere">{words.join(' · ')}</p>
      {why !== null && state !== 'found' && state !== 'stays' && state !== 'not_them' && <p className="mt-0.5" data-why={why}>{t(`requests.whyStill.${why}`)}{why === 'away' && tries > 1 ? ` ${t('requests.whyStill.tries', { number: String(tries) })}` : ''}</p>}
    </>
  )
}
