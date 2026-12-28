/**
 * `React.lazy` for a page of Specs, which can be tried again (SHL-6). React keeps the failure of a `lazy` for as long as the tab is open: a
 * page that was opened without a network would stay "could not be loaded" with the network back. Here `tryFailedPagesAgain` gives each page
 * that did not arrive a new one. `PageCatch` calls it once the page has made room for its message: made in the middle of drawing, the new
 * one would be asked for at once, fail again, and so on without an end.
 */
import { lazy, type ComponentType } from 'react'

const failed = new Set<() => void>()

export function tryFailedPagesAgain(): void {
  for (const again of failed) again()
  failed.clear()
}

export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  const again = () => { Page = make() }
  const make = () => lazy(() => load().catch((error: unknown) => {
    failed.add(again)
    throw error
  })) as unknown as ComponentType<P>
  let Page = make()
  return function LazyPage(props: P) {
    return <Page {...props} />
  }
}
