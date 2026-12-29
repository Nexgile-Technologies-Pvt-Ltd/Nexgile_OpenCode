/** Loads the code of a page, or of a large part of one, and shows it. A mistake in one page leaves the frame around it, with the way to the other pages. */
import { Component, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import type { ConsolePage, ConsolePageProps } from '../pages/index.ts'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Waiting } from '../ui/Page.tsx'
import { Button } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'

const loaded = new Map<string, ComponentType<never>>()

type Opens<Props> = Props & { /** `path`: under which it is remembered that the code is there. */ page: Pick<ConsolePage, 'path'> & { load(): Promise<ComponentType<Props>> } }

/** Another page in the same place begins anew: what was loaded for the one before is not its code. */
export function OpenPage<Props extends object = ConsolePageProps>(props: Opens<Props>) {
  return <Opened<Props> key={props.page.path} {...props} />
}

function Opened<Props extends object>({ page, ...rest }: Opens<Props>) {
  const props = rest as unknown as Props
  const [Loaded, setLoaded] = useState<ComponentType<Props> | null>(() => (loaded.get(page.path) as ComponentType<Props> | undefined) ?? null)
  const [hasFailed, setFailed] = useState(false)
  const { voice } = useConsole()
  // its heading takes the focus then, and would cut off what is said about the press that led here
  const isComing = Loaded === null && !hasFailed
  useEffect(() => (isComing ? voice.hold() : undefined), [isComing, voice])
  useEffect(() => {
    if (Loaded) return
    let isGone = false
    page.load().then(
      (component) => {
        loaded.set(page.path, component as ComponentType<never>)
        if (!isGone) setLoaded(() => component)
      },
      () => {
        if (!isGone) setFailed(true)
      },
    )
    return () => {
      isGone = true
    }
  }, [page, Loaded])
  if (hasFailed) return <NotLoaded />
  if (!Loaded) return <Waiting />
  return (
    <PageGuard fallback={<Broken />}>
      <Loaded {...props} />
    </PageGuard>
  )
}

/** Its files are those of another version, or the Runtime is away. Loading everything anew loses nothing: this page never opened. */
function NotLoaded() {
  const { t } = useTexts()
  const { client, connection } = useConsole()
  const { awaySince } = useConnection()
  useEffect(() => {
    // Its answer, or that there is none, says which of the two it is
    client('me.get').catch(() => undefined)
    return connection.onBack(() => location.reload())
  }, [client, connection])
  return (
    <div role="alert">
      <Notice kind="bad" title={t('shell.pageNotLoaded')}>
        <p className="mb-3">{t(awaySince === null ? 'shell.pageNotLoaded.version' : 'shell.pageNotLoaded.away')}</p>
        <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
      </Notice>
    </div>
  )
}

function Broken() {
  const { t } = useTexts()
  return (
    <div role="alert">
      <Notice kind="bad" title={t('shell.pageBroken')}>
        <p className="mb-3">{t('shell.pageBroken.more')}</p>
        <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
      </Notice>
    </div>
  )
}

export class PageGuard extends Component<{ children: ReactNode; fallback: ReactNode }, { isBroken: boolean }> {
  override state = { isBroken: false }
  static getDerivedStateFromError(): { isBroken: boolean } {
    return { isBroken: true }
  }
  override render(): ReactNode {
    return this.state.isBroken ? this.props.fallback : this.props.children
  }
}
