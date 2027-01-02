/**
 * Code that is probably never used, `/o/:orgSlug/specs/:projectKey/unused-code` (DBR-8), for everyone who reads the project:
 * what nothing in the code of a repository uses, and what lists from production say of it. A long recovery run and the agent leave
 * out the files in which everything is probably unused, and who edits the project's documents puts code back here.
 *
 * The page shows what the last look found, so it opens while the agent's machine sleeps; **Look** asks that machine again.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UNUSED_CODE_LIMITS, type SpecProjectDetail, type UnusedCode, type UnusedCodeItem, type UnusedCodeView, type UsageList } from '@nexgile/platform-client'
import { useWhoCan } from '../components/only-read'
import { unlessGone } from '../specs-errors'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { MachineState } from '../code-uses/UsesResult'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { OfRepository } from '../config-tables/OfRepository'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { designTextPath, unusedCodePath } from '../paths'
import { CodeList, NamedElsewhere } from './CodeList'
import { ImportListDialog } from './ImportListDialog'
import { useLook, type LookSnapshot } from './look-store'
import { firstView, unusedProblem, unusedSearchOf, type UnusedSearch } from './model'
import { UsageLists } from './UsageLists'

/** What the Uses page says of uses, said of code that nothing uses. */
export const MACHINE_WORDS: Readonly<Record<string, string>> = {
  'specs.codeUses.asleep': 'specs.unusedCode.machine.asleep',
  'specs.codeUses.startingUp': 'specs.unusedCode.machine.startingUp',
  'specs.codeUses.building': 'specs.unusedCode.machine.building',
  'specs.codeUses.buildingFirst': 'specs.unusedCode.machine.buildingFirst',
  'specs.codeUses.noGraph.notAvailable': 'specs.unusedCode.machine.notAvailable',
  'specs.codeUses.noGraph.off': 'specs.unusedCode.machine.off',
  'specs.codeUses.unavailable.oldVersion': 'specs.unusedCode.machine.oldVersion',
  'specs.codeUses.unavailable.tooMany': 'specs.unusedCode.machine.tooMany',
  'specs.codeUses.errors.notRead': 'specs.unusedCode.machine.notRead',
  'specs.codeUses.errors.noMachines': 'specs.unusedCode.machine.noMachines',
}

export default function UnusedCodePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <UnusedView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

interface ViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

function UnusedView({ org, project, client }: ViewProps) {
  const { t } = useTranslation()
  const on = useFlag('specs.unused_code', org.orgId)
  const search = unusedSearchOf(useShellSearch())
  const go = (next: Partial<UnusedSearch>) => navigateShell(unusedCodePath(org.slug, project.key, { ...search, ...next }))
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={t('specs.unusedCode.title')}>
      <ShellLink href={designTextPath(org.slug, project.key)} className="self-start text-label-sm hover:text-accent">{t('specs.codeUses.back')}</ShellLink>
      {on ? (
        <OfRepository org={org} project={project} client={client} repository={search.repository} onChoose={(repository) => go({ repository, view: null, words: '' })}>
          {(repository) => <OfCode org={org} project={project} client={client} repository={repository} view={search.view} words={search.words} onShow={go} />}
        </OfRepository>
      ) : (
        <div data-unused-off=""><Notice tone="info">{t('specs.unusedCode.off')}</Notice></div>
      )}
    </ProjectFrame>
  )
}

interface Shown {
  code: UnusedCode
  view: UnusedCodeView
  /** How many come before the first of these. The one asked for last may still be on its way. */
  offset: number
}

