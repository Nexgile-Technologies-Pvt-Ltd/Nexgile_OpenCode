/**
 * What a project says about the planned releases of a programme it is in (SGN-4.2), in its settings: which of its own
 * releases belongs to each, and whether that one is ready. Ready means that the programme's people may freeze it, with
 * the releases of the other projects, as it is then; a change of the release takes the word back.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NameProjectReleaseBody, ProjectProgrammeRelease, Release } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { releasesPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { useVersionTimes } from '../versions/parts'
import { programmeProblem } from './model'

/** A project's own release, as the choice names it. */
export type OwnRelease = Pick<Release, 'id' | 'name' | 'state' | 'version'>

/** What the project's release is for the programme's once `body` is said. */
export function readinessOf(own: readonly OwnRelease[], body: NameProjectReleaseBody): 'none' | 'named' | 'ready' | 'frozen' {
  if (body.projectReleaseId === null) return 'none'
  if (own.find(o => o.id === body.projectReleaseId)?.state === 'frozen') return 'frozen'
  return body.readyVersion === null ? 'named' : 'ready'
}

const SAID = {
  none: 'specs.programmes.choice.saidNone',
  named: 'specs.programmes.choice.saidNamed',
  ready: 'specs.programmes.choice.saidReady',
  frozen: 'specs.programmes.choice.saidFrozen',
} as const

/** What the page says once it was saved. */
export const saidKey = (own: readonly OwnRelease[], body: NameProjectReleaseBody) => SAID[readinessOf(own, body)]

/** Every release of the project, page by page. */
async function ownReleases(client: SpecsClient, orgId: string, projectId: string): Promise<OwnRelease[]> {
  const all: OwnRelease[] = []
  let cursor: string | null = null
  do {
    const page: { items: OwnRelease[]; nextCursor: string | null } = await client.call('specs.releases.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    all.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return all
}

export interface ReleaseChoiceData {
  planned: ProjectProgrammeRelease[]
  own: OwnRelease[]
}

/** The planned releases of the project's programmes, with its own releases when there is something to choose for. */
export function useReleaseChoices(client: SpecsClient, orgId: string, projectId: string) {
  const read = useCallback(async (): Promise<ReleaseChoiceData> => {
    const { items } = await client.call('specs.programmeReleases.ofProject', { params: { orgId, projectId } })
    return { planned: items, own: items.length > 0 ? await ownReleases(client, orgId, projectId) : [] }
  }, [client, orgId, projectId])
  return useQuietRead<ReleaseChoiceData>(read, orgId, projectId)
}

interface ChoiceProps {
  release: ProjectProgrammeRelease
  own: readonly OwnRelease[]
  busy: boolean
  problem: SpecsProblem | null
  onSay(body: NameProjectReleaseBody): void
}

export function ReleaseChoice({ release: r, own, busy, problem, onSay }: ChoiceProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const id = useId()
  const chosen = r.projectRelease
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3" data-programme-choice={r.id} data-programme-choice-state={r.readiness}>
      <div role="group" aria-label={r.name} className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <label htmlFor={id} className="text-label-sm font-medium wrap-anywhere">{r.date ? t('specs.programmes.choice.labelDay', { name: r.name, date: day(r.date) }) : t('specs.programmes.choice.label', { name: r.name })}</label>
          <select
            id={id}
            value={chosen?.id ?? ''}
            aria-disabled={busy || undefined}
            // another release has not been called ready yet
            onChange={event => onSay({ projectReleaseId: event.target.value || null, readyVersion: null })}
            className="h-9 w-full max-w-md rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-programme-choice-release=""
          >
            <option value="">{t('specs.programmes.choice.none')}</option>
            {own.map(o => <option key={o.id} value={o.id}>{o.state === 'frozen' ? t('specs.programmes.choice.frozen', { name: o.name }) : o.name}</option>)}
            {chosen && !own.some(o => o.id === chosen.id) && <option value={chosen.id}>{chosen.name}</option>}
          </select>
        </div>
        {chosen && r.readiness !== 'frozen' && (
          <label className="flex min-h-9 items-center gap-2 text-label-sm font-medium">
            <input
              type="checkbox"
              className="size-4 shrink-0"
              checked={r.readiness === 'ready'}
              aria-disabled={busy || undefined}
              aria-describedby={`${id}-hint`}
              onChange={event => onSay({ projectReleaseId: chosen.id, readyVersion: event.target.checked ? chosen.version : null })}
              data-programme-choice-ready=""
            />
            {t('specs.programmes.choice.ready')}
          </label>
        )}
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">
        {t(r.leftOut ? 'specs.programmes.choice.leftOut' : r.readiness === 'frozen' ? 'specs.programmes.choice.frozenHint' : chosen ? 'specs.programmes.choice.readyHint' : 'specs.programmes.choice.noneHint')}
      </p>
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

/** The planned releases of one programme. */
export function ReleaseChoices({ programmeId, org, projectId, projectKey, client, choices, onNotAllowed }: { programmeId: string; org: CurrentOrg; projectId: string; projectKey: string; client: SpecsClient; choices: ReturnType<typeof useReleaseChoices>; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const { state, reload } = choices
  /** What was asked for and is on its way: it shows at once, and goes back when it is refused. */
  const [busy, setBusy] = useState<{ id: string; body: NameProjectReleaseBody } | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: SpecsProblem } | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)
  if (state.status === 'loading') return <div data-answer-waits="" />
  if (state.status === 'error') return <SpecsProblemNotice problem={programmeProblem(state.error)} onRetry={() => void reload(false)} />
  const planned = state.value.planned.filter(r => r.programmeId === programmeId)
  if (planned.length === 0) return null
  const { own } = state.value

  async function say(r: ProjectProgrammeRelease, body: NameProjectReleaseBody) {
    if (running.current) return
    running.current = true
    setBusy({ id: r.id, body })
    setProblem(null)
    setSaid('')
    try {
      await client.call('specs.programmeReleases.name', { params: { orgId: org.orgId, projectId, releaseId: r.id }, body })
      await reload(true)
      setSaid(t(saidKey(own, body), { name: r.name }))
    } catch (error) {
      const found = programmeProblem(error)
      if (found.notAllowed) onNotAllowed()
      // the release was frozen, deleted or changed meanwhile
      else await reload(true)
      setProblem({ id: r.id, problem: found })
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const shown = (r: ProjectProgrammeRelease): ProjectProgrammeRelease => {
    if (busy?.id !== r.id) return r
    const release = own.find(o => o.id === busy.body.projectReleaseId)
    return { ...r, readiness: release ? readinessOf(own, busy.body) : 'none', projectRelease: release ? { id: release.id, name: release.name, version: release.version } : null }
  }
  return (
    <div className="flex min-w-0 flex-col gap-2" data-programme-choices={planned.length}>
      <h4 className="text-label-sm font-semibold">{t('specs.programmes.choice.title')}</h4>
      {own.length === 0 && (
        <p className="text-label-sm text-foreground/70">
          {t('specs.programmes.choice.noReleases')} <ShellLink href={releasesPath(org.slug, projectKey)} className="underline underline-offset-2">{t('specs.programmes.choice.plan')}</ShellLink>
        </p>
      )}
      <ul className="flex min-w-0 flex-col gap-2">
        {planned.map(r => <ReleaseChoice key={r.id} release={shown(r)} own={own} busy={busy !== null} problem={problem?.id === r.id ? problem.problem : null} onSay={body => void say(r, body)} />)}
      </ul>
      <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-programme-choice-said="">{said}</p>
    </div>
  )
}
