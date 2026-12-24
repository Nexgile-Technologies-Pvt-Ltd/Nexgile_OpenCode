import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import { useTrustRefusal } from '@/hooks/useTrustRefusal'
import { ComposerNotice } from './ComposerNotice'

export interface FolderTrustBannerProps {
  /** The working folder, which is not trusted. */
  folder: string
  /** Trust the folder (adds it to Settings → Permissions → Trusted folders). */
  onTrust: () => void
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
 * folder: the others read who can instead of getting an action that is refused. A folder nobody
 * can trust there (one that is no connected repository) says so, to everyone, without a button.
 */
export function FolderTrustBanner(props: FolderTrustBannerProps) {
  return <FolderTrustNotice {...props} refusal={useTrustRefusal(props.folder)} />
}

/** The notice, once it is known whether the folder can be trusted at all (`refusal`: why not). */
export function FolderTrustNotice({ folder, onTrust, message, neverTrustedMessage, busy, className, refusal, ...rest }: FolderTrustBannerProps & { refusal: string | null }) {
  const { t } = useTranslation()
  const name = folderName(folder)
  const mayTrust = useRoleAllows(RPC_CHANNELS.trust.ADD)
  return (
    <ComposerNotice
      icon={<ShieldAlert />}
      actionLabel={t('chat.folderTrust.action')}
      onAction={mayTrust && !refusal ? onTrust : undefined}
      actionDisabled={busy}
      title={folder}
      className={className}
      data-testid={rest['data-testid'] ?? 'folder-trust-banner'}
    >
      {(refusal && neverTrustedMessage) || (message ?? t('chat.folderTrust.title', { folder: name }))}
      {refusal ? ` ${refusal}` : !mayTrust && ` ${t('chat.folderTrust.ownerOnly')}`}
    </ComposerNotice>
  )
}

/** The folder's own name, as the banner names it (the full path is its tooltip). */
export function folderName(folder: string): string {
  return folder.split(/[\\/]/).filter(Boolean).pop() ?? folder
}
