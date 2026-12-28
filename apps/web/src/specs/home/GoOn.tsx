/** "Go on where you were" on a project's home (SHL-4): the last four things that the person opened, with what each is now. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectOpened } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/specs-styles'
import { goOnEntries } from './opened'
import type { RecentEntry } from './recent'

export function GoOnView({ recents, opened, now, locale }: { recents: readonly RecentEntry[]; opened: ProjectOpened | null; now: number; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const entries = goOnEntries(recents, opened, t, now, locale)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col p-4 sm:px-5`} data-home-continue="">
      <h2 id={id} className="pb-2 text-label-lg font-semibold">{t('specs.project.goOn.title')}</h2>
      {entries.length === 0
        ? <p className="text-label-sm text-foreground/70" data-home-continue-empty="">{t('specs.project.continue.empty')}</p>
        : (
            <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
              {entries.map(({ id: entry, icon: Icon, itemKey, name, detail, isUrgent, href }) => (
                <li key={entry} className="relative flex min-w-0 items-start gap-2.5 py-2.5 max-sm:min-h-11 pointer-coarse:min-h-11" data-home-recent={entry}>
                  <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <ShellLink
                      href={href}
                      className="min-w-0 max-w-full rounded-sm text-label no-underline underline-offset-2 wrap-anywhere hover:underline after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent"
                      data-home-recent-link=""
                    >
                      {itemKey !== null && <><strong className="font-semibold">{itemKey}</strong> </>}
                      <span className={itemKey === null ? 'font-semibold' : undefined} {...nameProps(name, 300)} />
                    </ShellLink>
                    <span className={`min-w-0 text-label-sm wrap-anywhere ${isUrgent ? 'text-foreground' : 'text-muted-foreground'}`} data-home-recent-detail="" {...nameProps(detail, 120)} />
                  </div>
                </li>
              ))}
            </ul>
          )}
    </section>
  )
}
