/**
 * "Go on where you were" on a project's home (SHL-4): the last four things that the person opened, with what each is now. Somebody who has
 * opened next to nothing here reads **Where to begin** (QAL, `begin.ts`), below what they opened or instead of it.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles, type LucideIcon } from 'lucide-react'
import type { ProjectOpened } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { ShellLink, SkeletonRows } from '../components/parts'
import { SPECS_PANEL } from '../components/specs-styles'
import { beginEntries, type BeginOf } from './begin'
import { goOnEntries } from './opened'
import type { RecentEntry } from './recent'

const LINK =
  'min-w-0 max-w-full rounded-sm text-label no-underline underline-offset-2 wrap-anywhere hover:underline after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent'

function Row({ icon: Icon, children, detail, isUrgent = false, ...rest }: { icon: LucideIcon; children: ReactNode; detail: string; isUrgent?: boolean; 'data-home-recent'?: string; 'data-home-begin'?: string }) {
  return (
    <li className="relative flex min-w-0 items-start gap-2.5 py-2.5 max-sm:min-h-11 pointer-coarse:min-h-11" {...rest}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        {children}
        <span className={`min-w-0 text-label-sm wrap-anywhere ${isUrgent ? 'text-foreground' : 'text-muted-foreground'}`} data-home-recent-detail="" {...nameProps(detail, 120)} />
      </div>
    </li>
  )
}

export interface GoOnViewProps extends Pick<BeginOf, 'place' | 'project' | 'now' | 'locale'> {
  recents: readonly RecentEntry[]
  opened: ProjectOpened | null
  /** The server answered what they are now, or failed to. */
  isAsked: boolean
  /** Opens the agent with the question ready; null for who may not ask it. */
  onShowAround: ((from: Element | null) => void) | null
}

export function GoOnView({ recents, opened, isAsked, place, project, now, locale, onShowAround }: GoOnViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const entries = goOnEntries(recents, opened, t, now, locale)
  const begin = beginEntries(opened?.begin, { place, project, opened: new Set(entries.map((entry) => entry.id)), now, locale }, t)
  const isNew = entries.length === 0 && begin.length > 0
  const beginId = `${id}-begin`
  return (
    <section aria-labelledby={isNew ? beginId : id} className={`${SPECS_PANEL} flex min-w-0 flex-col p-4 sm:px-5`} data-home-continue="">
      {!isNew && <h2 id={id} className="pb-2 text-label-lg font-semibold">{t('specs.project.goOn.title')}</h2>}
      {entries.length === 0 && !isAsked && <SkeletonRows rows={3} label={t('specs.project.begin.loading')} />}
      {entries.length === 0 && isAsked && !isNew && <p className="text-label-sm text-foreground/70" data-home-continue-empty="">{t('specs.project.continue.empty')}</p>}
      {entries.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {entries.map(({ id: entry, icon, itemKey, name, detail, isUrgent, href }) => (
            <Row key={entry} icon={icon} detail={detail} isUrgent={isUrgent} data-home-recent={entry}>
              <ShellLink href={href} className={LINK} data-home-recent-link="">
                {itemKey !== null && <><strong className="font-semibold">{itemKey}</strong> </>}
                <span className={itemKey === null ? 'font-semibold' : undefined} {...nameProps(name, 300)} />
              </ShellLink>
            </Row>
          ))}
        </ul>
      )}
      {begin.length > 0 && (
        <div className={isNew ? undefined : 'mt-3 border-t border-border pt-3'} data-home-where-to-begin="">
          <BeginHeading id={beginId} isAlone={isNew}>{t('specs.project.begin.title')}</BeginHeading>
          <ul aria-labelledby={beginId} className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
            {begin.map(({ id: entry, icon, name, detail, href }) => (
              <Row key={entry} icon={icon} detail={detail} data-home-begin={entry}>
                {href === null
                  ? <span className="min-w-0 max-w-full text-label font-semibold wrap-anywhere" {...nameProps(name, 300)} />
                  : <ShellLink href={href} className={LINK}><span className="font-semibold" {...nameProps(name, 300)} /></ShellLink>}
              </Row>
            ))}
          </ul>
          {onShowAround && (
            <SecondaryButton className="mt-2 min-h-8 gap-2 !px-3 !py-1 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11" onClick={(event) => onShowAround(event.currentTarget)} data-home-show-around="">
              <Sparkles aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.project.begin.showAround')}
            </SecondaryButton>
          )}
        </div>
      )}
    </section>
  )
}

function BeginHeading({ id, isAlone, children }: { id: string; isAlone: boolean; children: ReactNode }) {
  const Heading = isAlone ? 'h2' : 'h3'
  return <Heading id={id} className={`pb-2 font-semibold ${isAlone ? 'text-label-lg' : 'text-label'}`}>{children}</Heading>
}
