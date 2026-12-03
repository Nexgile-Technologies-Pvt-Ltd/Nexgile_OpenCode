/**
 * The route announcer (WEB-12 step 5): a polite live region that reads the new page's title after a route change.
 * WEB-01 moves focus to the page's heading, which most screen readers read; this names the page for those that do
 * not. Rendered once by `ShellApp`, before any change, so the region exists when its text changes. The titles come
 * from `titles.ts`.
 */
import { useAnnouncedTitle } from './titles'

export function RouteAnnouncer() {
  const title = useAnnouncedTitle()
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-route-announcer="">
      {title}
    </div>
  )
}
