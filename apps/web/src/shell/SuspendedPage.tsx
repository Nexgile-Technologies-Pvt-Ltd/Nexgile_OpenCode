/**
 * The page of an organisation an operator suspended (OPS-13 step 7): `OrgRoute` shows it instead of every
 * `/o/:orgSlug/…` page while the session marks the membership `suspended` (the organisation's routes answer 403
 * `org_suspended`). Its heading takes focus and its text is an alert, so a screen reader announces it (WEB-11). The
 * person's other organisations, when they have some that are not suspended, are linked below (the switcher in the
 * header lists them too). The support contact in the body becomes a link when OPS-09 publishes one.
 */
import { useOwnTranslation } from './own-installation'
import { usePageHeadingFocus } from './page-heading'
import { shellTitle, useWholeTitle } from './titles'

export interface SuspendedPageProps {
  orgName: string
  /** The person's organisations that are not suspended. */
  others: ReadonlyArray<{ slug: string; name: string }>
}

export function SuspendedPage({ orgName, others }: SuspendedPageProps) {
  const { t } = useOwnTranslation()
  const heading = usePageHeadingFocus()
  const title = t('web.suspended.title', { orgName })
  useWholeTitle(shellTitle(title, t('web.shell.productName')))
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-4 text-center font-sans">
      <div role="alert" className="flex max-w-md flex-col items-center gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
          {title}
        </h1>
        <p className="text-label-sm text-foreground/70">{t('web.suspended.body')}</p>
      </div>
      {others.length > 0 && (
        <div className="flex max-w-md flex-col items-center gap-1">
          <p className="text-label-sm text-foreground/70">{t('web.suspended.otherOrgs')}</p>
          <ul className="flex flex-col items-center gap-1">
            {others.map(o => (
              <li key={o.slug}>
                <a href={`/o/${encodeURIComponent(o.slug)}/agents`} className="text-label text-accent underline-offset-4 hover:underline">
                  {o.name}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
