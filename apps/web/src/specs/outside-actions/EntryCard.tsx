/**
 * NXT-1: one entry of the list, whole: exactly what is written there, where, as whom, what it rests on, and whether it can be taken back.
 * Who may decide about it changes its words here; what was typed stays while somebody looks at another entry, and after a press that did not
 * arrive.
 */
import { useId, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { OUTSIDE_ACTION_LIMITS, type OutsideAction, type OutsideList } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_FIELD, SPECS_LABEL, SPECS_LINK_WRAP } from '../components/specs-styles'
import { changeOf, draftFaults, draftOf, nameOf, outcomeOf, sourceHref, sourceWords, targetHref, warningsOf, wayBackWords, whereWords, type Draft, type ProjectPlace, type Tone } from './model'
import { Exactly } from './parts'
import type { OpenList } from './use-outside-list'

const TONES: Readonly<Record<Tone, string>> = { neutral: 'border-border bg-foreground/[0.03]', good: 'border-accent/30 bg-accent-tint', wait: 'border-info/40 bg-info-tint', bad: 'border-destructive/40 bg-destructive/5' }

function Goes({ to, children }: { to: { href: string; isOutside: boolean } | null; children: ReactNode }) {
  if (!to) return <>{children}</>
  if (!to.isOutside) return <ShellLink href={to.href} className={`${SPECS_LINK_WRAP} text-accent`}>{children}</ShellLink>
  return <a href={to.href} target="_blank" rel="noopener noreferrer" className={`${SPECS_LINK_WRAP} text-accent`}>{children}<ExternalLink aria-hidden="true" className="ms-1 inline size-3.5 align-[-2px]" /></a>
}

function Row({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-4 border-t border-border py-2" data-outside-row={name}>
      <dt className="shrink-0 text-secondary">{label}</dt>
      <dd className="min-w-0 text-end wrap-anywhere"><bdi>{children}</bdi></dd>
    </div>
  )
}

export interface EntryCardProps {
  entry: OutsideAction
  list: OutsideList
  at: ProjectPlace
  open: OpenList
  /** What the person typed and did not keep yet; null: the words are only shown. */
  draft: Draft | null
  headingId: string
  onDraft(draft: Draft | null): void
}

export function EntryCard({ entry: e, list, at, open, draft, headingId, onDraft }: EntryCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const box = useRef<HTMLDivElement>(null)
  const can = (what: OutsideAction['allowed'][number]) => e.allowed.includes(what)
  const isBusy = open.busy !== null
  const mine = (action: string) => open.busy?.action === action && open.busy.entryId === e.id
  const outcome = outcomeOf(e, t)
  const warnings = warningsOf(e, t, locale)
  const to = targetHref(e, at)
  const from = sourceHref(e, list, at)
  /** The button that was pressed may be gone with what it did. */
  const go = (done: Promise<boolean>) => void done.then((isDone) => isDone && focusSoon(() => box.current?.querySelector<HTMLElement>('[data-outside-buttons] button:not(:disabled)') ?? document.getElementById(headingId)))
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-3" data-outside-card={e.id} data-state={e.state}>
      <header className="flex min-w-0 flex-col gap-0.5">
        <h2 id={headingId} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-accent">{nameOf(e, t)}</h2>
        <p className="text-label-sm text-secondary">{t(e.state === 'waiting' ? (can('change') ? 'specs.outsideActions.card.asThereChange' : 'specs.outsideActions.card.asThere') : e.state === 'done' ? 'specs.outsideActions.card.asDone' : 'specs.outsideActions.card.asWritten')}</p>
      </header>
      {outcome && (
        <div role="status" className={`flex min-w-0 flex-col gap-1 rounded-md border px-3 py-2 text-label-sm wrap-anywhere ${TONES[outcome.tone]}`} data-outside-outcome={outcome.tone}>
          <p>{outcome.words}</p>
          {e.words && <p className="text-secondary"><bdi>{t('specs.outsideActions.card.said', { system: e.system, words: e.words })}</bdi></p>}
        </div>
      )}
      {warnings.map((words) => <p key={words} className={`rounded-md border px-3 py-2 text-label-sm wrap-anywhere ${TONES.wait}`} data-outside-warning="">{words}</p>)}
      {draft ? <EditFields entry={e} list={list} draft={draft} isSaving={mine('change')} isBusy={isBusy} open={open} onDraft={onDraft} onDone={() => focusSoon(() => box.current?.querySelector<HTMLElement>('[data-outside-edit]') ?? null)} /> : (
        <>
          <Exactly entry={e} />
          {can('change') && <SecondaryButton className="self-start !px-3 !py-1 !text-label-sm" disabled={isBusy} onClick={() => {
            onDraft(draftOf(e))
            focusSoon(() => box.current?.querySelector<HTMLElement>('input, textarea') ?? null)
          }} data-outside-edit="">{t('specs.outsideActions.edit.start')}</SecondaryButton>}
        </>
      )}
      <dl className="flex min-w-0 flex-col border-b border-border text-label-sm">
        <Row name="where" label={t('specs.outsideActions.card.where')}><Goes to={to}>{whereWords(e, t)}</Goes></Row>
        {e.connectionId !== null && <Row name="as" label={t('specs.outsideActions.card.as')}>{e.account ?? t('specs.outsideActions.card.noAccount')}</Row>}
        <Row name="source" label={t('specs.outsideActions.card.restsOn')}>
          <Goes to={from}>{sourceWords(e.source, t)}</Goes>
          {e.source.quote && <q className="mt-0.5 block text-secondary" dir="auto" data-outside-quote="">{e.source.quote}</q>}
        </Row>
        {e.why && <Row name="why" label={t('specs.outsideActions.card.why')}>{e.why}</Row>}
        {e.ifNothing && e.state !== 'done' && <Row name="nothing" label={t('specs.outsideActions.card.ifNothing')}>{e.ifNothing}</Row>}
        <Row name="back" label={t('specs.outsideActions.card.back')}>{wayBackWords(e, t)}</Row>
        {e.changedBy && <Row name="changed" label={t('specs.outsideActions.card.changedBy')}>{e.changedBy.name || t('specs.outsideActions.somebody')}</Row>}
      </dl>
      {open.problem && !open.problem.silent && open.busy === null && <SpecsProblemNotice problem={open.problem} />}
      {!draft && (
        <div className="flex min-w-0 flex-wrap gap-2 empty:hidden" data-outside-buttons="">
          {can('leave_out') && <SecondaryButton disabled={isBusy} onClick={() => go(open.leaveOut([e.id], true))} data-outside-act="leave_out">{t('specs.outsideActions.act.leaveOut')}</SecondaryButton>}
          {can('bring_back') && <SecondaryButton disabled={isBusy} onClick={() => go(open.leaveOut([e.id], false))} data-outside-act="bring_back">{t('specs.outsideActions.act.bringBack')}</SecondaryButton>}
          {can('again') && <SecondaryButton disabled={isBusy} onClick={() => go(open.again(e.id))} data-outside-act="again">{t(e.state === 'unsure' ? 'specs.outsideActions.act.againUnsure' : 'specs.outsideActions.act.again')}</SecondaryButton>}
          {can('back') && <SecondaryButton disabled={isBusy} onClick={() => go(open.back(e.id))} data-outside-act="back">{t('specs.outsideActions.act.back')}</SecondaryButton>}
        </div>
      )}
      {!draft && can('again') && e.state === 'unsure' && <p className="text-label-sm text-secondary">{t('specs.outsideActions.card.againUnsure', { system: e.system })}</p>}
    </div>
  )
}

