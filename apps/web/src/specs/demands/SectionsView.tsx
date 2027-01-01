/**
 * The sections of a list's source (SCP-1): how many places of each look like a demand, how many demands it has, and who
 * read it, so that a person sees the gaps. An open section shows its text and the places nobody named; a person takes
 * them, one or all, or says that there is no more in it.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_LIMITS, type DemandList, type DemandSection, type DemandSectionDetail } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptLine } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { ReadState } from '../feature-rules/useQuietRead'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { useOneAction } from '../hooks/useOneAction'
import { AddDemandDialog } from './ListDialogs'
import { demandsProblem, KIND_KEYS, sectionsShown, unnamedPlaces, type SectionFilter } from './model'
import { Quote, SELECT, type DemandsClient } from './parts'

const FILTER_KEYS: Readonly<Record<SectionFilter, string>> = { all: 'specs.demands.section.all', unread: 'specs.demands.section.unread', gaps: 'specs.demands.section.gaps' }
const FILTERS = ['all', 'unread', 'gaps'] as const satisfies readonly SectionFilter[]
const ALL_SECTIONS = { sections: 'all' } as const

export interface SectionsViewProps {
  client: DemandsClient
  orgId: string
  projectId: string
  list: DemandList
  sections: ReadState<readonly DemandSection[]>
  mayEdit: boolean
  /** The demands of one section. */
  demandsHref(sectionId: string): string
  onRetry(): void
  /** Something was read or added: the page reads again. */
  onChanged(said: string): void
}

export function SectionsView({ client, orgId, projectId, list, sections, mayEdit, demandsHref, onRetry, onChanged }: SectionsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [{ sections: filter }, setFilter] = useChoicesInAddress<{ sections: SectionFilter }>(ALL_SECTIONS, { sections: FILTERS })
  const [open, setOpen] = useKeptLine('sections')
  if (sections.status === 'loading') return <SkeletonRows rows={4} label={t('specs.demands.loading')} />
  if (sections.status === 'error') return <SpecsProblemNotice problem={demandsProblem(sections.error)} onRetry={onRetry} />
  // an open one stays while it is worked on, whatever the filter says
  const fits = new Set(sectionsShown(sections.value, filter).map((s) => s.id))
  const shown = sections.value.filter((s) => fits.has(s.id) || s.id === open)
  const fileName = (s: DemandSection) => (list.files.length > 1 ? (list.files.find((f) => f.fileId === s.fileId)?.name ?? null) : null)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-demand-sections={sections.value.length}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor={`${id}-filter`} className="text-label-sm font-medium">{t('specs.demands.section.show')}</label>
        <select id={`${id}-filter`} className={SELECT} value={filter} onChange={(event) => setFilter({ sections: event.target.value as SectionFilter })} data-section-filter="">
          {FILTERS.map((f) => <option key={f} value={f}>{t(FILTER_KEYS[f], { count: sectionsShown(sections.value, f).length })}</option>)}
        </select>
      </div>
      {shown.length === 0 ? (
        <p role="status" className="text-label-sm text-foreground/70">{t('specs.demands.section.none')}</p>
      ) : (
        <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t('specs.demands.view.sections')}>
          {shown.map((s) => (
            <SectionRow key={s.id} section={s} file={fileName(s)} isOpen={open === s.id} onOpen={(on) => setOpen(on ? s.id : null)}>
              <OpenSection client={client} orgId={orgId} projectId={projectId} listId={list.id} section={s} mayEdit={mayEdit} demandsHref={demandsHref(s.id)} onChanged={onChanged} />
            </SectionRow>
          ))}
        </ul>
      )}
    </div>
  )
}

function SectionRow({ section: s, file, isOpen, onOpen, children }: { section: DemandSection; file: string | null; isOpen: boolean; onOpen(on: boolean): void; children: React.ReactNode }) {
  const { t } = useTranslation()
  const gap = unnamedPlaces(s)
  return (
    <li className="min-w-0" data-demand-section={s.position} data-found={s.found} data-places={s.places} data-read={s.readBy ?? ''}>
      <button type="button" aria-expanded={isOpen} onClick={() => onOpen(!isOpen)} className="flex w-full min-w-0 gap-2 px-3 py-3 text-left text-label-sm hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-4" data-demand-section-open="">
        <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-medium wrap-anywhere" dir="auto">{s.title || t('specs.demands.section.untitled')}</span>
          {file !== null && <span className="wrap-anywhere text-foreground/70" dir="auto">{file}</span>}
          <span className="flex flex-wrap gap-x-3 gap-y-1 text-foreground/70">
            <span>{s.found > 0 ? t('specs.demands.section.found', { count: s.found }) : t(s.readBy === null ? 'specs.demands.section.notRead' : 'specs.demands.section.noDemand')}</span>
            {s.places > 0 && <span>{t('specs.demands.section.places', { count: s.places })}</span>}
            {s.readBy !== null && gap > 0 && <span className="font-medium text-foreground" data-section-gap={gap}>{t('specs.demands.section.gap', { count: gap })}</span>}
            {s.readBy !== null && s.found > 0 && <span>{t(s.readBy === 'agent' ? 'specs.demands.section.byAgent' : s.readBy === 'person' ? 'specs.demands.section.byPerson' : 'specs.demands.section.asBefore')}</span>}
          </span>
        </span>
      </button>
      {isOpen && <div className="flex min-w-0 flex-col gap-3 px-3 pb-4 sm:px-4 sm:pl-10">{children}</div>}
    </li>
  )
}

