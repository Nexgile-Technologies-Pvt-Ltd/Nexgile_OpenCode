/** Which page stands at which address, for whom. */
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { Answer } from './api/client.ts'
import { withLateTexts } from './i18n/index.ts'
import { areaToStartIn, beginsAtWork, hasWork, isHere, mayOpen, PAGES, type AreaOfMe } from './pages/index.ts'
import { CHOOSE_AREA } from './shell/choose-area.ts'
import { homeOf, withArea, withOwnNames } from './shell/areas.ts'
import { NoSuchPage } from './shell/NoSuchPage.tsx'
import { Frame, LanguageChoice } from './shell/Frame.tsx'
import { Notices } from './shell/Notices.tsx'
import { OpenPage, PageGuard } from './shell/OpenPage.tsx'
import { PART_OFF } from './shell/part-off.ts'
import { areaPath, pathAtWork } from './state/address.ts'
import { useAnswer, useConnection, useConsole, usePlace, useTexts } from './state/console.tsx'
import { leaveWithOthers, onlyFor } from './state/sign-out.ts'
import { ButtonLink } from './ui/Button.tsx'
import { ErrorNotice } from './ui/ErrorNotice.tsx'
import { PagesForTests } from './ui/ForTests.tsx'
import { Link } from './ui/Link.tsx'
import { Page, Waiting, WhosePages } from './ui/Page.tsx'
import { MAKER, PRODUCT } from './ui/product.ts'
import { VoiceBox } from './ui/Voice.tsx'

type Me = Answer<'me.get'>

/** The page behind the link in an email to somebody outside. */
const ANSWER = { path: 'answer', load: async () => (await withLateTexts(import('./outside/pages/AnswerPage.tsx'), 'answer', 'content.kind', 'files', 'inbox.done', 'inbox.field', 'inbox.files', 'inbox.limit', 'inbox.lost', 'inbox.no', 'inbox.problem', 'inbox.question', 'inbox.values', 'runs.head', 'unsure')).AnswerPage }

