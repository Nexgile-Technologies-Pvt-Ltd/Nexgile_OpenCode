/** RPL-9: the project of a system that was switched off says so, on each of its pages and in the list of projects. */
import { Archive } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { closingPath, projectPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { ShellLink } from './parts'

type Switched = NonNullable<SpecProjectDetail['switchedOff']>

/** "Switched off on 1 Dec 2026; replaced by New shop." on every page of the project. What took its place is named for who may see it. */
export function SwitchedOffNote({ orgSlug, switchedOff }: { orgSlug: string; switchedOff: Switched }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const { on, replacedBy } = switchedOff
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-switched-off={on}>
      <Archive aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-medium">{replacedBy ? t('specs.closing.note.replaced', { day: day(on), name: replacedBy.name }) : t('specs.closing.note.off', { day: day(on) })}</p>
        <p>{t('specs.closing.note.readOnly')}</p>
        {replacedBy && (
          <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 pt-1">
            <ShellLink href={projectPath(orgSlug, replacedBy.key)} className="text-accent underline underline-offset-2">{t('specs.closing.note.open', { name: replacedBy.name })}</ShellLink>
            <ShellLink href={closingPath(orgSlug, replacedBy.key, replacedBy.planId)} className="text-accent underline underline-offset-2">{t('specs.closing.note.list')}</ShellLink>
          </p>
        )}
      </div>
    </div>
  )
}

export function SwitchedOffBadge({ switchedOff }: { switchedOff: Pick<Switched, 'on'> }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return (
    <span className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-info/50 bg-info-tint px-2 py-0.5 text-label-sm" data-switched-off={switchedOff.on}>
      <Archive aria-hidden="true" className="size-3.5 shrink-0" />
      {t('specs.closing.note.badge', { day: day(switchedOff.on) })}
    </span>
  )
}
