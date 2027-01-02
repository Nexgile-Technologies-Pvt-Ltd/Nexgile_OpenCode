/** RPL-9: the project of a system that was switched off says so, on each of its pages and in the list of projects. */
import { Archive } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { closingPath, projectPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { ShellLink } from './parts'

type Switched = NonNullable<SpecProjectDetail['switchedOff']>
interface NoteProps {
  orgSlug: string
  switchedOff: Switched
}

function useSwitchedOffWords({ on, replacedBy }: Switched): string {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return replacedBy ? t('specs.closing.note.replaced', { day: day(on), name: replacedBy.name }) : t('specs.closing.note.off', { day: day(on) })
}

const LINK = 'text-accent underline underline-offset-2'
function OpenNew({ orgSlug, by }: { orgSlug: string; by: NonNullable<Switched['replacedBy']> }) {
  const { t } = useTranslation()
  return <ShellLink href={projectPath(orgSlug, by.key)} className={LINK}>{t('specs.closing.note.open', { name: by.name })}</ShellLink>
}
/** Not for a guest of the new project, or somebody with a part of it: its parity plans are no page of theirs. */
function WhatWasDone({ orgSlug, by, className = '' }: { orgSlug: string; by: NonNullable<Switched['replacedBy']>; className?: string }) {
  const { t } = useTranslation()
  if (!by.planId) return null
  return <ShellLink href={closingPath(orgSlug, by.key, by.planId)} className={`${LINK} ${className}`}>{t('specs.closing.note.list')}</ShellLink>
}

/** "Switched off on 1 Dec 2026; replaced by New shop." on every page of the project. What took its place is named for who may see it. */
export function SwitchedOffNote({ orgSlug, switchedOff }: NoteProps) {
  const { t } = useTranslation()
  const words = useSwitchedOffWords(switchedOff)
  const { on, replacedBy } = switchedOff
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-switched-off={on}>
      <Archive aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-medium">{words}</p>
        <p>{t('specs.closing.note.readOnly')}</p>
        {replacedBy && (
          <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 pt-1">
            <OpenNew orgSlug={orgSlug} by={replacedBy} />
            <WhatWasDone orgSlug={orgSlug} by={replacedBy} />
          </p>
        )}
      </div>
    </div>
  )
}

/** The same as a line above a page that fills its place and scrolls inside: a document, the map of the designs, Knowledge. */
export function SwitchedOffLine({ orgSlug, switchedOff }: NoteProps) {
  const { t } = useTranslation()
  const words = useSwitchedOffWords(switchedOff)
  const { on, replacedBy } = switchedOff
  return (
    <div className="flex min-w-0 shrink-0 items-start gap-2 border-b border-info/50 bg-info-tint px-4 py-1.5 text-label-sm" data-switched-off={on}>
      <Archive aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 wrap-anywhere">
        <span className="min-w-0"><span className="font-medium">{words}</span> {t('specs.closing.note.readOnly')}</span>
        {replacedBy && <OpenNew orgSlug={orgSlug} by={replacedBy} />}
        {/* on a phone the text needs the room; every page that is no document has this link too */}
        {replacedBy && <WhatWasDone orgSlug={orgSlug} by={replacedBy} className="max-sm:hidden" />}
      </p>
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
