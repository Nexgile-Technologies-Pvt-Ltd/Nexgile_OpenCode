/**
 * `React.lazy` for a page of Specs, which can be tried again (SHL-6). React keeps the failure of a `lazy` for as long as the tab is open: a
 * page that was opened without a network would stay "could not be loaded" with the network back. Here `tryFailedPagesAgain` gives each page
 * that did not arrive a new one. `PageCatch` calls it once the page has made room for its message: made in the middle of drawing, the new
 * one would be asked for at once, fail again, and so on without an end.
 *
 * `there` gives the page when something else has fetched it already (`shell/read-ahead.ts`): it is then drawn at once. A `lazy` waits
 * for its promise in any case, and what stands there meanwhile, a menu and a grey outline, would be drawn for nothing.
 *
 * A page of a project (`projectKey`) begins with its project: that is asked for as it is opened, not once its code is there.
 */
import { lazy, useState, type ComponentType } from 'react'
import { fetchCode } from '@nexgile/ui/lazy-part'
import { openReadAhead } from '../../shell/read-ahead'

const failed = new Set<() => void>()

export function tryFailedPagesAgain(): void {
  for (const again of failed) again()
  failed.clear()
}

type PageModule<P> = { default: ComponentType<P> }

export function lazyPage<P extends object>(load: () => Promise<PageModule<P>>, there: () => PageModule<P> | null = () => null): ComponentType<P> {
  const again = () => { Page = make() }
  const make = () => lazy(() => fetchCode(load).catch((error: unknown) => {
    failed.add(again)
    throw error
  })) as unknown as ComponentType<P>
  let Page = make()
  return function LazyPage(props: P) {
    // decided once for each time it is opened: another component in its place would begin the page anew
    const [Shown] = useState<ComponentType<P>>(() => {
      if ('projectKey' in props) openReadAhead()
      return there()?.default ?? Page
    })
    return <Shown {...props} />
  }
}
