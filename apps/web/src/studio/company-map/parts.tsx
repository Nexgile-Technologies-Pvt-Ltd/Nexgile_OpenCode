/** Small pieces that the dialogs and pages of CMP-5 share: an entry with its sign and kind, what is different in it, and lists that are folded when they are long. */
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { StudioMapChange, StudioSharedKey } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { SecondaryButton } from '../../pages/page-parts'
import { useFirstNew } from '../first-new'
import { changeLines, withSide } from '../ontology/entry-changes'
import { entryName, KIND_ICON, kindWord } from '../ontology/entry-name'
import { Changes } from '../ontology/parts'
import { counted, TOUCH } from './words'

/** So many lines of a list stand there at once, and so many more come with a press. */
const FOLD = 20

/** The name of an entry, with what kind of thing it is before it, and what else is to say about it behind it. */
export function Entry({ of, children }: { of: StudioSharedKey & { title: string }; children?: ReactNode }) {
  const { t } = useTranslation()
  const Icon = KIND_ICON[of.kind]
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <bdi className="min-w-0 text-label font-medium wrap-anywhere">{entryName(of)}</bdi>
      <span className="text-secondary">{kindWord(t, of.kind)}</span>
      {children}
    </span>
  )
}

/** What an entry says differently then, each field with its two values. */
export function Changed({ of: { kind, id, title, changes, moreChanges = 0 } }: { of: StudioSharedKey & { title: string; changes: readonly StudioMapChange[]; moreChanges?: number } }) {
  const { t } = useTranslation()
  const lines = useMemo(() => changeLines(t, kind, withSide({ id, title }, changes, 'before'), withSide({ id, title }, changes, 'after')), [t, kind, id, title, changes])
  if (changes.length === 0) return <p className="text-label-sm text-secondary" data-only-moment="">{t('studio.companyMap.effect.onlyMoment')}</p>
  return (
    <div className="min-w-0 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm">
      <Changes lines={lines} />
      {moreChanges > 0 && <p className="mt-2 text-secondary">{t('studio.asFile.more', counted(moreChanges))}</p>}
    </div>
  )
}

/** The first lines of a list whose entries are its children, and the button for the next ones. The press leads to the first line that came. */
export function useFolded<T>(all: readonly T[], fold = FOLD): [shown: readonly T[], more: ReactNode, list: ReturnType<typeof useFirstNew<HTMLUListElement>>[0]] {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(fold)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  const hidden = all.length - most
  const more = hidden > 0 && <SecondaryButton className="self-start" onClick={goOn(() => setMost(most + 5 * FOLD))} data-folded={hidden}>{t('studio.companyMap.more', counted(Math.min(hidden, 5 * FOLD)))}</SecondaryButton>
  return [all.slice(0, most), more, list]
}

/** Lines of one sort under what they are. `more`: so many were not sent at all. */
export function Lines({ name, title, more = 0, children }: { name: string; title?: string; more?: number; children: readonly string[] }) {
  const { t } = useTranslation()
  const [shown, button, list] = useFolded(children)
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-effect={name}>
      {title !== undefined && <p className="text-label-sm font-medium">{title}</p>}
      <ul ref={list} role="list" className="ms-4 list-disc text-label-sm">{shown.map((line, index) => <li key={index} dir="auto" className="wrap-anywhere">{line}</li>)}</ul>
      {button || (more > 0 && <p className="ms-4 text-label-sm text-secondary">{t('studio.asFile.more', counted(more))}</p>)}
    </div>
  )
}

export const Done = ({ children }: { children: ReactNode }) => <p className="flex min-w-0 items-start gap-1.5 text-label-sm font-medium"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /><span className="min-w-0 wrap-anywhere">{children}</span></p>
