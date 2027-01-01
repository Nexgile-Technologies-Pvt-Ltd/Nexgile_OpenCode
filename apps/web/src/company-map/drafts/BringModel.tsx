/**
 * "Bring in a model that you have" (DRF-4, docs/cloud/company-map-models.md): what a company defined in dbt, Power BI, Snowflake or Databricks becomes drafts of its map, in three steps: the files,
 * what comes in, and each number tried in its source. The files are read on this page and never leave it.
 */
import { ArrowLeft } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { COMPANY_MODEL_CHOICES, memberAllows } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { FilesWorker, type WorkerLike } from '../../studio/code/files-worker'
import { CARD } from '../../studio/layout'
import { focusLater, usePress, type TakeFocus } from '../../studio/meanwhile'
import { useStanding } from '../../studio/ontology/DraftsStanding'
import { MapWords, useMapText } from '../../studio/ontology/map-text'
import { LINK, Problem } from '../../studio/ontology/parts'
import { keyText } from '../../studio/ontology/place'
import { useNameInTitle } from '../../studio/project/title'
import { isGroup, keepUnsent, unsentOf } from '../../studio/unsent'
import { CHIP } from '../Chips'
import { mapPath } from '../paths'
import { COMPANY_WORDS } from '../words'
import { beginNew, startOf } from '../write/new'
import type { LeftOut, ModelAnswer, ModelQuestion } from './answers'
import { CompareStep } from './CompareStep'
import { FilesStep } from './FilesStep'
import { ModelStore, type KeptChoices } from './model-store'
import { FORMATS, formatWord, modelProblem } from './model-words'
import { useSayCounts } from './say-counts'
import { TriedStep } from './TriedStep'

/** A model with 2,000 numbers takes some seconds on a slow computer. */
const WORKER_LIMIT_MS = 90_000
// Vite finds the program of a worker by this very form
const startWorker = () => new FilesWorker<ModelQuestion, ModelAnswer>(() => new Worker(new URL('./model-worker.ts', import.meta.url), { type: 'module', name: 'company-map-model' }) as unknown as WorkerLike<ModelQuestion, ModelAnswer>, WORKER_LIMIT_MS)

const isKept = (kept: unknown): kept is KeptChoices => isGroup(kept) && typeof kept.name === 'string' && Array.isArray(kept.choices)
  && kept.choices.every((one) => Array.isArray(one) && one.length === 3 && one.every((part) => typeof part === 'string') && (COMPANY_MODEL_CHOICES as readonly string[]).includes(one[1] as string))

/** What somebody began stays while they write a number by hand or look at an entry, and until they close the tab. Nobody else who signs in here sees it. */
let begun: { of: string; store: ModelStore; holder: { worker: ReturnType<typeof startWorker> | null } } | null = null
function begunBy(orgId: string): NonNullable<typeof begun> {
  const of = `${sessionStore.snapshot().session?.user.id ?? ''} ${orgId}`
  if (begun?.of !== of) {
    const holder: NonNullable<typeof begun>['holder'] = { worker: null }
    begun = { of, holder, store: new ModelStore({
      client: platform, orgId, ask: (files, question) => (holder.worker ??= startWorker()).run(files, question),
      kept: { read: () => unsentOf(`map.company.${orgId}.model`, isKept), write: (kept) => keepUnsent(`map.company.${orgId}.model`, kept) },
    }) }
  }
  return begun!
}
/** Whoever is done with one begins with the next one. What is not done yet stays. */
export function beginAnother(orgId: string): void {
  const { store } = begunBy(orgId)
  if (store.getSnapshot().step === 3) store.startAgain()
}

export interface BringModelProps {
  /** The name of a model that came in before, for a newer file of it. */
  again: string | null
  backHref: string
}

export function BringModel(props: BringModelProps) {
  const t = useMapText()
  const org = useCurrentOrg()
  useNameInTitle(t('companyMap.model.title'))
  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-3 p-4 text-label sm:p-6" data-bring-model="">
      <p><ShellLink href={props.backHref} className={`${LINK} inline-flex min-h-7 items-center gap-1.5 text-label-sm`}><ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('companyMap.tabs.drafts')}</ShellLink></p>
      {memberAllows(org, 'company_map.write') ? <MapWords.Provider value={COMPANY_WORDS}><Steps {...props} /></MapWords.Provider> : <Notice tone="info">{t('companyMap.model.notAllowed')}</Notice>}
    </div>
  )
}

const today = () => startOf('number').valid as { from: string }

