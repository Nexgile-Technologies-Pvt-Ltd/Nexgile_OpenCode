/**
 * One project of the app store (#1775): `/store/ready/:readyId` for one that comes with Nexgile, and `/store/:entryId` for one of the
 * organisation, with `?version=` for another one than the newest. Everything of it can be read before anybody uses it: what it needs, the
 * flow, the agents, the rules, the texts and the tests. The open step and file stand in the address too.
 *
 * Whoever decides about a version finds here what is different from the one that everybody sees now.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { filesOfReady, isReadyId, summaryOf, whatToChange, type ReadyId, type ToChange } from '@nexgile/agent-spec/app-store'
import { bytesOfWords, type PackageFiles, type PackageModel, type ReadResult } from '@nexgile/agent-spec/files'
import { testsThatAsk } from '@nexgile/agent-spec/judges'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioComparison, type StudioMapKind, type StudioStoreEntry, type StudioStoreSummary, type StudioStoreVersion } from '@nexgile/platform-client'
import type { Finding } from '@nexgile/agent-picture'
import { workflowsOf } from '@nexgile/agent-picture/files'
import { usePageSearch } from '@nexgile/ui/page-search'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { useFlagOffByDefault, useSetFlag } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { shellTitle, useWholeTitle } from '../../shell/titles'
import { WorkflowCanvas } from '../canvas/WorkflowCanvas'
import { stepTitles } from '../changes/comparison'
import { InWords, talkOf } from '../changes/InWords'
import { FOCUS, LINK, Problem } from '../changes/parts'
import { useRead, useReadBack } from '../changes/use-read'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE, SUMMARY } from '../layout'
import { Says } from '../ontology/EntryView'
import { studioGivingPath, studioReadyPath, studioStoreEntryPath, studioStorePath } from '../paths'
import { appsOf } from '../project/apps'
import { checkFiles } from '../project/check'
import { Belongs, mayOnThing } from '../units/Belongs'
import { useWhileOn } from '../while-on'
import { Decide } from './Decide'
import { NeedsList } from './Needs'
import { AreaMark, IndustryMark, StateMark } from './parts'
import { readyOnShelf, versionOnShelf, type OnShelf } from './shelf'
import { holdsWords, personWords } from './store-words'
import { UseButton } from './UseDialog'

export type Place = Readonly<Record<string, string | null | undefined>>
export interface Opened {
  files: PackageFiles
  read: ReadResult
  findings: readonly Finding[]
}
export const openFiles = async (files: PackageFiles): Promise<Opened> => ({ files, ...checkFiles(files, await appsOf(files)) })

export function Part({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-store-part={name}>
      <h2 id={id} className={SECTION_TITLE}>{title}</h2>
      {children}
    </section>
  )
}

/**
 * A line that opens. What is in it is made when somebody opens it: a project can have hundreds of files.
 * The title and what it is about are one text: as two boxes beside each other, a long second one left the title one letter in a line.
 */
function Fold({ name, title, about, isWanted = false, children }: { name: string; title: string; about?: string | undefined; isWanted?: boolean; children(): ReactNode }) {
  const [isOpen, setIsOpen] = useState(isWanted)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const fold = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!isWanted) return
    setIsOpen(true)
    fold.current?.scrollIntoView({ block: 'start' })
    fold.current?.querySelector('summary')?.focus({ preventScroll: true })
  }, [isWanted])
  return (
    <details ref={fold} open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)} className="min-w-0 scroll-mt-4" data-store-fold={name}>
      <summary className={SUMMARY}><span dir="auto" className="min-w-0 wrap-anywhere">{title}{about && <bdi className="ms-2 font-normal text-secondary">{about}</bdi>}</span></summary>
      {(isOpen || isSearched) && <div className="min-w-0 px-1 pt-3 pb-1 text-label-sm">{children()}</div>}
    </details>
  )
}
const Folds = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col gap-2">{children}</div>
const Text = ({ label, children }: { label: string; children: string }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <p className="font-semibold">{label}</p>
    <p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(children)}</p>
  </div>
)
const Raw = ({ label, children }: { label: string; children: string }) => (
  <pre dir="ltr" tabIndex={0} role="group" aria-label={label} className={`max-h-[60dvh] min-w-0 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere ${FOCUS}`}>{written(children)}</pre>
)

