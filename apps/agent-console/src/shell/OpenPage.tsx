/** Loads the code of a page, or of a large part of one, and shows it. A mistake in one page leaves the frame around it, with the way to the other pages. */
import { Component, useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import type { ConsolePage, ConsolePageProps } from '../pages/index.ts'
import { FromHere, useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Waiting } from '../ui/Page.tsx'
import { Button } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'

const loaded = new Map<string, ComponentType<never>>()
/** One request may get lost. So its code is asked for once more, after this time, before the page says that it does not come. */
const AGAIN_MS = 1000

type Opens<Props> = Props & { /** `path`: under which it is remembered that the code is there. */ page: Pick<ConsolePage, 'path'> & { load(): Promise<ComponentType<Props>> }; /** Its code is there, and it stands on the page. */ onShown?(): void; /** Nothing stands in its place until its code is there: a part that is often empty, or small in a row that has its height already. */ isQuiet?: boolean }

/** Another page in the same place begins anew: what was loaded for the one before is not its code. */
export function OpenPage<Props extends object = ConsolePageProps>(props: Opens<Props>) {
  return <Opened<Props> key={props.page.path} {...props} />
}

function Opened<Props extends object>({ page, onShown, isQuiet = false, ...rest }: Opens<Props>) {
  const props = rest as unknown as Props
  const [Loaded, setLoaded] = useState<ComponentType<Props> | null>(() => (loaded.get(page.path) as ComponentType<Props> | undefined) ?? null)
  const [hasFailed, setFailed] = useState(false)
  const { leaving } = useConsole()
  /** Whether its code came. */
  const load = useCallback(
    () =>
      page.load().then(
        (component) => {
          loaded.set(page.path, component as ComponentType<never>)
          setLoaded(() => component)
          return true
        },
        () => false,
      ),
    [page],
  )
  useEffect(() => {
    if (Loaded) return
    let isGone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let forget: (() => void) | undefined
    const ask = async (isLast: boolean): Promise<void> => {
      if ((await load()) || isGone) return
      // Whoever goes to another page broke it off themselves
      if (leaving.isNow) forget = leaving.whenHere(() => void ask(isLast))
      else if (isLast) setFailed(true)
      else timer = setTimeout(() => void ask(true), AGAIN_MS)
    }
    void ask(false)
    return () => {
      isGone = true
      clearTimeout(timer)
      forget?.()
    }
  }, [load, Loaded])
  useEffect(() => {
    if (Loaded) onShown?.()
  }, [Loaded])
  if (!Loaded) return hasFailed ? <NotLoaded again={load} /> : isQuiet ? null : <Waiting />
  return (
    <PageGuard>
      <FromHere>
        <Loaded {...props} />
      </FromHere>
    </PageGuard>
  )
}

/** Its files are those of another version, or the Runtime is away. Loading everything anew loses nothing: this page never opened. `again`: asks for its code alone. */
function NotLoaded({ again }: { again(): Promise<boolean> }) {
  const { t } = useTexts()
  const { client, connection, leaving } = useConsole()
  const { awaySince } = useConnection()
  useEffect(() => {
    let isGone = false
    // Its answer, or that there is none, says which of the two it is. Where it answers, what got lost on the way comes now
    client('me.get').then(() => { if (!isGone) void again() }, () => undefined)
    let forget: (() => void) | undefined
    const off = connection.onBack(async () => {
      // The Runtime is back with another version
      if ((await again()) || isGone) return
      forget?.()
      forget = leaving.whenHere(() => location.reload())
    })
    return () => {
      isGone = true
      off()
      forget?.()
    }
  }, [client, connection, leaving, again])
  return (
    <div role="alert">
      <Notice kind="bad" title={t('shell.pageNotLoaded')}>
        <p className="mb-3">{t(awaySince === null ? 'shell.pageNotLoaded.version' : 'shell.pageNotLoaded.away')}</p>
        <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
      </Notice>
    </div>
  )
}

/** `isAll`: nothing else stands there any more. */
function Broken({ number, isAll }: { number: string | null; isAll: boolean }) {
  const { t } = useTexts()
  return (
    <div role="alert" className={isAll ? 'mx-auto max-w-md px-4 py-[12vh]' : undefined}>
      <Notice kind="bad" title={t('shell.pageBroken')}>
        <p className="mb-3">{t(isAll ? 'shell.pageBroken.all' : 'shell.pageBroken.more')}</p>
        {number !== null && <p className="mb-3 wrap-anywhere text-secondary select-all">{t('shell.error.number', { number })}</p>}
        <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
      </Notice>
    </div>
  )
}

interface Guards {
  children: ReactNode
  /** Nothing is missing without it, so nothing stands in its place. */
  isQuiet?: boolean
  isAll?: boolean
}

/** A mistake in what is below leaves the rest of the page. No request has failed, so the Runtime would not know of it: it is told, and says under which number it stands in its log. */
export function PageGuard({ children, isQuiet = false, isAll = false }: Guards) {
  const shared = useConsole()
  const [number, setNumber] = useState<string | null>(null)
  const tell = (error: unknown): void => void import('./broken.ts').then(({ tellBroken }) => tellBroken(shared, error, { isGone: true })).then(setNumber, () => {})
  return <Guard fallback={isQuiet ? null : <Broken number={number} isAll={isAll} />} tell={tell}>{children}</Guard>
}

class Guard extends Component<{ children: ReactNode; fallback: ReactNode; tell(error: unknown): void }, { isBroken: boolean }> {
  override state = { isBroken: false }
  static getDerivedStateFromError(): { isBroken: boolean } {
    return { isBroken: true }
  }
  override componentDidCatch(error: unknown): void {
    this.props.tell(error)
  }
  override render(): ReactNode {
    return this.state.isBroken ? this.props.fallback : this.props.children
  }
}
