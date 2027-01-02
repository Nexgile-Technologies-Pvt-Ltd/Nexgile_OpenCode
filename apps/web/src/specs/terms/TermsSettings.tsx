/**
 * The "Terms" tab of a project's settings (DSI-4, docs/specs/terms.md): one word for one thing. Everyone who can see
 * the project reads the list; editors change the project's own terms, organisation owners and admins the
 * organisation's, which is the base of every project's.
 *
 * - The project's list shows its own terms and the organisation's, each marked. **Define for this project** copies an
 *   organisation's term into the project, which then uses its own.
 * - A proposal (the agent's, or a term somebody left open) comes first, with **Agree**: nothing uses it before that.
 * - Under the list, the words the project's documents define, with every meaning side by side (`TermMeanings.tsx`).
 * - **Ask the agent to collect terms** puts the request in the agent's question box; what it finds arrives here as
 *   proposals.
 * - The project's list follows what the agent and other people change (the project's event stream). Not while a term is
 *   being edited: the list is then read when its form closes. A term that somebody deleted meanwhile becomes a new one
 *   with what was typed.
 * - USE-5: while the company map is on, each row says what the map says of its word, in a column of its own (`TermBesideMap.tsx`).
 * - While the kill switch `specs.terms` is off the list is shown, and nothing can be changed.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookA } from 'lucide-react'
import { type CreateSpecTermBody, memberAllows, type MemberStanding, SPEC_TERM_LIMITS, type SpecProjectDetail, type SpecTerm, type SpecTermList, type SpecTermOnMapBody } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag, useSetFlag } from '../../shell/flags'
import { OnMap } from '../../shell/on-company-map'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { chatStoreFor } from '../agent/chat/store'
import { openForQuestion } from '../agent/setup-wanted'
import { compareNames } from '../by-name'
import { loadStandard, standardOf } from '../checks/id-style'
import { useChoices } from '../components/choices'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { everyPage, pageAt } from '../every-page'
import { toldApart } from '../people-order'
import { projectAllows } from '../permissions'
import { specsProblem, unlessGone } from '../specs-errors'
import { Submitter } from '../submission'
import { draftWith } from '../tests/draft-with-agent'
import { forgetProjectTerms } from './project-terms'
import { type BesideMap, OnMapDialog, type OnMapAsked, TermBesideMap } from './TermBesideMap'
import { forgetTermForm, INPUT, TermForm, type TermPerson } from './TermForm'
import { TermMeanings } from './TermMeanings'
import { bodyOf, EMPTY_TERM, sameList, shownTerms, TERM_LANGUAGE_KEYS, termProblem, valuesOfTerm, type ShownTerm, type TermProblem, type TermsScope, type TermValues } from './terms-model'

/** Pages of 100 members read for the "Ask" choice. */
const PEOPLE_PAGES_MAX = 10

/** Whom a term can name: the project's members. */
async function readPeople(client: SpecsClient, orgId: string, projectId: string, unnamed: string): Promise<TermPerson[]> {
  const members = await everyPage((cursor) => client.call('specs.members.list', { params: { orgId, projectId }, query: pageAt(cursor) }), PEOPLE_PAGES_MAX)
  return toldApart(members.filter((member) => !member.accountDeleted)).map((member): TermPerson => ({ id: member.userId, name: member.displayName ?? unnamed })).sort((a, b) => compareNames(a.name, b.name))
}

type Loaded = { status: 'loading' } | { status: 'ready'; list: SpecTermList } | { status: 'error'; error: unknown }

/** The form that is open: a new term, or a change of one (`from` is the row as it was read). */
type Open = { kind: 'add'; values: TermValues; title: string | null } | { kind: 'edit'; from: SpecTerm; values: TermValues }

type RowAction = 'agree' | 'edit'
const buttonOf = (action: RowAction, term: SpecTerm) => `[data-term-id="${term.id}"] [data-term-${action}]`

/** Whether the person may change the terms of a scope. */
export function canEditTerms(scope: TermsScope, org: MemberStanding, project: Pick<SpecProjectDetail, 'allowed'>): boolean {
  return scope === 'organisation' ? memberAllows(org, 'specs.manage') : projectAllows(project, 'document.edit')
}