function EditFields({ entry: e, list, draft, isSaving, isBusy, open, onDraft, onDone }: { entry: OutsideAction; list: OutsideList; draft: Draft; isSaving: boolean; isBusy: boolean; open: OpenList; onDraft(draft: Draft | null): void; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const faults = draftFaults(e, draft)
  const change = changeOf(e, draft)
  const project = list.projects.find((p) => p.trackerId === draft.trackerId)
  const save = async () => {
    if (faults.title || faults.text) return focusSoon(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null)
    if (change && !(await open.change(e.id, { version: e.version, ...change }))) return
    onDraft(null)
    onDone()
  }
  const fault = (name: 'title' | 'text') => faults[name] && <p id={`${id}-${name}-fault`} role="alert" className="text-label-sm text-destructive">{t(faults[name], { max: name === 'title' ? OUTSIDE_ACTION_LIMITS.titleChars : OUTSIDE_ACTION_LIMITS.textChars })}</p>
  return (
    <form
      ref={form} noValidate className="flex min-w-0 flex-col gap-3" data-outside-form=""
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {e.choice && list.projects.length > 0 && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-project`} className={SPECS_LABEL}>{t('specs.outsideActions.edit.project')}</label>
            <select id={`${id}-project`} className={SPECS_FIELD} value={draft.trackerId ?? ''} disabled={isBusy} onChange={(event) => {
              const next = list.projects.find((p) => p.trackerId === event.target.value)
              const type = next?.types.find((one) => one.name === e.target.type) ?? next?.types[0]
              onDraft({ ...draft, trackerId: next?.trackerId ?? null, typeId: type?.id ?? null })
            }}>
              {!project && <option value={draft.trackerId ?? ''}>{e.target.name}</option>}
              {list.projects.map((p) => <option key={p.trackerId} value={p.trackerId}>{t('specs.outsideActions.edit.projectOf', { name: p.name, system: p.system })}</option>)}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-type`} className={SPECS_LABEL}>{t('specs.outsideActions.edit.type')}</label>
            <select id={`${id}-type`} className={SPECS_FIELD} value={draft.typeId ?? ''} disabled={isBusy} onChange={(event) => onDraft({ ...draft, typeId: event.target.value })}>
              {!project?.types.some((one) => one.id === draft.typeId) && <option value={draft.typeId ?? ''}>{e.target.type}</option>}
              {project?.types.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </div>
        </div>
      )}
      {e.content.title !== null && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-title`} className={SPECS_LABEL}>{t('specs.outsideActions.card.titleOf')}</label>
          <input id={`${id}-title`} name="title" dir="auto" autoComplete="off" className={SPECS_FIELD} value={draft.title} disabled={isBusy} aria-invalid={faults.title ? true : undefined} aria-describedby={faults.title ? `${id}-title-fault` : undefined} onChange={(event) => onDraft({ ...draft, title: event.target.value })} />
          {fault('title')}
        </div>
      )}
      {e.content.text !== null && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-text`} className={SPECS_LABEL}>{t('specs.outsideActions.card.textOf')}</label>
          <textarea
            id={`${id}-text`} name="text" dir="auto" rows={Math.min(18, Math.max(5, draft.text.split('\n').length + 2))} className={`${SPECS_AREA} field-sizing-content max-h-[60dvh] min-h-28`} value={draft.text} disabled={isBusy}
            aria-invalid={faults.text ? true : undefined} aria-describedby={faults.text ? `${id}-text-fault` : undefined} onChange={(event) => onDraft({ ...draft, text: event.target.value })}
          />
          {fault('text')}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={isBusy} data-outside-act="save">{t(isSaving ? 'specs.outsideActions.edit.saving' : 'specs.outsideActions.edit.save')}</PrimaryButton>
        <SecondaryButton disabled={isBusy} onClick={() => {
          open.clear()
          onDraft(null)
          onDone()
        }}>{t('cloud.common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
