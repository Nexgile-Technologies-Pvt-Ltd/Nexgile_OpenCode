import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { RPC_CHANNELS, TRUST_REFUSED_NO_REPOSITORY } from '@nexgile/shared/protocol'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { useFolderTrustWay, type FolderTrustWay } from '@/hooks/useFolderTrustWay'
import { ComposerNotice } from './ComposerNotice'
import { RepositoryTrustCard } from './RepositoryTrustCard'

export interface FolderTrustBannerProps {
  /** The working folder, which is not trusted. */
  folder: string
  /** Trust the folder it is given (adds it to Settings → Permissions → Trusted folders): this one, or the repository around it. */
  onTrust: (folder: string) => void
  /** What the banner says; the chat's words (what is off until trusted) when not given */
  message?: string
  /** What it says of a folder nobody can trust, when `message` speaks of trusting it; the reason follows */
  neverTrustedMessage?: string
  /** Trusting is under way */
  busy?: boolean
  /** Spacing from where it is placed (it sits just above the message box) */
  className?: string
  'data-testid'?: string
}

/**
 * Shown just above the message box while the folder is not trusted (issue #15, KR-130): project
 * skills, context files, agents, steering and hooks from it are off, and shell commands ask
 * first, also in Guarded and Execute mode. The project chat shows it too, with its own words
 * (threads run only in a trusted folder). In a cloud workspace only its owner may trust a
 * folder: the others read who can instead of getting an action that is refused. There a folder in
 * a connected repository is trusted with that repository, which the notice names and its button
 * trusts; one that nobody can trust says so, to everyone, without a button. A chat in a workspace
 * without a repository, where a first chat starts, has nothing to trust and shows no notice.
 */
export function FolderTrustBanner({ chatId, workspaceId, onTrusted, onAnswered, ...props }: FolderTrustBannerProps & {
  /** The chat it stands in: in a cloud workspace it asks about the repository there, and says what that would run. */
  chatId?: string
  workspaceId?: string
  onTrusted?: () => void
  onAnswered?: () => void
}) {
  const way = useFolderTrustWay(props.folder)
  const inCloud = useHostCapabilities().kind === 'web'
  const notice = <FolderTrustNotice {...props} {...way} />
  if (!inCloud || !chatId || !workspaceId || !onTrusted) return notice
  // Not known yet, or a workspace without a repository: there is nothing to trust, and nobody who could
  if (!way.known || way.refusal === TRUST_REFUSED_NO_REPOSITORY) return null
  if (way.refusal) return notice
  return <RepositoryTrustCard key={`${chatId}/${props.folder}`} path={way.repository?.path ?? props.folder} workspaceId={workspaceId} chatId={chatId} onTrusted={onTrusted} onAnswered={onAnswered} fallback={notice} className={props.className} />
}

/** The notice, once it is known how the folder can be trusted, if at all. */
export function FolderTrustNotice({ folder, onTrust, message, neverTrustedMessage, busy, className, refusal, repository, ...rest }: FolderTrustBannerProps & FolderTrustWay) {
  const { t } = useTranslation()
  const name = folderName(folder)
  const mayTrust = useRoleAllows(RPC_CHANNELS.trust.ADD)
  return (
    <ComposerNotice
      icon={<ShieldAlert />}
      actionLabel={t(repository ? 'chat.folderTrust.repositoryAction' : 'chat.folderTrust.action')}
      onAction={mayTrust && !refusal ? () => onTrust(repository?.path ?? folder) : undefined}
      actionDisabled={busy}
      title={folder}
      className={className}
      data-testid={rest['data-testid'] ?? 'folder-trust-banner'}
    >
      {(refusal && neverTrustedMessage) || (message ?? t('chat.folderTrust.title', { folder: name }))}
      {repository && ` ${t('chat.folderTrust.inRepository', { repository: repository.nameWithOwner })}`}
      {refusal ? ` ${refusal}` : !mayTrust && ` ${t('chat.folderTrust.ownerOnly')}`}
    </ComposerNotice>
  )
}

/** The folder's own name, as the banner names it (the full path is its tooltip). */
export function folderName(folder: string): string {
  return folder.split(/[\\/]/).filter(Boolean).pop() ?? folder
}