function Steps({ again }: BringModelProps) {
  const t = useMapText()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const { store, holder } = begunBy(orgId)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const { step, taken, models, modelsError, drafts, report } = snapshot
  useSayCounts(report)
  useEffect(() => () => { store.stop(); holder.worker?.close(); holder.worker = null }, [store, holder])
  useEffect(() => void store.readModels(), [store])
  useEffect(() => {
    if (again === null || store.getSnapshot().name === again) return
    store.startAgain()
    store.setName(again)
  }, [store, again])
  const roles = useRoles(orgId)
  const me = sessionStore.snapshot().session?.user
  const standing = useStanding(() => {}, { to: { to: 'person', role: '', person: me?.id ?? '' }, days: { from: today().from, until: '' } })

  // --- The focus goes where the person goes on ----------------------------------------------------------------------------------------------
  const heading = useRef<HTMLHeadingElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  useEffect(() => {
    moving.current?.(heading.current)
    moving.current = null
  }, [step])
  const press = usePress(modelProblem)
  const next = () => { moving.current = focusLater(); void store.look() }
  const back = () => { moving.current = focusLater(); store.back() }
  const another = () => { moving.current = focusLater(); store.startAgain() }
  const take = async () => {
    const said = standing.read()
    if (said === null) return
    const now = press()
    moving.current = focusLater()
    try {
      await store.take(said as Parameters<ModelStore['take']>[0])
    } catch (caught) {
      moving.current = null
      now.failed(caught)
    }
  }

  const hrefOf = useCallback((key: { kind: string; id: string }) => entriesPath(slug, { entry: keyText(key as Parameters<typeof keyText>[0]) }), [slug])
  const write = ({ name }: LeftOut) => beginNew(`company.${orgId}`, 'number', { title: name }, me)
  const before = again === null ? null : models?.find((model) => model.name === again)
  const place = before?.from.kind === 'repository' && before.from.repository ? { repository: before.from.repository.id, branch: before.from.repository.branch, path: before.from.repository.path } : null
  return (
    <div className={`${CARD} gap-4!`} data-model-page={step}>
      <header className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-title font-semibold">{t('companyMap.model.title')}</h2>
          <p className="text-label-sm text-secondary" data-model-steps="">{t('companyMap.model.step', { step: formatNumber(step), all: formatNumber(3) })}</p>
        </div>
        <ul role="list" aria-label={t('companyMap.model.formats')} className="flex min-w-0 flex-wrap gap-2">
          {FORMATS.map((format) => <li key={format} className={`${CHIP} ${taken?.read.format === format ? 'bg-accent-tint text-accent' : 'bg-sunken text-secondary'}`} aria-current={taken?.read.format === format || undefined}>{formatWord(t, format)}</li>)}
        </ul>
        {step === 1 && <p className="max-w-3xl text-secondary">{t('companyMap.model.about')}</p>}
        {modelsError !== null && <Problem error={modelsError} onRetry={() => void store.readModels()} />}
      </header>
      {step === 1 && (again === null || models !== null || modelsError !== null) && <FilesStep key={again ?? ''} store={store} snapshot={snapshot} client={platform} org={{ orgId, slug }} heading={heading} first={place} onNext={next} />}
      {step === 2 && drafts && (
        <CompareStep
          store={store} snapshot={snapshot} client={platform} orgId={orgId} roles={roles} standing={standing} heading={heading} hrefOf={hrefOf} onWrite={write} writeHref={entriesPath(slug, { page: 'new', make: 'number' })}
          connectHref={memberAllows(org, 'data.manage') ? settingsPath(slug, 'databases') : null} onTake={() => void take()} onBack={back}
        />
      )}
      {step === 3 && report && <TriedStep store={store} snapshot={snapshot} heading={heading} hrefOf={hrefOf} lookHref={entriesPath(slug, { state: 'open', source: `code ${snapshot.name.trim()}` })} onAnother={another} />}
    </div>
  )
}

/** The address of the list of entries. */
function entriesPath(slug: string, query: Record<string, string>): string {
  return mapPath(slug, 'entries', new URLSearchParams(query).toString())
}

/** Roles that other entries belong to. Without an answer the name of a role is typed. */
function useRoles(orgId: string): readonly string[] {
  const [read, setRead] = useState<{ of: string; roles: string[] } | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    platform.call('companyMap.list', { params: { orgId }, query: { limit: 1 } }, { signal: stop.signal })
      .then(({ facets }) => { if (!stop.signal.aborted) setRead({ of: orgId, roles: facets.owners.flatMap(({ value }) => (value?.startsWith('role:') ? [value] : [])) }) }, () => {})
    return () => stop.abort()
  }, [orgId])
  return read?.of === orgId ? read.roles : []
}