export function Flow({ opened: { files, read, findings }, query, onPlace }: { opened: Opened; query: URLSearchParams; onPlace(place: Place): void }) {
  const { t } = useTranslation()
  const choice = useId()
  const workflows = useMemo(() => workflowsOf(files), [files])
  const wanted = query.get('workflow')
  const shown = workflows.find(({ id }) => id === wanted) ?? workflows[0]
  const shownId = shown?.id
  const onStep = useCallback((step: string | null) => onPlace({ workflow: shownId, step }), [onPlace, shownId])
  if (!shown) return <p className="text-label-sm">{t('studio.canvas.noWorkflowTitle')}</p>
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border min-[50rem]:h-[38rem]">
      <WorkflowCanvas key={shown.id} files={files} model={read.package.model} path={shown.path} findings={findings} step={!wanted || wanted === shown.id ? query.get('step') : null} onStep={onStep}>
        {workflows.length > 1 && (
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor={choice} className="shrink-0 text-label-sm font-medium">{t('studio.canvas.workflow')}</label>
            <select id={choice} value={shown.id} onChange={(event) => onPlace({ workflow: event.target.value, step: null })} className={`h-8 max-w-64 min-w-0 truncate rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-choose-workflow="">
              {workflows.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          </div>
        )}
      </WorkflowCanvas>
    </div>
  )
}

/** With whom people talk, and what they can ask (#2087): the first thing to see in a project without a flow. */
function Talk({ agents }: { agents: readonly AgentPackage['agents'][string][] }) {
  const { t } = useTranslation()
  return (
    <Part name="talk" title={t('studio.store.part.talk')}>
      {agents.map(({ id, title, description, chat }) => (
        <div key={id} className="flex min-w-0 flex-col gap-2 text-label-sm" data-store-talk={id}>
          <p dir="auto" className="wrap-anywhere"><span className="font-semibold">{written(title)}</span>{description && <span className="text-secondary"> {written(description)}</span>}</p>
          {chat!.examples && chat!.examples.length > 0 && (
            <ul role="list" aria-label={t('studio.store.talk.examples')} className="flex min-w-0 flex-wrap gap-2">
              {chat!.examples.map((example, index) => <li key={index} dir="auto" className="min-w-0 rounded-lg border border-border bg-sunken px-3 py-1.5 wrap-anywhere">{written(example)}</li>)}
            </ul>
          )}
        </div>
      ))}
    </Part>
  )
}

const MAP_PARTS = [['rules', 'rule'], ['actions', 'action'], ['reads', 'read'], ['objects', 'object'], ['numbers', 'number'], ['examples', 'example'], ['links', 'link'], ['things', 'thing'], ['matches', 'match'], ['words', 'word']] as const satisfies readonly (readonly [keyof PackageModel, StudioMapKind])[]

/** What is in the package, in words. A file that can not be read stands among the files. */
export function Inside({ opened: { files, read }, wantedFile }: { opened: Opened; wantedFile: string | null }) {
  const { t } = useTranslation()
  const { model } = read.package
  const agents = Object.entries(model.agents)
  const documents = Object.entries(model.documents)
  const tests = Object.entries(model.tests)
  const judged = useMemo(() => testsThatAsk(model as AgentPackage), [model])
  const entries = MAP_PARTS.flatMap(([part, kind]) => Object.entries(model[part] as Readonly<Record<string, Readonly<Record<string, unknown>>>>).map(([id, content]) => ({ id, kind, content })))
  const decoder = useMemo(() => new TextDecoder(), [])
  const text = (path: string) => decoder.decode(files.get(path))
  return (
    <>
      {agents.length > 0 && (
        <Part name="agents" title={t('studio.store.part.agents')}>
          <Folds>
            {agents.map(([id, { title, description, role, instructions, model: asks }]) => (
              <Fold key={id} name={`agent ${id}`} title={written(title)} about={description && written(description)}>
                {() => <div className="flex min-w-0 flex-col gap-3"><Text label={t('studio.store.agent.role')}>{role}</Text><Text label={t('studio.store.agent.instructions')}>{instructions}</Text><Text label={t('studio.store.agent.model')}>{asks}</Text></div>}
              </Fold>
            ))}
          </Folds>
        </Part>
      )}
      {entries.length > 0 && (
        <Part name="map" title={t('studio.store.part.map')}>
          <Folds>
            {entries.map(({ id, kind, content }) => (
              <Fold key={`${kind} ${id}`} name={`${kind} ${id}`} title={written(String(content.title ?? id))} about={t(`studio.map.kind.${kind}`)}>{() => <Says entry={{ kind, content: content as never }} />}</Fold>
            ))}
          </Folds>
        </Part>
      )}
      {documents.length > 0 && (
        <Part name="documents" title={t('studio.store.part.documents')}>
          <Folds>{documents.map(([id, { title, body }]) => <Fold key={id} name={`document ${id}`} title={written(title)}>{() => <Raw label={title}>{body}</Raw>}</Fold>)}</Folds>
        </Part>
      )}
      {tests.length > 0 && (
        <Part name="tests" title={t('studio.store.part.tests')}>
          <p className="text-label-sm text-secondary">{t('studio.store.part.testsAbout')}</p>
          {judged.tests > 0 && <p className="text-label-sm text-secondary" data-store-judged={judged.tests}>{t('studio.store.part.testsJudged', { count: judged.tests, number: formatNumber(judged.tests), roles: formatList(judged.roles) })}</p>}
          <Folds>{tests.map(([id, { title }]) => <Fold key={id} name={`test ${id}`} title={written(title)}>{() => <Raw label={title}>{text(`tests/${id}.yaml`)}</Raw>}</Fold>)}</Folds>
        </Part>
      )}
      <Part name="files" title={t('studio.store.part.files')}>
        <Folds>{[...files.keys()].sort().map((path) => <Fold key={path} name={path} title={path} isWanted={path === wantedFile}>{() => <Raw label={path}>{text(path)}</Raw>}</Fold>)}</Folds>
      </Part>
    </>
  )
}

const CHANGE_KINDS: ReadonlyArray<readonly [RegExp, string, (model: PackageModel, id: string) => string | undefined]> = [
  [/^agents\/(.+)\.yaml$/, 'studio.store.change.agent', (model, id) => model.agents[id]?.title],
  [/^ontology\/rules\/(.+)\.yaml$/, 'studio.store.change.rule', (model, id) => model.rules[id]?.title],
  [/^ontology\/actions\/(.+)\.yaml$/, 'studio.store.change.action', (model, id) => model.actions[id]?.title],
  [/^documents\/(.+)\.md$/, 'studio.store.change.document', (model, id) => model.documents[id]?.title],
  [/^workflows\/(.+)\.yaml$/, 'studio.store.change.workflow', (model, id) => model.workflows[id]?.title],
]
/** What a company changes first in a ready project (LIB-4). Each line opens the file that it speaks of. */
function Change({ change, model, hrefOf }: { change: readonly ToChange[]; model: PackageModel; hrefOf(place: Place): string }) {
  const { t } = useTranslation()
  const nameOf = (file: string): string => {
    for (const [pattern, key, titleOf] of CHANGE_KINDS) {
      const id = pattern.exec(file)?.[1]
      if (id !== undefined) return t(key, { title: written(titleOf(model, id) ?? id) })
    }
    return t('studio.store.change.connections')
  }
  return (
    <Part name="change" title={t('studio.store.change.title')}>
      <p className="text-label-sm text-secondary">{t('studio.store.change.about')}</p>
      <ol role="list" className="flex min-w-0 flex-col gap-3 text-label-sm">
        {change.map(({ file, what }) => (
          <li key={file} className="flex min-w-0 flex-col gap-0.5" data-store-change={file}>
            <ShellLink href={hrefOf({ file })} dir="auto" className={`self-start wrap-anywhere ${LINK}`}>{nameOf(file)}</ShellLink>
            <p>{what}</p>
          </li>
        ))}
      </ol>
    </Part>
  )
}

/** What a version changed, in words. `from`: the one that it is compared with. `read` stays the same function for the same two versions. */
export function Different({ read, from, model, hrefOf }: { read(signal: AbortSignal): Promise<StudioComparison>; from: number; model: PackageModel; hrefOf(place: Place): string }) {
  const { t } = useTranslation()
  const { value: comparison, error, again } = useRead(read)
  const titles = useMemo(() => stepTitles(model), [model])
  const talk = useMemo(() => comparison && talkOf(comparison, ({ form, file, workflow, step }) => hrefOf(form === 'files' ? { file } : { workflow, step })), [comparison, hrefOf])
  return (
    <Part name="different" title={t('studio.store.different', { number: from })}>
      {error !== null ? <Problem error={error} onRetry={again} /> : comparison && talk ? <InWords comparison={comparison} talk={talk} titles={titles} /> : <LoadingRows label={t('studio.changes.reading')} />}
    </Part>
  )
}

const StoreDifferent = ({ client, orgId, entryId, from, to, ...rest }: { client: StudioClient; orgId: string; entryId: string; from: number; to: number; model: PackageModel; hrefOf(place: Place): string }) => {
  const read = useCallback((signal: AbortSignal) => client.call('studio.store.compare', { params: { orgId, entryId }, query: { from, to } }, { signal }), [client, orgId, entryId, from, to])
  return <Different read={read} from={from} {...rest} />
}

export const NeedsAndHolds = ({ summary }: { summary: StudioStoreSummary }) => {
  const { t } = useTranslation()
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Part name="needs" title={t('studio.store.needs.title')}><NeedsList needs={summary.needs} /></Part>
      <Part name="holds" title={t('studio.store.holds.title')}><ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">{holdsWords(t, summary.holds).map((words) => <li key={words}>{words}</li>)}</ul></Part>
    </div>
  )
}

interface LookProps {
  client: StudioClient
  one: OnShelf
  opened: Opened
  /** The address of this page with another step or file. */
  hrefOf(place: Place): string
  /** The store is another one now. */
  onChanged(): void
  /** What a company changes first in one that comes with Nexgile. */
  change?: readonly ToChange[] | null
  /** For one that another organisation gave (LIB-4): who made it, and what stands above everything that is in it. */
  made?: ReactNode
  children?: ReactNode
}

export function Look({ client, one, opened, hrefOf, onChanged, change = null, made, children }: LookProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const query = new URLSearchParams(useShellSearch())
  useWholeTitle(shellTitle(written(one.title), t('web.shell.productName'), org.name))
  const { from, title, description, area, industry } = one
  const { model } = opened.read.package
  const summary: StudioStoreSummary = useMemo(() => one.summary ?? summaryOf(model as AgentPackage), [one.summary, model])
  const talking = Object.values((model as AgentPackage).agents ?? {}).filter(({ chat }) => chat !== undefined)
  const mayUse = memberAllows(org, 'studio.project.create')
  const onPlace = useCallback((place: Place) => navigateShell(hrefOf(place), { replace: true }), [hrefOf])
  const own = 'entry' in from ? from : null
  const canUse = !own || (own.version.state === 'approved' && !own.entry.withdrawn)
  // Whoever decides wants to know what the others will see that they do not see now. A project that was made from an older one names that one
  const asked = Number(query.get('from'))
  const before = !own ? null : own.version.state !== 'approved' && own.entry.newest ? own.entry.newest.number : Number.isInteger(asked) && asked > 0 && asked < own.version.number ? asked : null
  const decide = own && <Decide client={client} entry={own.entry} version={own.version} onChanged={onChanged} />
  // Nothing waits for anybody: what an Owner or Admin can still do stands below
  const isSettled = own?.version.state === 'approved' && !own.entry.withdrawn && !own.entry.open
  return (
    <div className={STUDIO_PAGE} data-store-look={one.key} data-ready="">
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioStorePath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.store.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-wrap items-start justify-between gap-3 sm:gap-6">
          <div className="flex min-w-0 max-w-4xl flex-1 basis-96 flex-col gap-2">
            <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{written(title)}</h1>
            <p dir="auto" className={`${PAGE_DESCRIPTION} whitespace-pre-line`}>{written(description)}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-secondary">
              {industry && <IndustryMark industry={industry} />}<AreaMark area={area} /><StateMark of={one} />
              {made ?? <span dir="auto" className="wrap-anywhere">{own ? t('studio.store.putInBy', { name: personWords(t, own.version.putInBy), date: formatDateTime(own.version.putInAt), number: formatNumber(own.version.number) }) : t('studio.store.fromNexgile')}</span>}
            </div>
          </div>
          {canUse && mayUse && <UseButton client={client} one={one} summary={summary} />}
        </div>
        {own && <Belongs client={client} what="entry" id={own.entry.id} name={title} unit={own.entry.unit} mayPlace={memberAllows(org, 'studio.store.approve') && mayOnThing(own.entry, 'release')} onPlaced={onChanged} />}
      </header>
      {canUse && !mayUse && <Notice tone="info">{t('studio.store.onlyLook')}</Notice>}
      {children}
      {!isSettled && decide}
      {own?.version.note && <Part name="note" title={t('studio.store.note.new')}><p dir="auto" className="text-label-sm whitespace-pre-line wrap-anywhere">{written(own.version.note)}</p></Part>}
      {own && before !== null && <StoreDifferent client={client} orgId={org.orgId} entryId={own.entry.id} from={before} to={own.version.number} model={model} hrefOf={hrefOf} />}
      <NeedsAndHolds summary={summary} />
      {change && <Change change={change} model={model} hrefOf={hrefOf} />}
      {talking.length > 0 && <Talk agents={talking} />}
      {/* Nobody misses a flow in a project that people talk with */}
      {(talking.length === 0 || workflowsOf(opened.files).length > 0) && <Part name="flow" title={t('studio.store.part.flow')}><Flow opened={opened} query={query} onPlace={onPlace} /></Part>}
      <Inside opened={opened} wantedFile={query.get('file')} />
      {isSettled && own.version === own.entry.newest && !org.personal && memberAllows(org, 'studio.store.approve') && <ToOthers entryId={own.entry.id} />}
      {isSettled && decide}
    </div>
  )
}

/** Where projects may go to other organisations (LIB-4), the way there. */
function ToOthers({ entryId }: { entryId: string }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const [hasLibrary, goesToOthers] = [useGap('lib', orgId), useSetFlag('studio.given_projects', orgId)]
  if (!hasLibrary || !goesToOthers) return null
  return (
    <Part name="to-others" title={t('studio.gift.card.title')}>
      <p className="text-label-sm">{t('studio.gift.fromEntry')}</p>
      <ShellLink href={studioGivingPath(slug, { send: entryId })} className={`self-start ${LINK}`} data-give-entry="">{t('studio.gift.send.button')}</ShellLink>
    </Part>
  )
}

export const LOADING = 'p-4 sm:p-8'

/** One that comes with Nexgile: nothing is asked of the service. */
export function ReadyPage({ readyId, client = platform }: { readyId: string; client?: StudioClient }) {
  return isReadyId(readyId) ? <Ready key={readyId} id={readyId} client={client} /> : <NotFoundPage />
}
function Ready({ id, client }: { id: ReadyId; client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const more = useFlagOffByDefault('studio.gaps.lib', org.orgId)
  const read = useCallback(async () => ({ opened: await openFiles(await filesOfReady(id)), change: await whatToChange(id) }), [id])
  const { value, error, again } = useRead(read)
  const one = useMemo(() => readyOnShelf(null, 'all').find(({ key }) => key === id)!, [id])
  const hrefOf = useCallback((place: Place) => studioReadyPath(org.slug, id, place), [org.slug, id])
  // Those for one industry stand behind the switch (LIB-4)
  if (one.industry && more === 'off') return <NotFoundPage />
  if (error !== null) return <div className={LOADING}><Problem error={error} onRetry={again} /></div>
  // what there is to change stands above the flow, and nobody knows yet whether it is shown
  if (!value || (more === 'wait' && (one.industry || value.change !== null))) return <LoadingRows className={LOADING} label={t('studio.store.loadingOne')} />
  return <Look client={client} one={one} opened={value.opened} hrefOf={hrefOf} onChanged={again} change={more === 'on' ? value.change : null} />
}

/** One of the organisation. The number of the version that is shown, or null for the newest one that the person may see. */
export function EntryPage({ entryId, client = platform }: { entryId: string; client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const [asked, from] = [query.get('version'), query.get('from')]
  const read = useCallback(async (signal: AbortSignal): Promise<{ entry: StudioStoreEntry; version: StudioStoreVersion; opened: Opened } | null> => {
    const { entries } = await client.call('studio.store.list', { params: { orgId } }, { signal })
    const entry = entries.find(({ id }) => id === entryId)
    const version = entry && (asked === null ? entry.newest ?? entry.open : [entry.newest, entry.open].find((one) => String(one?.number) === asked))
    if (!entry || !version) return null
    const { files } = await client.call('studio.store.package', { params: { orgId, entryId, number: version.number } }, { signal })
    return { entry, version, opened: await openFiles(new Map(files.map(({ path, content }) => [path, bytesOfWords(content)]))) }
  }, [client, orgId, entryId, asked])
  const { value, error, reading, again } = useReadBack(read)
  const one = useMemo(() => value && versionOnShelf(value.entry, value.version), [value])
  const hrefOf = useCallback((place: Place) => studioStoreEntryPath(slug, entryId, { version: asked, from, ...place }), [slug, entryId, asked, from])
  const off = useWhileOn(error, orgId)
  if (off) return off
  if (error !== null) return <div className={LOADING}><Problem error={error} onRetry={again} /></div>
  if (reading) return <LoadingRows className={LOADING} label={t('studio.store.loadingOne')} />
  // Not there, or not theirs to know: the page says the same for both
  if (!value || !one) return <NotFoundPage />
  return <Look client={client} one={one} opened={value.opened} hrefOf={hrefOf} onChanged={again} />
}
