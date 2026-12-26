/** A connected project (STU-11): where its files stand in Git, how far the two are, and which commit has which version. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, GitPullRequest, LoaderCircle, Pause } from 'lucide-react'
import { STUDIO_GIT_LIMITS, type StudioGitCommit, type StudioGitConnection } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { SecondaryButton } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK } from '../changes/parts'
import { usePress } from '../meanwhile'
import { studioProblem } from '../studio-errors'

const OUT = { target: '_blank', rel: 'noreferrer' } as const
const ICONS = { working: LoaderCircle, in_step: CircleCheck, waiting: GitPullRequest, stopped: Pause } as const

function State({ connection: { state, version, request } }: { connection: StudioGitConnection }) {
  const { t } = useTranslation()
  const Icon = ICONS[state]
  return (
    <p role="status" className="flex min-w-0 items-start gap-2 text-label font-medium" data-git-state={state} data-git-version={version ?? ''}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${state === 'working' ? 'motion-safe:animate-spin' : state === 'in_step' ? 'text-success' : ''}`} />
      <span className="min-w-0 wrap-anywhere">
        {state === 'working' && t('studio.git.state.working')}
        {state === 'in_step' && (version === null ? t('studio.git.state.nothingYet') : t('studio.git.state.inStep', { version }))}
        {state === 'waiting' && request && t('studio.git.state.waiting', { version: request.version, number: request.number })}
        {state === 'stopped' && (version === null ? t('studio.git.state.stopped') : t('studio.git.state.stoppedAfter', { version }))}
        {request?.open && request.url && <> <a href={request.url} {...OUT} className={LINK} data-git-request={request.number}>{t('studio.git.state.openRequest', { number: request.number })}</a></>}
      </span>
    </p>
  )
}

function Commit({ commit, url }: { commit: string; url: string | null }) {
  const { t } = useTranslation()
  const short = commit.slice(0, 8)
  return url ? <a href={url} {...OUT} className={`${LINK} font-mono`} aria-label={t('studio.git.commits.open', { commit: short })} data-commit={commit}>{short}</a> : <span className="font-mono" data-commit={commit}>{short}</span>
}

function CommitRows({ commits }: { commits: readonly StudioGitCommit[] }) {
  const { t } = useTranslation()
  return (
    <ol role="list" className="flex min-w-0 flex-col rounded-lg border border-border bg-raised" data-commits={commits.length}>
      {commits.map(({ version, read, written, within }) => (
        <li key={version} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-border px-3 py-2 text-label-sm first:border-t-0" data-commit-of={version}>
          <span className="font-semibold">{t('studio.changes.version', { version })}</span>
          {read && <span className="min-w-0 wrap-anywhere" data-read="">{read.author ? t('studio.git.commits.readBy', { name: read.author }) : t('studio.git.commits.read')} <Commit {...read} /></span>}
          {written && <span className="min-w-0" data-written="">{t('studio.git.commits.written')} <Commit {...written} /></span>}
          {within !== null && <span className="min-w-0 text-secondary" data-within={within}>{t('studio.git.commits.within', { version: within })}</span>}
        </li>
      ))}
    </ol>
  )
}

export interface ConnectedProps {
  connection: StudioGitConnection
  orgSlug: string
  /** May ask for a look: `studio.package.edit`. */
  mayEdit: boolean
  /** May connect another place or none: `studio.git.manage`. */
  mayManage: boolean
  onLook(): Promise<void>
  onChange(): void
  onDisconnect(): void
}

export function Connected({ connection, orgSlug, mayEdit, mayManage, onLook, onChange, onDisconnect }: ConnectedProps) {
  const { t } = useTranslation()
  const { repository, folder, branch, mode, connectedAt, connectedBy, lookedAt, toldOfPushes, others, commits, state } = connection
  const [refused, setRefused] = useState<unknown>(null)
  const [asking, setAsking] = useState(false)
  const problem = refused === null ? null : studioProblem(refused)
  const press = usePress()
  const look = async () => {
    const now = press()
    setAsking(true)
    setRefused(null)
    await now.watch(onLook()).catch(setRefused)
    setAsking(false)
  }
  const facts = [
    ['repository', 'studio.git.form.repository', repository.url && !repository.removed ? <a href={repository.url} {...OUT} className={LINK}>{repository.fullName}</a> : repository.fullName],
    ['folder', 'studio.git.form.folder', folder === '' ? t('studio.git.where.whole') : <span dir="ltr" className="font-mono">{folder}</span>],
    ['branch', 'studio.git.form.branch', <span dir="ltr" className="font-mono">{branch}</span>],
    ['mode', 'studio.git.form.mode', mode === 'branch' ? t('studio.git.form.modeBranch') : t('studio.git.form.modeRequest')],
  ] as const
  return (
    <>
      <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4" aria-label={t('studio.git.where.title')} data-git-connection="">
        <State connection={connection} />
        <dl className="grid min-w-0 gap-x-6 gap-y-2 text-label-sm sm:grid-cols-2">
          {facts.map(([name, label, value]) => <div key={name} className="min-w-0" data-git-fact={name}><dt className="text-secondary">{t(label)}</dt><dd className="min-w-0 wrap-anywhere">{value}</dd></div>)}
        </dl>
        <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
          <p className="wrap-anywhere">{connectedBy?.name ? t('studio.git.where.by', { name: connectedBy.name, time: formatDateTime(connectedAt) }) : t('studio.git.where.at', { time: formatDateTime(connectedAt) })}{lookedAt && ` ${t('studio.git.where.lookedAt', { time: formatDateTime(lookedAt) })}`}</p>
          <p data-told-of-pushes={toldOfPushes}>
            {toldOfPushes ? t('studio.git.where.told') : t('studio.git.where.notTold', { minutes: STUDIO_GIT_LIMITS.lookMinutes })}
            {!toldOfPushes && mayManage && <> <ShellLink href={settingsPath(orgSlug, 'git')} className={LINK}>{t('studio.git.form.settings')}</ShellLink></>}
          </p>
        </div>
        {problem && !problem.silent && <RequestError problem={problem} />}
        {(mayEdit || mayManage) && (
          <div className="flex flex-wrap gap-2">
            {mayEdit && <SecondaryButton onClick={() => void look()} disabled={asking || state === 'working'} data-git-look="">{t('studio.git.where.look')}</SecondaryButton>}
            {mayManage && <SecondaryButton onClick={onChange} data-git-change="">{t('studio.git.where.change')}</SecondaryButton>}
            {mayManage && <SecondaryButton onClick={onDisconnect} data-git-disconnect="">{t('studio.git.where.disconnect')}</SecondaryButton>}
          </div>
        )}
      </section>
      {others.total > 0 && (
        <p tabIndex={0} className={`rounded-sm text-label-sm wrap-anywhere ${FOCUS}`} data-other-files={others.total}>
          {t('studio.git.others.title', { count: others.total, names: formatList(others.total > others.names.length ? [...others.names, t('studio.git.others.more', { count: others.total - others.names.length, number: formatNumber(others.total - others.names.length) })] : others.names) })}
        </p>
      )}
      {commits.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="studio-git-commits">
          <h3 id="studio-git-commits" className="text-label font-semibold">{t('studio.git.commits.title')}</h3>
          <CommitRows commits={commits} />
          {commits.length === STUDIO_GIT_LIMITS.commits && <p className="text-label-sm text-secondary">{t('studio.git.commits.newest', { count: commits.length })}</p>}
        </section>
      )}
    </>
  )
}