function OfCode({ org, project, client, repository, view, words, onShow }: ViewProps & { repository: string; view: UnusedCodeView | null; words: string; onShow(next: Partial<UnusedSearch>): void }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id }
  const graphOn = useFlag('cloud.code_graph', org.orgId)
  const [offset, setOffset] = useState(0)
  useEffect(() => setOffset(0), [view])
  const read = useCallback(async (): Promise<Shown> => {
    const get = (which: UnusedCodeView) => client.call('specs.unusedCode.get', { params: { orgId: org.orgId, projectId: project.id }, query: { repository, view: which, ...(words ? { search: words } : {}), ...(offset > 0 ? { offset } : {}) } })
    const code = await get(view ?? 'probably_unused')
    const first = view ?? firstView(code.counts)
    return { code: first === (view ?? 'probably_unused') ? code : await get(first), view: first, offset }
  }, [client, org.orgId, project.id, repository, view, words, offset])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  // another page or view is on its way: the one before stays until it is there
  const [last, setLast] = useState<Shown | null>(null)
  useEffect(() => {
    if (state.status === 'ready') setLast(state.value)
    // after the last piece of a page was put back, the page before it is shown
    if (state.status === 'ready' && offset > 0 && offset >= state.value.code.total) setOffset(Math.max(0, offset - UNUSED_CODE_LIMITS.page))
  }, [state, offset])
  const onLooked = useCallback(() => void reload(true), [reload])
  const { snapshot, store } = useLook(client, org.orgId, project.id, repository, onLooked)
  const [open, setOpen] = useState<{ remove: UsageList } | 'import' | null>(null)
  const [imported, setImported] = useState<string | null>(null)
  const keep = async (item: UnusedCodeItem, kept: boolean) => {
    await client.call('specs.unusedCode.keep', { params, body: { repository, file: item.file, name: item.name, in: item.in, kept } })
    await reload(true)
  }
  if (state.status === 'error') return <div data-unused-refused=""><SpecsProblemNotice problem={unusedProblem(state.error)} onRetry={() => void reload(false)} /></div>
  const shown = state.status === 'ready' ? state.value : last
  if (!shown) return <SkeletonRows rows={5} label={t('specs.unusedCode.loading')} />
  const { code } = shown
  const may = (action: UnusedCode['allowed'][number]) => code.allowed.includes(action)
  return (
    <>
      <Summary code={code} snapshot={snapshot} mayLook={graphOn && may('look')} graphOn={graphOn} onLook={() => void store.ask()} onStart={() => void store.start()} />
      <UsageLists lists={code.lists} mayImport={may('import')} said={imported} onImport={() => setOpen('import')} onRemove={(list) => setOpen({ remove: list })} />
      {code.look && (
        <CodeList
          code={code}
          view={shown.view}
          words={words}
          offset={shown.offset}
          busy={state.status === 'loading'}
          mayKeep={may('keep')}
          onView={(next) => onShow({ view: next })}
          onSearch={(next) => {
            onShow({ words: next })
            setOffset(0)
          }}
          onOffset={setOffset}
          onKeep={keep}
        />
      )}
      {code.look && code.look.namedTotal > 0 && <NamedElsewhere look={code.look} />}
      {open === 'import' && (
        <ImportListDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          onClose={() => setOpen(null)}
          onImported={(list) => {
            setImported(list.name)
            setOpen(null)
            void reload(true)
          }}
        />
      )}
      {open !== null && open !== 'import' && (
        <ConfirmDialog
          name="remove-usage-list"
          title={t('specs.unusedCode.removal.title', { list: open.remove.name })}
          description={<p>{t('specs.unusedCode.removal.text')}</p>}
          confirmLabel={t('specs.unusedCode.lists.remove')}
          busyLabel={t('specs.unusedCode.removal.busy')}
          danger
          describe={unusedProblem}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await unlessGone(client.call('specs.unusedCode.removeList', { params: { ...params, listId: open.remove.id } }))
            setImported(null)
            setOpen(null)
            await reload(true)
          }}
        />
      )}
    </>
  )
}

export interface SummaryProps {
  code: Pick<UnusedCode, 'look' | 'leftOut' | 'short' | 'counts' | 'lists'>
  snapshot: LookSnapshot
  mayLook: boolean
  graphOn: boolean
  onLook(): void
  onStart(): void
}

/** What the last look found, what a run leaves out for it, and the look itself. */
export function Summary({ code: { look, leftOut, short, counts }, snapshot, mayLook, graphOn, onLook, onStart }: SummaryProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const { answer, asking, starting } = snapshot
  const problem = snapshot.problem && { ...snapshot.problem, key: MACHINE_WORDS[snapshot.problem.key] ?? snapshot.problem.key }
  const waits = answer !== null && answer.state !== 'answered' && answer.state !== 'looking'
  const LookButton = look ? SecondaryButton : PrimaryButton
  return (
    <section aria-labelledby="unused-summary" aria-busy={asking} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-unused-summary={look ? 'looked' : 'none'}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl">
          <h2 id="unused-summary" className="text-label-lg font-semibold">{t('specs.unusedCode.summary.title')}</h2>
          <p className="text-label-sm text-foreground/70">{t('specs.unusedCode.intro')}</p>
        </div>
        {mayLook && !waits && <LookButton onClick={onLook} disabled={asking} aria-disabled={asking} data-unused-look="">{t(asking ? 'specs.unusedCode.look.busy' : look ? 'specs.unusedCode.look.again' : 'specs.unusedCode.look.first')}</LookButton>}
      </div>
      {waits && <MachineState answer={answer} starting={starting} asking={asking} words={MACHINE_WORDS} onStart={onStart} onAsk={onLook} />}
      <SpecsProblemNotice problem={problem} />
      {!graphOn && <Notice tone="info">{t('specs.unusedCode.graphOff')}</Notice>}
      <div role="status" className="flex min-w-0 flex-col gap-1 text-label-sm">
        {asking && !waits && <p data-unused-looking="">{t('specs.unusedCode.look.going')}</p>}
        {look ? (
          <>
            <p data-unused-left-out={leftOut.files}>
              {leftOut.files > 0
                ? t('specs.unusedCode.summary.leftOut', { count: leftOut.files, files: formatNumber(leftOut.files), lines: formatNumber(leftOut.lines) })
                : t(counts.probably_unused > 0 ? 'specs.unusedCode.summary.noWholeFile' : 'specs.unusedCode.summary.nothing')}
            </p>
            <p className="text-foreground/70" data-unused-commit={look.commit ?? ''}>
              {t('specs.unusedCode.look.files', { count: look.files, files: formatNumber(look.files) })}{' '}
              {look.commit ? t('specs.unusedCode.look.at', { commit: look.commit.slice(0, 7), when: formatDateTime(look.at) }) : t('specs.unusedCode.look.atTime', { when: formatDateTime(look.at) })}
            </p>
          </>
        ) : (
          <p data-unused-never="">{who(mayLook ? 'specs.unusedCode.look.none' : 'specs.unusedCode.look.noneReader')}</p>
        )}
      </div>
      {look?.cut && <Notice tone="info">{t('specs.unusedCode.look.cut')}</Notice>}
      {short && <div data-unused-short=""><Notice tone="info"><strong className="font-medium">{t('specs.unusedCode.summary.short', { months: UNUSED_CODE_LIMITS.wholeYearMonths })}</strong></Notice></div>}
    </section>
  )
}
