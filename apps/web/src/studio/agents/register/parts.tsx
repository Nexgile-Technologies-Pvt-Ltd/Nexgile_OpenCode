/** What the pages of one agent share (LIB-1): the card of who answers for it with its folder and tags, and the frame of the page. */
import { useCallback, useId, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioPerson, StudioRegistryItem } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { Problem, SaidHere } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { studioAgentsPath } from '../../paths'
import { NoteDialog, type NoteKind } from './dialogs'
import { nameOfItem } from './registry-words'
import { OwnerName, Tag } from './Rows'

export function Header({ heading, title, orgSlug, marks, children }: { heading: RefObject<HTMLHeadingElement>; title: string; orgSlug: string; marks?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <header className="flex min-w-0 flex-col items-start gap-3">
      <ShellLink href={studioAgentsPath(orgSlug)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.agents.title')}</ShellLink>
      <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
        <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{title}</h1>
          {marks && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">{marks}</div>}
        </div>
        {children && <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>}
      </div>
    </header>
  )
}

export function Section({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-agent-part={name}>
      <h2 id={id} className={SECTION_TITLE}>{title}</h2>
      {children}
    </section>
  )
}

export const Said = ({ label, name, children }: { label: string; name?: string; children: ReactNode }) => (
  <div className="grid min-w-0 gap-x-4 gap-y-0.5 py-1.5 text-label-sm sm:grid-cols-[10rem_minmax(0,1fr)]" data-said={name}><dt className="text-secondary">{label}</dt><dd dir="auto" className="min-w-0 wrap-anywhere">{children}</dd></div>
)

/** Reads what there is to choose from when the dialog opens. */
function NoteHere({ client, orgId, kind, item, onChanged, onDone, onClose }: { client: StudioClient; orgId: string; kind: NoteKind; item: StudioRegistryItem; onChanged(): void; onDone(changed: number): void; onClose(): void }) {
  const { t } = useTranslation()
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.registry.list', { params: { orgId }, query: {} }, { signal }), [client, orgId]))
  if (value) return <NoteDialog kind={kind} client={client} orgId={orgId} items={[item]} choices={value.choices} onChanged={onChanged} onDone={onDone} onClose={onClose} />
  return (
    <SettingsDialog name="registry-note" title={nameOfItem(item)} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      {error === null ? <LoadingRows label={t('studio.registry.note.loading')} /> : <Problem error={error} reading={reading} onRetry={again} />}
    </SettingsDialog>
  )
}

export interface NotedProps {
  client: StudioClient
  orgId: string
  item: StudioRegistryItem
  mayEdit: boolean
  /** Who noted something last. */
  by: StudioPerson | null
  at: string | null
  onChanged(): void
}

/** Who answers for the agent, its folder and its tags, each with its way to change it. */
export function Noted({ client, orgId, item, mayEdit, by, at, onChanged }: NotedProps) {
  const { t } = useTranslation()
  const [dialog, setDialog] = useState<NoteKind | null>(null)
  const [isDone, setDone] = useState(false)
  const row = (kind: NoteKind, label: string, change: string, children: ReactNode) => (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2" data-noted={kind}>
      <div className="min-w-0 flex-1 basis-40 text-label-sm"><p className="text-secondary">{label}</p><div className="min-w-0">{children}</div></div>
      {mayEdit && !item.onlyLooks && <SecondaryButton onClick={() => { setDone(false); setDialog(kind) }} aria-label={change} className="px-3 text-label-sm max-sm:min-h-11" data-note={kind}>{t('studio.registry.note.change')}</SecondaryButton>}
    </li>
  )
  return (
    <Section title={t('studio.registry.page.noted')} name="noted">
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {row('owner', t('studio.registry.column.owner'), t('studio.registry.page.changeOwner'), <OwnerName owner={item.owner} />)}
        {row('folder', t('studio.registry.folder'), t('studio.registry.page.changeFolder'), <span dir="auto" className="wrap-anywhere">{item.folder ? written(item.folder.name) : t('studio.registry.folders.none')}</span>)}
        {row('tags', t('studio.registry.tags'), t('studio.registry.note.tags'), item.tags.length === 0 ? t('studio.registry.noTags') : <ul role="list" className="flex min-w-0 flex-wrap gap-1 pt-1">{item.tags.map((tag) => <li key={tag} className="min-w-0 max-w-full"><Tag>{tag}</Tag></li>)}</ul>)}
      </ul>
      {mayEdit && item.onlyLooks && <p className="text-label-sm text-secondary" data-only-looks="">{t('studio.registry.page.onlyLooks')}</p>}
      <SaidHere isResult>{isDone && <p className="text-label-sm" data-note-done="">{t('studio.registry.note.doneHere')}</p>}</SaidHere>
      {at && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.registry.page.notedBy', { name: by?.name ?? t('studio.changes.maker.nobody'), time: formatDateTime(at) })}</p>}
      {dialog && <NoteHere client={client} orgId={orgId} kind={dialog} item={item} onChanged={onChanged} onDone={() => setDone(true)} onClose={() => setDialog(null)} />}
    </Section>
  )
}
