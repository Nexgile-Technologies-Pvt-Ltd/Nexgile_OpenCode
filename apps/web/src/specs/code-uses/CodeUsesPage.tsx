/**
 * Uses, `/o/:orgSlug/specs/:projectKey/uses` (DBR-4), for everyone who reads the project: what uses a table, a column, a
 * file, a program or a routine in one of the project's repositories. A person types its name and chooses which one when
 * several have it; the uses are grouped by kind and folder, each with its file, 200 at first. The question is in the
 * address, so a colleague opens the same answer and Back goes to the question before.
 *
 * The answer is from the code graph of the project's agent, whose machine sleeps when nobody uses it: only a person's
 * **Start** wakes it.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_USE_KINDS, CODE_USES_LIMITS, type CodeUsesAnswered, type CodeUsesQuery, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useMoreAgain } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { UnreadOfProject } from '../components/UnreadRepositories'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { codeUsesPath, designTextPath, projectSettingsPath } from '../paths'
import { projectAllows } from '../permissions'
import { KIND_KEYS, oneLine, usesProblem, usesQuery, usesSearchOf, type UsesSearch } from './model'
import { UseGroups, USES_LINK, UsesResult } from './UsesResult'
import type { UsesClient } from './store'
import { useUses } from './useUses'

const FIELD = 'h-10 w-full min-w-0 rounded-md border border-border bg-background px-3 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent'

export default function CodeUsesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <UsesView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

export interface UsesRepository {
  id: string
  fullName: string
}

/** The project's repositories that can be asked about. */
export async function usesRepositories(client: UsesClient, orgId: string, projectId: string): Promise<UsesRepository[]> {
  const all: UsesRepository[] = []
  let cursor: string | undefined
  // a project has at most 200
  for (let page = 0; page < 3; page++) {
    const { items, nextCursor } = await client.call('specs.repositories.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    all.push(...items.filter((r) => !r.removed).map(({ id, fullName }) => ({ id, fullName })))
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
  }
  return all
}

function UsesView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const on = useFlag('cloud.code_graph', org.orgId)
  const search = usesSearchOf(useShellSearch())
  const read = useCallback(() => usesRepositories(client, org.orgId, project.id), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const repositories = state.status === 'ready' ? state.value : []
  const repository = search.repository ? (repositories.find((r) => r.id === search.repository) ?? null) : (repositories[0] ?? null)
  const query = usesQuery(search, repository?.id ?? null)
  /** Counts the presses of the button: each asks, also the question that is answered already. */
  const [asked, setAsked] = useState(0)
  const ask = (next: { repository: string; name: string; column: string }) => {
    const path = codeUsesPath(org.slug, project.key, { ...next, tests: search.tests })
    // also where the address only names now what was asked already, such as the project's one repository
    setAsked((n) => n + 1)
    if (path !== `${window.location.pathname}${window.location.search}`) navigateShell(path)
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={t('specs.codeUses.title')}>
      <ShellLink href={designTextPath(org.slug, project.key)} className="self-start text-label-sm hover:text-accent">
        {t('specs.codeUses.back')}
      </ShellLink>
      {!on ? (
        <div data-uses-off=""><Notice tone="info">{t('specs.codeUses.off')}</Notice></div>
      ) : state.status === 'loading' ? (
        <SkeletonRows rows={2} label={t('specs.codeUses.loading')} />
      ) : state.status === 'error' ? (
        <SpecsProblemNotice problem={usesProblem(state.error)} onRetry={() => void reload(false)} />
      ) : repositories.length === 0 ? (
        <UnreadOfProject
          client={client}
          org={org}
          project={project}
          none={
            <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 text-label-sm sm:p-5`} data-uses-no-repository="">
              <p>{t('specs.codeUses.errors.noRepository')}</p>
              {projectAllows(project, 'repositories.manage') && <ShellLink href={projectSettingsPath(org.slug, project.key, 'repositories')} className={`w-fit ${USES_LINK}`}>{t('specs.codeUses.connect')}</ShellLink>}
            </div>
          }
        />
      ) : (
        <>
          <UsesForm repositories={repositories} repository={repository?.id ?? repositories[0]!.id} search={search} onAsk={ask} />
          {search.repository && !repository && <SpecsProblemNotice problem={{ key: 'specs.codeUses.errors.disconnected' }} />}
          {query && (
            <Uses
              key={asked}
              orgId={org.orgId}
              projectId={project.id}
              query={query}
              search={search}
              client={client}
              path={(change) => codeUsesPath(org.slug, project.key, { ...search, repository: query.repository, ...change })}
            />
          )}
        </>
      )}
    </ProjectFrame>
  )
}

/** The question. Pressing the button asks; typing alone does not. */
export function UsesForm({ repositories, repository, search, onAsk }: { repositories: readonly UsesRepository[]; repository: string; search: UsesSearch; onAsk(next: { repository: string; name: string; column: string }): void }) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState(repository)
  const [name, setName] = useState(search.name)
  const [column, setColumn] = useState(search.column)
  const [missing, setMissing] = useState(false)
  // Back, Forward and a choice below change the question: the fields say what is answered
  useEffect(() => {
    setChosen(repository)
    setName(search.name)
    setColumn(search.column)
    setMissing(false)
  }, [repository, search.name, search.column])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const next = oneLine(name, CODE_USES_LIMITS.symbolChars)
    setMissing(!next)
    if (!next) return input.current?.focus()
    onAsk({ repository: chosen, name: next, column: oneLine(column, CODE_USES_LIMITS.columnChars) })
  }
  return (
    <form onSubmit={submit} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-uses-form="" noValidate>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.codeUses.intro')}</p>
      {repositories.length > 1 && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.codeUses.repository')}</label>
          <select id={`${id}-repository`} value={chosen} onChange={(event) => setChosen(event.target.value)} className={FIELD} data-uses-repository="">
            {repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
          </select>
        </div>
      )}
      <div className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.codeUses.name')}</label>
          <input
            ref={input}
            id={`${id}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={CODE_USES_LIMITS.symbolChars}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={missing}
            aria-describedby={`${id}-name-hint`}
            className={`${FIELD} font-mono`}
            data-uses-name=""
          />
          <p id={`${id}-name-hint`} className={`text-label-sm ${missing ? 'text-destructive' : 'text-foreground/70'}`} data-uses-name-missing={missing ? '' : undefined}>
            {t(missing ? 'specs.codeUses.nameMissing' : 'specs.codeUses.nameHint')}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-column`} className="text-label-sm font-medium">{t('specs.codeUses.column')}</label>
          <input id={`${id}-column`} value={column} onChange={(event) => setColumn(event.target.value)} maxLength={CODE_USES_LIMITS.columnChars} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={`${id}-column-hint`} className={`${FIELD} font-mono`} data-uses-column="" />
          <p id={`${id}-column-hint`} className="text-label-sm text-foreground/70">{t('specs.codeUses.columnHint')}</p>
        </div>
      </div>
      <PrimaryButton type="submit" className="self-start" data-uses-ask="">{t('specs.codeUses.ask')}</PrimaryButton>
    </form>
  )
}

/** Which kinds of use are listed, and whether those in tests are. */
export function UsesFilters({ answer, search, onChange }: { answer: CodeUsesAnswered; search: UsesSearch; onChange(change: Partial<Pick<UsesSearch, 'kind' | 'tests'>>): void }) {
  const { t } = useTranslation()
  const { counts, inTests } = answer
  const kinds = CODE_USE_KINDS.filter((kind) => counts[kind] > 0 || kind === search.kind)
  const all = CODE_USE_KINDS.reduce((sum, kind) => sum + counts[kind], 0)
  if (all === 0 && inTests === 0) return null
  const button = (kind: UsesSearch['kind'], label: string, count: number) => (
    <button
      key={kind ?? 'all'}
      type="button"
      aria-pressed={search.kind === kind}
      onClick={() => onChange({ kind })}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border px-3 text-label-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:bg-accent-tint aria-pressed:font-medium"
      data-uses-kind={kind ?? 'all'}
    >
      {label} <span className="tabular-nums">{formatNumber(count)}</span>
    </button>
  )
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" data-uses-filters="">
      <div role="group" aria-label={t('specs.codeUses.filter')} className="flex min-w-0 flex-wrap gap-2">
        {button(null, t('specs.codeUses.kind.all'), all)}
        {kinds.map((kind) => button(kind, t(KIND_KEYS[kind]), counts[kind]))}
      </div>
      {inTests > 0 && (
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={!search.tests} onChange={(event) => onChange({ tests: !event.target.checked })} className="size-4" data-uses-hide-tests="" />
          {t('specs.codeUses.hideTests', { count: inTests, uses: formatNumber(inTests) })}
        </label>
      )}
    </div>
  )
}

function Uses({ orgId, projectId, query, search, client, path }: { orgId: string; projectId: string; query: CodeUsesQuery; search: UsesSearch; client: UsesClient; path(change: Partial<UsesSearch>): string }) {
  const { t } = useTranslation()
  const { snapshot, store } = useUses(client, orgId, projectId, query)
  const area = useRef<HTMLElement>(null)
  const pressed = useRef(false)
  const answered = snapshot.answer?.state === 'answered' ? snapshot.answer : null
  const hasMore = answered !== null && snapshot.uses.length < answered.total && snapshot.uses.length < CODE_USES_LIMITS.maxUses
  useMoreAgain('code-uses', answered ? snapshot.uses.length : null, hasMore && !snapshot.asking ? () => void store.more() : null)
  // the last page was read and its button is gone: the focus goes to the line that counts them
  const all = snapshot.answer?.state === 'answered' && snapshot.uses.length >= snapshot.answer.total
  useEffect(() => {
    if (!pressed.current || snapshot.asking) return
    pressed.current = false
    if (all) area.current?.querySelector<HTMLElement>('[data-uses-shown]')?.focus()
  }, [all, snapshot.asking])
  return (
    <section ref={area} aria-label={t('specs.codeUses.result')} className={`${SPECS_PANEL} min-w-0 p-4 sm:p-5`} data-uses-result="">
      <UsesResult
        snapshot={snapshot}
        pick={(thing, name, label) => <ShellLink href={path({ name: thing.name, match: thing.match, column: search.column, kind: null })} aria-label={label} className={USES_LINK}>{name}</ShellLink>}
        onStart={() => void store.start()}
        onAsk={() => void store.ask()}
        filters={snapshot.answer?.state === 'answered' && <UsesFilters answer={snapshot.answer} search={search} onChange={(change) => navigateShell(path(change), { replace: true })} />}
      >
        {(answer, uses) => (
          <>
            <UseGroups uses={uses} total={answer.total} what={answer.target?.what} />
            {uses.length < answer.total && uses.length < CODE_USES_LIMITS.maxUses && (
              <SecondaryButton
                className="self-start"
                onClick={() => {
                  pressed.current = true
                  void store.more()
                }}
                disabled={snapshot.asking}
                aria-disabled={snapshot.asking}
                data-uses-more=""
              >
                {snapshot.asking ? t('specs.codeUses.asking') : t('specs.codeUses.showMore', { uses: formatNumber(Math.min(CODE_USES_LIMITS.pageSize, answer.total - uses.length)) })}
              </SecondaryButton>
            )}
          </>
        )}
      </UsesResult>
    </section>
  )
}
