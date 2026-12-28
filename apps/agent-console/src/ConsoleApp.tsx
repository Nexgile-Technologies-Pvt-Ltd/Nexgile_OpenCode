/** Which page stands at which address, for whom. */
import { useEffect, useRef, type ReactNode } from 'react'
import type { Answer } from './api/client.ts'
import { isHere, maySee, PAGES, type AreaOfMe } from './pages/index.ts'
import { Frame, LanguageChoice } from './shell/Frame.tsx'
import { Notices, SignedOutDialog } from './shell/Notices.tsx'
import { OpenPage, PageGuard } from './shell/OpenPage.tsx'
import { areaPath } from './state/address.ts'
import { useAnswer, useConnection, useConsole, usePlace, useTexts } from './state/console.tsx'
import { ButtonLink } from './ui/Button.tsx'
import { ErrorNotice } from './ui/ErrorNotice.tsx'
import { Link } from './ui/Link.tsx'
import { Page, Waiting } from './ui/Page.tsx'
import { PRODUCT } from './ui/product.ts'
import { VoiceBox } from './ui/Voice.tsx'

type Me = Answer<'me.get'>

/** The page behind the link in an email to somebody outside. */
const ANSWER = { path: 'answer', load: async () => (await import('./outside/pages/AnswerPage.tsx')).AnswerPage }

export function ConsoleApp() {
  const place = usePlace()
  // Outside of the first question who somebody is: one tab only says that the other one goes on, and somebody outside the company has no account
  return (
    <>
      <VoiceBox />
      {place.kind === 'signed_in' ? <SignedInAgain /> : place.kind === 'outside' ? <OpenPage key={`${place.area} ${place.link}`} page={ANSWER} area={place.area} link={place.link} /> : <ForWhomever />}
    </>
  )
}

function ForWhomever() {
  // A role that is given or taken shows within a minute; the Runtime itself knows it at once
  const me = useAnswer('me.get', undefined, { every: 60_000 })
  const { signedOut } = useConnection()
  const first = useRef<string>()
  first.current ??= me.data?.id
  // Another person signed in in another tab: nothing that the first one saw or wrote stays in this one
  const isOther = me.data !== undefined && me.data.id !== first.current
  useEffect(() => {
    if (isOther) location.reload()
  }, [isOther])
  if (isOther) return null
  if (me.data) {
    return (
      <>
        <ForPerson me={me.data} />
        <SignedOutDialog />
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
  const { awaySince } = useConnection()
  return <Page title={PRODUCT}>{awaySince === null ? <Waiting /> : <p>{t('shell.startsWhenBack')}</p>}</Page>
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

function SignedInAgain() {
  const { t } = useTexts()
  return (
    <Alone>
      <Page title={t('shell.signedInAgain')}>
        <p className="mb-6">{t('shell.signedInAgain.more')}</p>
        <Link to="" className="underline">
          {t('shell.toStart')}
        </Link>
      </Page>
    </Alone>
  )
}

function ForPerson({ me }: { me: Me }) {
  const { address, memory, texts: { t } } = useConsole()
  const place = usePlace()
  const areas: readonly AreaOfMe[] = me.areas
  const area = place.kind === 'area' ? (areas.find((one) => one.id === place.area) ?? null) : null
  const pages = area ? PAGES.filter((page) => maySee(page, area.roles) && isHere(page, area)) : []
  const wanted = place.kind === 'area' ? place.page : ''
  const page = pages.find((one) => one.path === wanted)

  // The start goes on to an area: the last one here, or the only one. The address without a page goes to the first page
  const last = memory.get('area')
  const start = place.kind === 'start' ? (areas.find((one) => one.id === last) ?? (areas.length === 1 ? areas[0] : undefined)) : undefined
  const first = area && wanted === '' ? pages[0] : undefined
  const goTo = start ? areaPath(start.id) : area && first ? areaPath(area.id, first.path) : null
  useEffect(() => {
    if (goTo !== null) address.go(goTo, { replace: true })
  }, [address, goTo])
  useEffect(() => {
    if (area) memory.set('area', area.id)
  }, [area, memory])

  let content: ReactNode = null
  if (areas.length === 0) content = <NoRole me={me} />
  else if (goTo !== null) content = null
  else if (area && page && place.kind === 'area') content = <OpenPage key={`${area.id} ${page.path}`} page={page} area={area} me={me} rest={place.rest} />
  else if (place.kind === 'start') content = <Areas title={t('shell.chooseArea')} areas={areas} />
  else if (place.kind === 'area' && area === null) content = <Areas title={t('shell.noSuchArea')} areas={areas} />
  else content = <NoSuchPage />
  return (
    <Frame me={me} area={area} page={page?.path ?? ''}>
      <PageGuard fallback={null}>{content}</PageGuard>
    </Frame>
  )
}

function NoRole({ me }: { me: Me }) {
  const { t } = useTexts()
  return (
    <Page title={t('shell.noRole')}>
      <p className="mb-4 max-w-prose">{t('shell.noRole.more')}</p>
      <p className="break-all">{me.email ?? me.id}</p>
    </Page>
  )
}

function Areas({ title, areas }: { title: string; areas: readonly AreaOfMe[] }) {
  return (
    <Page title={title}>
      <ul className="max-w-prose divide-y divide-subtle rounded-lg border">
        {areas.map(({ id, name }) => (
          <li key={id}>
            <Link to={areaPath(id)} className="block px-4 py-3 break-words hover:bg-fill-hover">
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  )
}

function NoSuchPage() {
  const { t } = useTexts()
  return (
    <Page title={t('shell.noSuchPage')}>
      <p>{t('shell.noSuchPage.more')}</p>
    </Page>
  )
}
