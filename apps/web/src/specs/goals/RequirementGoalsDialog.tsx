/**
 * **Goals** in a requirements document (SCP-14): which goals a requirement serves, with a tick for each. It opens from the
 * toolbar at the requirement of the caret, and from a mark at its own. Several requirements can be changed before
 * **Save**. Somebody who may not change them reads the words of the goals here.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GoalLink } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { FIELD, Labelled, SELECT } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { requirementName, titleWords } from '../scope/model'
import { documentGoalsFor, storedAnchors, useDocumentGoalsSnapshot } from './document-goals'
import { LINK } from './GoalRows'
import { goalsProblem, matchesGoal, shortGoal } from './model'
import { isTicked, linkTo, requestsOf, withTick, type GoalTicks, type TextRequirement } from './requirement-goals'

/** From this many goals on, a person looks for one by its words. */
const FIND_FROM = 8

const NOTE_KEYS = { proposed: 'specs.goals.document.proposed', open: 'specs.goals.document.open', change: 'specs.goals.document.change', dropped: 'specs.goals.document.dropped' } as const
/** What is not said by the tick: why the agent proposes it, or that the goal changed since. */
function Note({ link }: { link: GoalLink | undefined }) {
  const { t } = useTranslation()
  if (!link || link.state === 'serves') return null
  return <span className="block text-foreground/70" data-goal-note={link.state}>{t(NOTE_KEYS[link.state])}{link.state === 'proposed' && link.reason && <> <span dir="auto">{link.reason}</span></>}</span>
}

export interface RequirementGoalsProps {
  orgId: string
  projectId: string
  documentId: string
  requirements: readonly TextRequirement[]
  /** The requirement that is chosen at first. */
  first: string
  mayEdit: boolean
  /** The page Goals; null for somebody who has only a part of the project. */
  pageHref: string | null
  client: SpecsClient
  onClose(): void
}

export default function RequirementGoalsDialog({ orgId, projectId, documentId, requirements, first, mayEdit, pageHref, client, onClose }: RequirementGoalsProps) {
  const { t } = useTranslation()
  const id = useId()
  const store = documentGoalsFor(client, orgId, documentId)
  const snapshot = useDocumentGoalsSnapshot(store)
  const stored = useMemo(() => storedAnchors(snapshot), [snapshot])
  const [anchor, setAnchor] = useState(first)
  const [ticks, setTicks] = useState<GoalTicks>(new Map())
  const [query, setQuery] = useState('')
  const { busy, problem, run } = useOneAction((error) => {
    const what = goalsProblem(error)
    if (what.stale) void store.refresh()
    return what
  })
  const own = stored.get(anchor)
  const goals = snapshot.goals.filter((g) => !g.isGone)
  const isLong = goals.length >= FIND_FROM
  const shown = goals.filter((g) => (mayEdit ? isTicked(ticks, anchor, own, g.id) : linkTo(own, g.id)) || matchesGoal(g, query))
  const gone = own?.links.filter((l) => l.isGone && l.state !== 'proposed') ?? []
  const labelOf = (r: TextRequirement) => [requirementName(r.anchor, t), titleWords(r.title)].filter(Boolean).join(': ')

  const save = () =>
    void run(async () => {
      for (const body of requestsOf(ticks, goals, documentId, stored, requirements)) await client.call('specs.goals.decide', { params: { orgId, projectId }, body })
      await store.refresh()
      onClose()
    })
  return (
    <SettingsDialog
      name="requirement-goals"
      title={t('specs.goals.document.title')}
      description={<p>{t(mayEdit ? 'specs.goals.document.intro' : 'specs.goals.document.introRead')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => (mayEdit && ticks.size > 0 ? save() : onClose())}
      actions={
        mayEdit ? (
          <>
            <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-goal-save="">{busy ? t('specs.goals.saving') : t('specs.goals.document.save')}</PrimaryButton>
          </>
        ) : (
          <SecondaryButton onClick={onClose}>{t('specs.goals.document.close')}</SecondaryButton>
        )
      }
    >
      <Labelled id={`${id}-requirement`} label={t('specs.goals.document.requirement')}>
        <select id={`${id}-requirement`} className={SELECT} autoFocus value={anchor} disabled={busy} onChange={(event) => setAnchor(event.target.value)} data-goal-requirement="">
          {requirements.map((r) => <option key={r.anchor} value={r.anchor}>{`${labelOf(r)}${ticks.has(r.anchor) ? ` (${t('specs.goals.document.unsaved')})` : ''}`}</option>)}
        </select>
      </Labelled>
      {isLong && (
        <Labelled id={`${id}-find`} label={t('specs.goals.choose.find')}>
          <input id={`${id}-find`} type="search" autoComplete="off" className={FIELD} value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} data-goal-find="" />
        </Labelled>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.goals.document.serves')}</legend>
        {shown.map((g) => (
          <label key={g.id} className="flex min-w-0 items-start gap-2 text-label-sm" data-goal-choice={g.number}>
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={isTicked(ticks, anchor, own, g.id)} disabled={busy || !mayEdit} onChange={(event) => setTicks((now) => withTick(now, anchor, own, g.id, event.target.checked))} />
            <span className="min-w-0 wrap-anywhere"><span className="font-mono font-medium">{goalId(g.number)}</span>: <span dir="auto">{shortGoal(g.words)}</span><Note link={linkTo(own, g.id)} /></span>
          </label>
        ))}
        {shown.length === 0 && <p className="text-label-sm text-foreground/70">{t(goals.length === 0 ? 'specs.goals.document.noGoals' : 'specs.goals.choose.noMatch')}</p>}
      </fieldset>
      {gone.length > 0 && <p className="text-label-sm" data-goal-links-gone={gone.length}>{t('specs.goals.document.gone', { count: gone.length, goals: gone.map((l) => goalId(l.number)).join(', ') })}</p>}
      {pageHref && <p className="text-label-sm"><ShellLink href={pageHref} className={LINK} data-goals-page-link="">{t('specs.goals.document.page')}</ShellLink></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
