/**
 * `React.lazy` for a part of the app that is fetched when it is first shown (a preview, an editor, a settings page).
 *
 * In the browser that can fail while the rest of the app is fine: there is no network for a moment, or a release took
 * away the file that this page still asks for. With `React.lazy` alone the error goes up to the root of the app, and
 * the whole window, with the text somebody is writing, is replaced by "Something went wrong". Here only the part is
 * missing: it says so, offers to reload the page and, over the app (a part with `onClose`), can be closed.
 */
import * as React from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { lostFiles } from './lost-files'

/** Whether code of the app did not arrive: the words of Chromium, Firefox, WebKit and Vite for a failed `import()`. */
export function isLoadFailure(error: unknown): boolean {
  return error instanceof Error && /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(error.message)
}

/** How long after a failure the code is asked for again. */
const AGAIN_AFTER_MS = [400, 1_500]
const later = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

/**
 * Fetches code of the app, and asks again when it did not arrive. A laptop that goes from the office's network to the phone's, or whose VPN
 * connects, loses every request that is under way (`ERR_NETWORK_CHANGED`), and the next one goes through: no reason to tell anybody that a
 * page could not be loaded. Without any network the caller hears it at once. `ask` goes first each time: see `lost-files.ts`.
 */
export async function fetchCode<T>(load: () => Promise<T>, wait: (ms: number) => Promise<void> = later, ask: () => Promise<void> = () => lostFiles.askAgain()): Promise<T> {
  for (const ms of AGAIN_AFTER_MS) {
    try {
      await ask()
      return await load()
    } catch (error) {
      if (!isLoadFailure(error) || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw error
    }
    await wait(ms)
  }
  await ask()
  return load()
}

/** Whether the files themselves do not arrive, asked now and for no longer than `longestMs`; else a new load of the page helps. */
export async function filesAreMissing(longestMs = 5_000): Promise<boolean> {
  await Promise.race([lostFiles.askAgain(), later(longestMs)])
  return lostFiles.areMissing
}

/** `React.lazy` with `fetchCode`, for a page whose failure the app reports in the page's place. */
export const lazyCode = <T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>): React.LazyExoticComponent<T> => React.lazy(() => fetchCode(load))

const BUTTON = 'rounded-md px-3 py-1.5 text-label font-medium'

/** What stands in a part's place. It gets the part's own props: with `onClose` it lies over the app as the part would. */
export function PartNotLoaded({ onClose, isOpen, onReload = () => window.location.reload() }: { onClose?: () => void; isOpen?: boolean; onReload?: () => void }) {
  const { t } = useTranslation()
  if (isOpen === false) return null
  const title = t('crash.partNotLoadedTitle')
  const hint = t('crash.partNotLoaded')
  const reload = (
    <button type="button" onClick={onReload} className={cn(BUTTON, 'bg-accent-solid text-on-accent')}>
      {t('crash.reload')}
    </button>
  )
  if (!onClose) {
    return (
      <div role="alert" className="flex h-full min-h-24 w-full flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="text-label font-medium text-foreground">{title}</p>
        <p className="text-label-sm text-secondary">{hint}</p>
        {reload}
      </div>
    )
  }
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-modal bg-black/30" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-background p-5 text-foreground shadow-modal-small">
          <Dialog.Title className="text-label font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="mt-1 text-label-sm text-secondary">{hint}</Dialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={cn(BUTTON, 'border border-border')}>{t('common.close')}</button>
            {reload}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/**
 * Stands in the place of a part that did not arrive. React keeps the answer of a `lazy` for as long as the tab is open, so the part is asked for
 * here once more: when the network is back, and when somebody opens it the next time.
 */
function partAfterAll<T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>, isQuiet: boolean): React.ForwardRefExoticComponent<any> {
  let Arrived: T | null = null
  let isNew = true
  return React.forwardRef<unknown, React.ComponentProps<T> & { onClose?: () => void; isOpen?: boolean }>(function PartAfterAll(props, ref) {
    const [Part, setPart] = React.useState<T | null>(() => Arrived)
    /** The first time it has just been asked for. */
    const [isAsking, setAsking] = React.useState(!isNew)
    const isOpen = props.isOpen !== false
    React.useEffect(() => {
      if (Part || !isOpen) return
      let isHere = true
      const ask = async () => {
        try {
          const { default: part } = await fetchCode(load)
          Arrived = part
          if (isHere) setPart(() => part)
        } catch (error) {
          // an error of the part's own code is the app's to report
          if (isHere) setAsking(() => { if (isLoadFailure(error)) return false; throw error })
        }
      }
      if (!isNew) {
        setAsking(true)
        void ask()
      }
      isNew = false
      window.addEventListener('online', ask)
      return () => {
        isHere = false
        window.removeEventListener('online', ask)
      }
    }, [Part, isOpen])
    if (Part) return <Part {...props as any} ref={ref} />
    return isAsking || isQuiet ? null : <PartNotLoaded {...props} />
  })
}

/** `isQuiet`: a note that has nothing to say most of the time. Nobody misses it, so nothing stands in its place until it comes. */
export function lazyPart<T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>, { isQuiet = false }: { isQuiet?: boolean } = {}): React.LazyExoticComponent<T> {
  return React.lazy(() => fetchCode(load).catch((error: unknown): { default: T } => {
    // An error of the part's own code is the app's to report
    if (!isLoadFailure(error)) throw error
    return { default: partAfterAll(load, isQuiet) as unknown as T }
  }))
}