function OpenSection({ client, orgId, projectId, listId, section, mayEdit, demandsHref, onChanged }: { client: DemandsClient; orgId: string; projectId: string; listId: string; section: DemandSection; mayEdit: boolean; demandsHref: string; onChanged(said: string): void }) {
  const { t } = useTranslation()
  const [detail, setDetail] = useState<ReadState<DemandSectionDetail>>({ status: 'loading' })
  const [isAdding, setAdding] = useState(false)
  const { busy, problem, run } = useOneAction(demandsProblem)
  const sectionId = section.id
  const read = useCallback(async () => client.call('specs.demandSections.get', { params: { orgId, projectId, listId, sectionId } }), [client, orgId, projectId, listId, sectionId])
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    read().then(
      (value) => live && setDetail({ status: 'ready', value }),
      (error: unknown) => live && setDetail((d) => (d.status === 'ready' ? d : { status: 'error', error })),
    )
    return () => {
      live = false
    }
    // what somebody else found meanwhile is no longer missed
  }, [read, round, section.found, section.declined, section.readBy])
  if (detail.status === 'loading') return <SkeletonRows rows={2} label={t('specs.demands.loading')} />
  if (detail.status === 'error') return <SpecsProblemNotice problem={demandsProblem(detail.error)} onRetry={() => setRound((n) => n + 1)} />
  const { text, missed } = detail.value
  const done = (said: string) => {
    onChanged(said)
    setRound((n) => n + 1)
  }
  const readSection = (take: 'places' | 'none') =>
    void run(async () => {
      const { found } = await client.call('specs.demandSections.read', { params: { orgId, projectId, listId }, body: { sectionIds: [sectionId], take } })
      done(take === 'places' ? t('specs.demands.section.taken', { count: found }) : t('specs.demands.section.saidNone'))
    })
  return (
    <>
      {text === null ? <p className="text-label-sm" data-section-no-text="">{t('specs.demands.section.noText')}</p> : <Quote className="max-h-96" scrolls={t('specs.demands.section.text')}>{text}</Quote>}
      {missed.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-label={t('specs.demands.section.missed', { count: missed.length })} data-section-missed={missed.length}>
          <h4 className="text-label-sm font-semibold">{t('specs.demands.section.missed', { count: missed.length })}</h4>
          <ul className="flex min-w-0 flex-col gap-2">
            {missed.slice(0, 50).map((p, i) => (
              <li key={`${i}:${p.number ?? ''}`} className="flex min-w-0 flex-col items-start gap-1 rounded-md border border-border px-2 py-1.5 text-label-sm" data-missed-place={p.number ?? ''}>
                <span className="min-w-0 max-w-full whitespace-pre-wrap wrap-anywhere" dir="auto">{p.number !== null && <><span className="mr-1 font-mono font-semibold">{p.number}</span>{' '}</>}{p.text}</span>
                {mayEdit && Array.from(p.text).length <= DEMAND_LIMITS.textChars && (
                  <SecondaryButton
                    className="h-7 px-2 text-label-sm"
                    disabled={busy}
                    aria-label={t('specs.demands.section.addOf', { name: p.number ?? Array.from(p.text).slice(0, 60).join(''), kind: t(KIND_KEYS[p.kind]) })}
                    data-missed-add=""
                    onClick={() =>
                      void run(async () => {
                        await client.call('specs.demands.create', { params: { orgId, projectId, listId }, body: { text: p.text, number: p.number, kind: p.kind, sectionId } })
                        done(t('specs.demands.add.done'))
                      })
                    }
                  >
                    {t('specs.demands.section.addAs', { kind: t(KIND_KEYS[p.kind]) })}
                  </SecondaryButton>
                )}
              </li>
            ))}
          </ul>
          {missed.length > 50 && <p className="text-label-sm text-foreground/70">{t('specs.demands.section.moreMissed', { count: missed.length - 50 })}</p>}
        </section>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        {section.found > 0 && <ShellLink href={demandsHref} className="inline-flex min-h-8 items-center text-label-sm font-medium underline underline-offset-2">{t('specs.demands.section.showDemands', { count: section.found })}</ShellLink>}
        {mayEdit && missed.length > 0 && <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={() => readSection('places')} data-section-take="">{t('specs.demands.section.take', { count: missed.length })}</SecondaryButton>}
        {mayEdit && section.readBy === null && <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={() => readSection('none')} data-section-none="">{t('specs.demands.section.sayNone')}</SecondaryButton>}
        {mayEdit && text !== null && <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={() => setAdding(true)} data-section-add="">{t('specs.demands.add.button')}</SecondaryButton>}
      </div>
      <SpecsProblemNotice problem={problem} />
      {isAdding && (
        <AddDemandDialog
          client={client}
          orgId={orgId}
          projectId={projectId}
          listId={listId}
          section={section}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false)
            done(t('specs.demands.add.done'))
          }}
        />
      )}
    </>
  )
}