export function TermsSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const orgId = org.orgId
  const projectId = project.id
  const [scope, setScope] = useState<TermsScope>('project')
  const [state, setState] = useState<Loaded>({ status: 'loading' })
  const people = useChoices('people', useCallback(() => readPeople(client, orgId, projectId, t('specs.members.unnamed')), [client, orgId, projectId, t]))
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Open | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<TermProblem | null>(null)
  /** A refusal of a row's own button (Agree), by the term. */
  const [rowProblem, setRowProblem] = useState<{ id: string; problem: TermProblem } | null>(null)
  const [deleting, setDeleting] = useState<SpecTerm | null>(null)
  const [onMap, setOnMap] = useState<OnMapAsked | null>(null)
  const [announcement, setAnnouncement] = useState('')
  /** Where the focus goes after a button that is no longer there (Agree, Edit, Save, Delete): the first of these that is on the page. */
  const [focusOn, setFocusOn] = useState<readonly string[] | null>(null)
  const root = useRef<HTMLDivElement>(null)
  /** Raised after each change: the meanings are compared with the list, so they are read again. */
  const [changes, setChanges] = useState(0)
  const round = useRef(0)
  /** The question whose answer is on the page. The list that a change reads again is drawn also when the news of the change asked once more meanwhile. */
  const drawn = useRef(0)
  /** Others changed the list while a term was being edited: read when its form closes. */
  const missed = useRef(false)
  const formHeading = useRef<HTMLHeadingElement>(null)
  const agentOn = [useFlag('specs.agent_chat', orgId), useFlag('specs.agent_writes', orgId)].every(Boolean)
  const mapOn = useSetFlag('cloud.company_map', orgId)
  const enabled = state.status === 'ready' && state.list.enabled
  const editable = enabled && canEditTerms(scope, org, project)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const list = scope === 'organisation' ? await client.call('specs.orgTerms.list', { params: { orgId } }) : await client.call('specs.terms.list', { params: { orgId, projectId } })
      if (mine > drawn.current) {
        drawn.current = mine
        setState({ status: 'ready', list })
      }
      return list
    } catch (error) {
      if (mine === round.current) setState((before) => (before.status === 'ready' ? before : { status: 'error', error }))
      return null
    }
  }, [client, orgId, projectId, scope])
  useEffect(() => {
    // no answer about the other list
    drawn.current = round.current
    setState({ status: 'loading' })
    void load()
  }, [load])
  useEffect(() => {
    void loadStandard(orgId, projectId, client)
  }, [client, orgId, projectId])

  useEffect(() => {
    if (!focusOn || busy !== null) return
    setFocusOn(null)
    // whoever went on meanwhile keeps their place
    if (!isFocusLost()) return
    for (const selector of focusOn) {
      const found = root.current?.querySelector<HTMLElement>(selector)
      if (found) return found.focus()
    }
  }, [focusOn, busy])

  const create = useMemo(
    () =>
      new Submitter<CreateSpecTermBody, SpecTerm>((body, idempotencyKey) =>
        scope === 'organisation'
          ? client.call('specs.orgTerms.create', { params: { orgId }, body }, { idempotencyKey })
          : client.call('specs.terms.create', { params: { orgId, projectId }, body }, { idempotencyKey }),
      ),
    [client, orgId, projectId, scope],
  )
  const update = (term: SpecTerm, values: TermValues) => {
    const body = { ...bodyOf(values), revision: term.revision }
    return term.scope === 'organisation' ? client.call('specs.orgTerms.update', { params: { orgId, termId: term.id }, body }) : client.call('specs.terms.update', { params: { orgId, projectId, termId: term.id }, body })
  }

  const refused = (error: unknown): TermProblem => {
    const found = termProblem(error)
    if (found.notAllowed) onNotAllowed()
    return found
  }

  const changed = async (words: string) => {
    setAnnouncement(words)
    forgetProjectTerms()
    setChanges((n) => n + 1)
    await load()
  }

  /** A new term starts in the language the project's documents are written in. */
  const add = async () => {
    const { language } = await standardOf(orgId, projectId, client)
    show({ kind: 'add', values: { ...EMPTY_TERM, language }, title: null })
  }

  const placeOf = (form: Open) => `term.${scope === 'project' ? projectId : orgId}.${form.kind === 'edit' ? form.from.id : `add.${form.title ?? ''}`}`
  const editing = open?.kind === 'edit'
  /** The agent or somebody else changed the project's terms (or this page did, whose list is then read already). */
  const follow = async () => {
    missed.current = editing
    if (editing) return
    const list = await load()
    if (!list || (state.status === 'ready' && sameList(state.list, list))) return
    forgetProjectTerms()
    setChanges((n) => n + 1)
  }
  useProjectEventsOf(orgId, projectId, (event) => scope === 'project' && event.type === 'term.changed', () => void follow())
  useEffect(() => {
    if (!editing && missed.current) void follow()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the form's closing reads the list here
  }, [editing])

  const show = (next: Open | null) => {
    setOpen(next)
    setProblem(null)
    setRowProblem(null)
    if (next?.kind === 'add') requestAnimationFrame(() => formHeading.current?.focus())
    if (next?.kind === 'edit') setFocusOn(['[data-term-field="term"]'])
  }
  const close = (form: Open) => {
    forgetTermForm(placeOf(form))
    show(null)
    setFocusOn(form.kind === 'edit' ? [buttonOf('edit', form.from)] : ['[data-term-add]'])
  }

  /** The buttons of the rows after `term`'s, then of those before it, and the one that adds a term. */
  const buttonsAfter = (term: SpecTerm, action: RowAction): string[] => {
    const mine = shownTerms(state.status === 'ready' ? state.list.items : [], query).flatMap((row) => (row.term.scope === scope ? [row.term] : []))
    const at = mine.findIndex((item) => item.id === term.id)
    return [...[...mine.slice(at + 1), ...mine.slice(0, Math.max(at, 0))].filter((item) => action === 'edit' || item.state === 'proposed').map((item) => buttonOf(action, item)), '[data-term-add]']
  }

  /** Adds a term, or saves the change of `from`; answers what refused it, or null. */
  const send = async (from: SpecTerm | null, values: TermValues, done: () => void): Promise<TermProblem | null> => {
    setBusy(from?.id ?? 'add')
    try {
      if (from) {
        const saved = await update(from, values)
        done()
        await changed(t('specs.terms.saved', { term: saved.term }))
      } else {
        const outcome = await create.submit(bodyOf(values))
        if (outcome.kind === 'busy') return null
        if (outcome.kind === 'failed') throw outcome.error
        done()
        await changed(t('specs.terms.added', { term: outcome.value.term }))
      }
      return null
    } catch (error) {
      const found = refused(error)
      if (found.stale || found.gone) {
        // the next save is made from the row as it is now; what was typed stays in the form
        const list = await load()
        const now = from && list?.items.find((item) => item.id === from.id)
        if (now) setOpen((current) => (current?.kind === 'edit' && current.from.id === now.id ? { ...current, from: now } : current))
        else if (list && open?.kind === 'edit' && open.from.id === from?.id) {
          setOpen({ kind: 'add', values, title: null })
          return { key: 'specs.terms.errors.deleted' }
        }
      }
      return found
    } finally {
      setBusy(null)
    }
  }

  const save = async (form: Open, values: TermValues) => {
    if (busy) return
    setProblem(null)
    setProblem(await send(form.kind === 'edit' ? form.from : null, values, () => close(form)))
  }

  const agree = async (term: SpecTerm) => {
    if (busy) return
    setBusy(term.id)
    setRowProblem(null)
    try {
      const saved = await update(term, { ...valuesOfTerm(term), state: 'agreed' })
      await changed(t('specs.terms.agreed', { term: saved.term }))
      setFocusOn([...buttonsAfter(term, 'agree').slice(0, -1), buttonOf('edit', term)])
    } catch (error) {
      setRowProblem({ id: term.id, problem: refused(error) })
      void load()
    } finally {
      setBusy(null)
    }
  }

  /** USE-5: what the map says counts for the term from now on, or the term is offered to the map. */
  const putOnMap = async ({ do: what, term }: OnMapAsked) => {
    const body: SpecTermOnMapBody = what === 'take' ? { do: 'take', entry: term.map!.entry, revision: term.revision } : { do: 'propose', revision: term.revision }
    await (term.scope === 'organisation' ? client.call('specs.orgTerms.onMap', { params: { orgId, termId: term.id }, body }) : client.call('specs.terms.onMap', { params: { orgId, projectId, termId: term.id }, body }))
    setOnMap(null)
    await changed(t(what === 'take' ? 'specs.terms.map.taken' : 'specs.terms.map.proposedSaid', { term: term.term }))
    setFocusOn([buttonOf('edit', term)])
  }
  const onMapRefused = (error: unknown): TermProblem => {
    const found = refused(error)
    if (found.stale || found.gone) void load()
    return found
  }

  const askAgent = async (from: Element) => {
    const store = chatStoreFor(platform, { orgId, projectId })
    await store.open(null)
    store.setDraft(draftWith(t('specs.terms.agent.request'), store.snapshot().draft))
    openForQuestion({ from })
  }

  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />
  const items = state.status === 'ready' ? state.list.items : []
  const own = items.filter((item) => item.scope === scope)
  const rows = shownTerms(items, query)
  const full = own.length >= SPEC_TERM_LIMITS.perList

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-5" data-terms-settings={scope}>
      <ProjectSettingsHeading title={t('specs.terms.title')} description={t('specs.terms.intro')} />
      <p className="sr-only" role="status">{announcement}</p>
      <fieldset className="flex min-w-0 flex-col gap-2" data-terms-scope-picker="">
        <legend className="mb-1.5 text-label-sm font-semibold">{t('specs.terms.scope.label')}</legend>
        <div data-specs-segments="filter" className="flex w-fit max-w-full flex-wrap gap-1 border border-border bg-sunken">
          {(['project', 'organisation'] as const).map((value) => (
            <label key={value} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-label-sm text-muted-foreground hover:bg-fill-hover has-[:checked]:bg-accent-tint has-[:checked]:font-medium has-[:checked]:text-accent">
              <input
                type="radio"
                name={`${id}-scope`}
                value={value}
                checked={scope === value}
                disabled={busy !== null}
                onChange={() => {
                  setScope(value)
                  show(null)
                }}
                className="size-4 shrink-0 accent-accent-solid"
                data-terms-scope={value}
              />
              <span className="min-w-0 wrap-anywhere">{t(value === 'project' ? 'specs.terms.scope.project' : 'specs.terms.scope.organisation')}</span>
            </label>
          ))}
        </div>
        <p className="text-label-sm text-foreground/70">{t(scope === 'project' ? 'specs.terms.scope.projectHint' : 'specs.terms.scope.organisationHint')}</p>
      </fieldset>

      {state.status === 'loading' ? (
        <SkeletonRows rows={5} label={t('specs.terms.loading')} />
      ) : (
        <>
          {!enabled && <Notice tone="info">{t('specs.terms.off')}</Notice>}
          {enabled && !editable && <Notice tone="info">{who(scope === 'project' ? 'specs.terms.readOnly' : 'specs.terms.readOnlyOrganisation')}</Notice>}

          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <label htmlFor={`${id}-query`} className="text-label-sm font-medium">{t('specs.terms.find')}</label>
              <input id={`${id}-query`} type="search" dir="auto" value={query} onChange={(event) => setQuery(event.target.value)} className={INPUT} data-terms-query="" />
            </div>
            {editable && (
              <PrimaryButton className="min-h-11" onClick={() => void add()} disabled={busy !== null || full} data-term-add="">{t('specs.terms.add')}</PrimaryButton>
            )}
            {editable && agentOn && scope === 'project' && (
              <SecondaryButton className="min-h-11" onClick={(event) => void askAgent(event.currentTarget)} data-terms-ask-agent="">{t('specs.terms.agent.ask')}</SecondaryButton>
            )}
          </div>
          {editable && full && <p className="text-label-sm" role="status">{t('specs.terms.errors.full', { max: SPEC_TERM_LIMITS.perList })}</p>}

          {open?.kind === 'add' && editable && (
            <section aria-labelledby={`${id}-add`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}>
              <h3 id={`${id}-add`} ref={formHeading} tabIndex={-1} className="text-label font-semibold outline-none">{open.title ?? t('specs.terms.addTitle')}</h3>
              <TermForm key={`${open.title}:${open.values.term}`} name="add" place={placeOf(open)} initial={open.values} org={org} people={people} busy={busy === 'add'} problem={problem} submitLabel={t('specs.terms.save')} onSubmit={(values) => void save(open, values)} onCancel={() => close(open)} />
            </section>
          )}

          <p className="text-label-sm text-foreground/70" role="status" data-terms-count={rows.length}>
            {query.trim() ? t('specs.terms.found', { count: rows.length }) : t('specs.terms.count', { count: rows.length })}
          </p>
          {mapOn && rows.length > 0 && (
            <div className="@container -mb-3 px-4 text-label-sm text-muted-foreground" aria-hidden="true" data-terms-columns="">
              <div className={`hidden ${BESIDE_MAP}`}><span>{t('specs.terms.map.word')}</span><span>{t('specs.terms.map.means')}</span><span>{t('specs.terms.map.column')}</span></div>
            </div>
          )}
          {rows.length === 0 ? (
            !query.trim() && <ProjectEmpty icon={BookA}><p className="text-label-sm text-muted-foreground" data-terms-none="">{t('specs.terms.none')}</p></ProjectEmpty>
          ) : (
            <ul className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border" aria-label={t('specs.terms.title')} data-terms-list="">
              {rows.map((row) => (
                <li key={row.term.id} className="flex min-w-0 flex-col gap-3 p-4" data-term-id={row.term.id} data-term-row={row.term.term} data-term-scope={row.term.scope} data-term-state={row.term.state}>
                  {open?.kind === 'edit' && open.from.id === row.term.id && editable ? (
                    <TermForm name={row.term.term} place={placeOf(open)} initial={open.values} map={open.from.map} org={org} people={people} busy={busy === row.term.id} problem={problem} submitLabel={t('specs.terms.save')} onSubmit={(values) => void save(open, values)} onCancel={() => close(open)} />
                  ) : (
                    <TermRow
                      row={row}
                      orgSlug={org.slug}
                      map={mapOn ? { opens: memberAllows(org, 'company_map.read'), take: editable && row.term.scope === scope, propose: editable && row.term.scope === scope && memberAllows(org, 'company_map.write') } : null}
                      onMap={setOnMap}
                      scope={scope}
                      editable={editable}
                      busy={busy !== null}
                      problem={rowProblem?.id === row.term.id ? rowProblem.problem : null}
                      onAgree={() => void agree(row.term)}
                      onEdit={() => show({ kind: 'edit', from: row.term, values: valuesOfTerm(row.term) })}
                      onDelete={() => setDeleting(row.term)}
                      onDefineHere={() => show({ kind: 'add', values: { ...valuesOfTerm(row.term), ownerUserId: null, state: 'agreed' }, title: t('specs.terms.defineHereTitle', { term: row.term.term }) })}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}

          {scope === 'project' && enabled && (
            <TermMeanings
              org={org}
              project={project}
              client={client}
              items={items}
              editable={editable}
              busy={busy !== null}
              refresh={changes}
              // a form open above keeps what was typed in it
              onDecide={(decision) => ('update' in decision ? send(decision.update, decision.values, () => {}) : send(null, decision.create, () => {}))}
            />
          )}
        </>
      )}

      {onMap && <OnMapDialog asked={onMap} onDo={() => putOnMap(onMap)} onRefused={onMapRefused} onClose={() => setOnMap(null)} />}
      {deleting && (
        <ConfirmDialog
          name="delete-term"
          danger
          title={t('specs.terms.deleteTitle', { term: deleting.term })}
          description={t(deleting.scope === 'organisation' ? 'specs.terms.deleteBodyOrganisation' : 'specs.terms.deleteBody')}
          confirmLabel={t('specs.terms.delete')}
          busyLabel={t('specs.terms.deleting')}
          describe={(error) => {
            const found = refused(error)
            return { key: found.key, ...(found.values ? { values: found.values } : {}), ...(found.silent ? { silent: true } : {}) }
          }}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await unlessGone(deleting.scope === 'organisation'
              ? client.call('specs.orgTerms.delete', { params: { orgId, termId: deleting.id } })
              : client.call('specs.terms.delete', { params: { orgId, projectId, termId: deleting.id } }))
            setDeleting(null)
            await changed(t('specs.terms.deleted', { term: deleting.term }))
            setFocusOn(buttonsAfter(deleting, 'edit'))
          }}
        />
      )}
    </div>
  )
}

/** Word, Means, In the map: beside each other where there is room, and below each other on a phone. */
const BESIDE_MAP = '@2xl:grid @2xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1.25fr)] @2xl:gap-4'

interface TermRowProps {
  row: ShownTerm
  orgSlug: string
  /** USE-5: what they may do about the company map. Null while it is switched off. */
  map: BesideMap | null
  onMap(asked: OnMapAsked): void
  scope: TermsScope
  editable: boolean
  busy: boolean
  problem: TermProblem | null
  onAgree(): void
  onEdit(): void
  onDelete(): void
  onDefineHere(): void
}

function TermRow({ row, orgSlug, map, onMap, scope, editable, busy, problem, onAgree, onEdit, onDelete, onDefineHere }: TermRowProps) {
  const { t } = useTranslation()
  const { term, replaced, overrides } = row
  const changeable = editable && term.scope === scope
  const badge = (text: string, tone = 'bg-foreground/10') => <span className={`rounded px-1.5 text-label-sm text-foreground ${tone}`}>{text}</span>
  const words = (label: string, list: readonly string[]) =>
    list.length > 0 && (
      <div className="flex min-w-0 flex-wrap gap-x-1.5">
        <dt className="text-foreground/70">{label}</dt>
        <dd className="min-w-0 wrap-anywhere" dir="auto">{list.join(', ')}</dd>
      </div>
    )
  const word = (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="min-w-0 text-label font-medium wrap-anywhere" dir="auto">{term.term}</span>
      {term.state === 'proposed' && badge(t(term.source === 'agent' ? 'specs.terms.proposedByAgent' : 'specs.terms.proposed'), 'bg-info/10')}
      {term.scope === 'organisation' && scope === 'project' && badge(t('specs.terms.fromOrganisation'))}
      {overrides && badge(t('specs.terms.overrides'), 'bg-accent/15')}
      {term.language !== 'en' && badge(t(TERM_LANGUAGE_KEYS[term.language]))}
    </div>
  )
  const means = (
    <>
      {term.meaning ? <p className="text-label-sm whitespace-pre-line wrap-anywhere" dir="auto">{term.meaning}</p> : <p className="text-label-sm text-foreground/70">{t('specs.terms.noMeaning')}</p>}
      <dl className="flex min-w-0 flex-col gap-0.5 text-label-sm">
        {words(t('specs.terms.row.avoid'), term.avoid)}
        {words(t('specs.terms.row.exceptions'), term.exceptions)}
        {words(t('specs.terms.row.allowed'), term.allowed)}
        {term.codeName && words(t('specs.terms.row.codeName'), [term.codeName])}
        {term.ownerName && words(t('specs.terms.row.owner'), [term.ownerName])}
      </dl>
    </>
  )
  const isReplaced = replaced && scope === 'project' && <p className="text-label-sm text-foreground/70">{t('specs.terms.replacedHere')}</p>
  return (
    <>
      {map ? (
        <div className="@container min-w-0">
          <div className={`flex min-w-0 flex-col gap-2 ${BESIDE_MAP}`}>
            {word}
            <div className="flex min-w-0 flex-col gap-1.5">{means}{isReplaced}</div>
            <TermBesideMap term={term} may={map} orgSlug={orgSlug} busy={busy} onAsk={onMap} />
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-1.5">
          {word}
          {means}
          {term.map && <OnMap map={term.map} orgSlug={orgSlug} />}
          {isReplaced}
        </div>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
      {(changeable || (editable && scope === 'project' && term.scope === 'organisation' && !replaced)) && (
        <div className="flex flex-wrap gap-2">
          {changeable && term.state === 'proposed' && (
            <PrimaryButton onClick={onAgree} disabled={busy} aria-label={t('specs.terms.agreeNamed', { term: term.term })} data-term-agree={term.term}>{t('specs.terms.agree')}</PrimaryButton>
          )}
          {changeable && (
            <>
              <SecondaryButton onClick={onEdit} disabled={busy} aria-label={t('specs.terms.editNamed', { term: term.term })} data-term-edit={term.term}>{t('specs.terms.edit')}</SecondaryButton>
              <DangerButton onClick={onDelete} disabled={busy} aria-label={t('specs.terms.deleteNamed', { term: term.term })} data-term-delete={term.term}>{t('specs.terms.delete')}</DangerButton>
            </>
          )}
          {!changeable && (
            <SecondaryButton onClick={onDefineHere} disabled={busy} aria-label={t('specs.terms.defineHereNamed', { term: term.term })} data-term-define-here={term.term}>{t('specs.terms.defineHere')}</SecondaryButton>
          )}
        </div>
      )}
    </>
  )
}
