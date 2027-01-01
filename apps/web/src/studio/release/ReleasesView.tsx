/**
 * The releases of a project (STU-8, docs/agents/studio-releases.md): what the next one needs, one release with its review and its signature,
 * and the key that signs. The address names which of them is open.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '../../shell/LoadingState'
import { PAGE_STACK } from '../layout'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { StudioReleaseState } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SCROLLS } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { focusLater, useStillAt, type TakeFocus } from '../meanwhile'
import { studioProjectPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { useKept } from '../tests/use-kept'
import { KeyPage } from './KeyPage'
import { Overview, type ReleasesProps } from './Overview'
import { placeOf, queryOf, type ReleasesPlace } from './place'
import { ReleasePage } from './ReleasePage'
import { isRunning } from './TestRuns'
import { isOver, type Said } from './words'

/** Another person approves, a Runtime comes back; and while tests run, somebody waits for them. */
const LOOK_AGAIN_MS = 15_000
const TESTS_AGAIN_MS = 3_000

function All({ version, model, onOpen, ...shared }: ReleasesProps & { version: number; model: PackageModel; onOpen(id: string, words: string, holds: StudioReleaseState, focus: TakeFocus): void }) {
  const { t } = useTranslation()
  const { client, params, onSay } = shared
  const read = useCallback(async (signal: AbortSignal) => {
    const [page, list] = await Promise.all([client.call('studio.releases.page', { params }, { signal }), client.call('studio.releases.list', { params, query: {} }, { signal })])
    return { page, list }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project needs its own check, tests and approval
  }, [client, params, version])
  const { value, error, reading, again } = useKept(read)
  const tests = value?.page.tests.last ?? null
  usePeriodicRefresh(() => {
    if (!reading) again()
  }, isRunning(tests) ? TESTS_AGAIN_MS : LOOK_AGAIN_MS)
  const running = useRef<string | null>(null)
  useEffect(() => {
    if (isRunning(tests)) running.current = tests.id
    else if (tests !== null && running.current === tests.id) {
      running.current = null
      if (tests.state === 'done') onSay(t('studio.releases.run.done.came'))
    }
  }, [tests, onSay, t])
  return (
    <>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.releases.reading')} />}
      {value && <Overview {...shared} {...value} model={model} onChanged={again} onAsked={({ id, forTests }, focus) => (forTests ? onOpen(id, t('studio.releases.done.askedForTests'), 'approved', focus) : onOpen(id, t('studio.releases.done.asked'), 'asked', focus))} />}
    </>
  )
}

export default function ReleasesView({ project, version, read, onStep, client = platform }: ProjectViewProps & { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const search = useShellSearch()
  const place = useMemo(() => placeOf(search), [search])
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const hrefOf = useCallback((to: Partial<ReleasesPlace>, branch = project.id) => studioProjectPath(org.slug, branch, 'releases', queryOf(to)), [org.slug, project.id])
  /** What the person just did, for them to read and for a screen reader to say. */
  const [done, setDone] = useState<Said | null>(null)
  const where = place.release ?? place.page ?? 'all'
  const isStillThere = useStillAt(where)
  // Words that come after the person opened another release are not about that one
  const onSay = useCallback((words: string, holds?: StudioReleaseState) => { if (isStillThere()) setDone({ words, holds }) }, [isStillThere])
  useEffect(() => { if (done) onStep?.() }, [done, onStep])
  const onState = useCallback((state: StudioReleaseState) => {
    setDone((said) => (said && isOver(said, state) ? null : said))
    // somebody else has asked for it or approved it meanwhile, and the steps above have not heard of it
    onStep?.()
  }, [onStep])

  // The focus follows what the person does, and stays where it is when a page opens by its address
  const heading = useRef<HTMLHeadingElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  const onMove = useCallback(() => {
    moving.current = focusLater()
    setDone(null)
  }, [])
  const onArrived = useCallback(() => {
    moving.current?.(heading.current)
    moving.current = null
  }, [])
  const newest = useMemo(() => ({ version, model: read.package.model }), [version, read])
  const shared = { client, params, orgSlug: org.slug, isPersonal: org.personal, isOfSome: project.access === 'people', heading, hrefOf, onMove, onArrived, onSay }
  /** The page of a request that the person just made, unless they went elsewhere meanwhile. */
  const open = (id: string, words: string, holds: StudioReleaseState, focus: TakeFocus) => {
    if (!isStillThere()) return
    moving.current = focus
    onSay(words, holds)
    navigateShell(hrefOf({ release: id }))
  }
  return (
    <div className={SCROLLS} data-keeps-place="page" data-releases-view={place.release ? 'release' : where}>
      <div className={PAGE_STACK}>
        {where !== 'all' && <p><ShellLink href={hrefOf({})} onClick={onMove} className={LINK} data-releases-back="">{t('studio.releases.back')}</ShellLink></p>}
        <p role="status" data-press-result="" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm empty:sr-only" data-release-done="">{done?.words}</p>
        {place.release !== null ? (
          <ReleasePage
            key={place.release} {...shared} id={place.release} newest={newest} onState={onState}
            onAsked={({ id }, focus) => open(id, t('studio.releases.done.asked'), 'asked', focus)}
          />
        )
        : place.page === 'key' ? <KeyPage {...shared} />
        : <All {...shared} version={version} model={read.package.model} onOpen={open} />}
      </div>
    </div>
  )
}
