/**
 * RPO-12, **Code owners** on the Repositories tab of a project's settings: which CODEOWNERS file each repository has, and
 * who the names in it are in this project. The files are read by themselves with the repositories; **Read again** does it now.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeOwnerRepository, SpecProjectRepository } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { hostNameKey } from '../../shell/git-host-name'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { canBeRead, fileText, ownersProblem, UNREAD_KEYS } from './model'
import { OwnerList } from './OwnerList'
import { useCodeOwners, type CodeOwnersState } from './useCodeOwners'

function FileRow({ repository, mayRead, onRead }: { repository: CodeOwnerRepository; mayRead: boolean; onRead: CodeOwnersState['readFile'] }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSendOf(ownersProblem, () => undefined)
  const [said, setSaid] = useState<string | null>(null)
  const { key, values } = fileText(repository, mayRead)
  const read = () =>
    void send(async () => {
      setSaid(null)
      const { error } = await onRead(repository.id)
      setSaid(error ? t(UNREAD_KEYS[error], { host: t(hostNameKey(repository.provider)) }) : t('specs.codeOwners.file.readNow'))
    })
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-2 px-4 py-3 text-label-sm" data-code-owners-file={repository.state}>
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        <p className="break-all font-mono font-medium">{repository.fullName}</p>
        <p className="wrap-anywhere">
          {t(key, { ...values, ...(typeof values.count === 'number' ? { rules: formatNumber(values.count) } : {}) })}
          {repository.notRead > 0 && ` ${t('specs.codeOwners.file.lost', { count: repository.notRead, lines: formatNumber(repository.notRead) })}`}
        </p>
        {repository.readAt && <p className="text-foreground/70">{t('specs.codeOwners.file.at', { time: formatDateTime(repository.readAt), sha: (repository.commitSha ?? '').slice(0, 7) })}</p>}
        <SpecsProblemNotice problem={problem} />
        <p role="status" data-press-result="" className="empty:hidden" data-code-owners-said="">{said}</p>
      </div>
      {mayRead && canBeRead(repository) && <SecondaryButton onClick={read} disabled={busy} aria-label={t('specs.codeOwners.file.againOf', { name: repository.fullName })} data-code-owners-read="">{t(busy ? 'specs.codeOwners.file.reading' : 'specs.codeOwners.file.again')}</SecondaryButton>}
    </li>
  )
}

export function CodeOwnersSetting({ orgId, projectId, repositories, client }: { orgId: string; projectId: string; repositories: readonly SpecProjectRepository[]; client: SpecsClient }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  // a repository that was connected or taken off on this page comes and goes here too
  const state = useCodeOwners(client, orgId, projectId, true, repositories.map((r) => r.id).join())
  const { view, problem, read } = state
  // switched off, or an older service: nothing to choose
  if (view && !view.enabled) return null
  const files = (view?.repositories ?? []).filter((r) => repositories.some((c) => c.id === r.id))
  return (
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-code-owners-setting="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-medium">{t('specs.codeOwners.title')}</h3>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.codeOwners.description')}</p>
      </div>
      {!view && !problem && <SkeletonRows rows={2} label={t('specs.codeOwners.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={read} />}
      {files.length > 0 && <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">{files.map((r) => <FileRow key={r.id} repository={r} mayRead={view!.mayChoose} onRead={state.readFile} />)}</ul>}
      {view && view.owners.length > 0 && (
        <div className="min-w-0 rounded-md border border-border bg-background">
          <OwnerList state={state} />
        </div>
      )}
      {view && view.total > view.owners.length && <p className="text-label-sm text-foreground/70">{t('specs.codeOwners.cut', { shown: formatNumber(view.owners.length), total: formatNumber(view.total) })}</p>}
      {view && !view.mayChoose && view.owners.length > 0 && <p className="text-label-sm text-foreground/70">{who('specs.codeOwners.whoCan')}</p>}
    </section>
  )
}