/** The pages for employees: they have a frame of their own, with nothing in it for whoever looks after an area. */
const WORK = { path: 'work', load: async () => (await withLateTexts(import('./work/WorkApp.tsx'), 'work')).WorkApp }
/** What is kept about somebody, in an area in which they have no role. */
const MINE = { path: 'memory/me', load: async () => (await withLateTexts(import('./memory/pages/MyMemory.tsx'), 'agents.list', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory', 'unsure')).MyMemory }
/** A page that is there, and not for the roles of this person. */
const OTHER_ROLE = { path: 'other-role', load: async () => (await withLateTexts(import('./shell/OtherRole.tsx'), 'otherRole')).OtherRole }
const SIGNED_IN_AGAIN = { path: 'signed-in-again', load: async () => (await withLateTexts(import('./shell/SignedInAgain.tsx'), 'shell.signedInAgain')).SignedInAgain }
const NO_ROLE = { path: 'no-role', load: async () => (await withLateTexts(import('./memory/pages/NoRole.tsx'), 'memories')).NoRole }

export function ConsoleApp() {
  return (
    <PageGuard isAll>
      <AtItsAddress />
    </PageGuard>
  )
}

function AtItsAddress() {
  const place = usePlace()
  // Outside of the first question who somebody is: one tab only says that the other one goes on, and somebody outside the company has no account
  return (
    <>
      <VoiceBox />
      {place.kind === 'signed_in' ? <Alone><OpenPage page={SIGNED_IN_AGAIN} /></Alone> : place.kind === 'outside' ? <OpenPage key={`${place.area} ${place.link}`} page={ANSWER} area={place.area} link={place.link} /> : <ForWhomever />}
    </>
  )
}

function ForWhomever() {
  // A role that is given or taken shows within a minute; the Runtime itself knows it at once
  const known = useAnswer('me.get', undefined, { every: 60_000 })
  const me = useMemo(() => ({ error: known.error, data: known.data && { ...known.data, areas: [...withOwnNames(known.data.areas)] } }), [known.data, known.error])
  const { signedOut } = useConnection()
  const { address } = useConsole()
  const place = usePlace()
  const first = useRef<string>()
  /** The areas whose pages for employees this window has shown. */
  const shown = useRef(new Set<string>()).current
  const names = useRef(new Map<string, string>()).current
  if (first.current === undefined && me.data) {
    first.current = me.data.id
    onlyFor(me.data.id)
    address.isFor(me.data.id)
  }
  // Another person signed in in another tab: nothing that the first one saw or wrote stays in this one
  const isOther = me.data !== undefined && me.data.id !== first.current
  useEffect(() => {
    if (isOther) location.reload()
  }, [isOther])
  const isIn = me.data !== undefined
  useEffect(() => (isIn ? leaveWithOthers(address.base) : undefined), [isIn])
  if (isOther) return null
  if (me.data) {
    for (const { id, name } of me.data.areas) names.set(id, name)
    const now = 'area' in place ? me.data.areas.find(({ id }) => id === place.area) : undefined
    const at = place.kind === 'work' ? now : undefined
    const lost = 'area' in place && !now ? names.get(place.area) : undefined
    if (at && hasWork(at)) shown.add(at.id)
    const isOff = at !== undefined && !hasWork(at) && shown.has(at.id)
    return (
      <>
        {place.kind === 'work' && (isOff || me.data.areas.some(hasWork)) ? <OpenPage page={WORK} me={me.data} place={place} isOff={isOff} lost={lost} /> : <ForPerson me={me.data} lost={lost} />}
        <WhenSignedOut />
      </>
    )
  }
  if (signedOut) return <SignIn />
  return me.error ? (
    <Alone>
      <ErrorNotice error={me.error} />
    </Alone>
  ) : (
    <Alone>
      <Starting />
    </Alone>
  )
}

/** The code of the window that says it comes after the first page, while the session is there. When it did not come then, it is asked for once more. */
function WhenSignedOut() {
  const { signedOut } = useConnection()
  const [Dialog, setDialog] = useState<ComponentType | null>(null)
  useEffect(() => {
    if (!Dialog) import('./shell/SignedOutDialog.tsx').then((file) => setDialog(() => file.SignedOutDialog), () => {})
  }, [signedOut])
  return Dialog && <Dialog />
}

/** A page without a frame. */
function Alone({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <Notices />
      <div className="mx-auto max-w-md px-4 py-[12vh]">
        <main>{children}</main>
        <footer className="mt-10">
          <LanguageChoice />
        </footer>
      </div>
    </div>
  )
}

function Starting() {
  const { t } = useTexts()
  const { saidSince } = useConnection()
  // whoever works on the pages for employees has never heard of a Console
  return <Page title={usePlace().kind === 'work' ? MAKER : PRODUCT}>{saidSince === null ? <Waiting /> : <p>{t('shell.startsWhenBack')}</p>}</Page>
}

function SignIn() {
  const { t } = useTexts()
  const { address } = useConsole()
  const to = address.here()
  return (
    <Alone>
      <Page title={PRODUCT}>
        <p className="mb-6">{t('shell.signIn.more')}</p>
        <ButtonLink look="main" href={`${address.base}sign-in${to === '/' ? '' : `?to=${encodeURIComponent(to)}`}`}>
          {t('shell.signIn')}
        </ButtonLink>
      </Page>
    </Alone>
  )
}

function ForPerson({ me, lost }: { me: Me; lost: string | undefined }) {
  const { address, memory, texts: { t } } = useConsole()
  const place = usePlace()
  const areas: readonly AreaOfMe[] = me.areas
  const area = place.kind === 'area' ? (areas.find((one) => one.id === place.area) ?? null) : null
  const ofArea = areas.length > 1 ? area?.name : undefined
  const whose = useMemo(() => ({ of: PRODUCT, area: ofArea }), [ofArea])
  const pages = area ? PAGES.filter((page) => mayOpen(page, area)) : []
  const wanted = place.kind === 'area' ? place.page : ''
  const page = pages.find((one) => one.path === wanted)
  /** The pages that this window has shown. */
  const shown = useRef(new Set<string>()).current
  if (area && page) shown.add(`${area.id} ${page.path}`)
  const isOff = area !== null && !page && shown.has(`${area.id} ${wanted}`) && !isHere(PAGES.find((one) => one.path === wanted)!, area)
  const other = area && !page && !beginsAtWork(area) ? PAGES.find((one) => one.path === wanted && (isHere(one, area) || (one.or !== undefined && isHere(one.or, area)))) : undefined

  // The start goes on to an area: the last one here, or the only one. The address without a page goes to the first page
  const last = memory.get('area')
  const start = place.kind === 'start' ? areaToStartIn(areas, last) : undefined
  // the emails about a stop led to a page of this name until January 2027. The stops stand above the agents
  const first = area && wanted === '' ? pages[0] : wanted === 'stops' ? pages.find((one) => one.path === 'agents') : undefined
  // an email or a bookmark leads whoever works on the pages for employees to the same thing there
  const atWork = area && beginsAtWork(area) ? pathAtWork(address.here(), area.id) : null
  const goTo = start ? homeOf(start) : (atWork ?? (area && first ? areaPath(area.id, first.path) : null))
  useEffect(() => {
    if (goTo !== null) address.go(goTo, { replace: true })
  }, [address, goTo])
  useEffect(() => {
    if (!area) return
    memory.set('area', area.id)
    memory.set('lastAreas', withArea(memory.get('lastAreas'), area.id))
  }, [area, memory])

  // what is kept about somebody they see also in an area in which they have no role any more. The Runtime says whether there is something
  const mine = place.kind === 'area' && area === null && place.page === 'memory' && place.rest[0] === 'me' ? place.area : null
  let content: ReactNode = null
  if (mine !== null) content = <OpenPage key={`${mine} mine`} page={MINE} area={{ id: mine, roles: [] }} me={me} path={areaPath(mine, 'memory', 'me')} />
  else if (areas.length === 0) content = <OpenPage page={NO_ROLE} me={me} />
  else if (lost !== undefined) content = <OpenPage page={CHOOSE_AREA} areas={areas} lost={lost} />
  else if (goTo !== null) content = null
  else if (area && page && place.kind === 'area') content = <OpenPage key={`${area.id} ${page.path}`} page={page} area={area} me={me} rest={place.rest} />
  else if (place.kind === 'start') content = <OpenPage page={CHOOSE_AREA} areas={areas} />
  else if (place.kind === 'area' && area === null) content = <OpenPage page={CHOOSE_AREA} areas={areas} isUnknown />
  else if (isOff) content = <OpenPage page={PART_OFF} />
  // a page of somebody with another role. Whoever works on the pages for employees knows neither these pages nor their roles
  else content = other && area ? <OpenPage key={`${area.id} ${other.path} other`} page={OTHER_ROLE} area={area} me={me} wanted={other} /> : <NoSuchPage />
  return (
    <Frame me={me} area={area} page={page?.path ?? ''}>
      <WhosePages value={whose}>
        <PagesForTests value={area?.isForTests === true}><PageGuard>{content}</PageGuard></PagesForTests>
      </WhosePages>
    </Frame>
  )
}
