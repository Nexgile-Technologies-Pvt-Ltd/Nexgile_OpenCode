/**
 * The Export menus' Publish (SHW-3), Send a copy… and Publish to Claude entries (ART-41, #274), the same for the
 * viewer, the chat card and the gallery.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactConfig } from '@nexgile/core/types'
import { isClaudeAccountConnection } from '@config/llm-connections'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import { useHostCapabilities, usePublishing, useRoleAllows } from '@/host'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { ARTIFACT_BUNDLE_EXTENSION } from '@nexgile/shared/artifacts/bundle'
import { isExportFormatAllowed } from '@nexgile/shared/artifacts/policy'
import type { ArtifactExportMenuItemsProps } from './ArtifactExportMenu'
import { claudePublishState, publishToClaude, requestSendCopy } from './artifact-share'

export function useArtifactShareMenu(
  workspaceId: string | null | undefined,
  artifact: Pick<ArtifactConfig, 'id' | 'name' | 'type' | 'comments' | 'claudeArtifact'> | null | undefined,
  /** The version the surface shows; the current one when absent. */
  version: number | null | undefined,
): Pick<ArtifactExportMenuItemsProps, 'share' | 'putOnline' | 'publish'> {
  const { t } = useTranslation()
  const policy = useArtifactsPolicy()
  const mayShare = useRoleAllows(RPC_CHANNELS.artifacts.SHARE)
  const mayPublish = useRoleAllows(RPC_CHANNELS.artifacts.PUBLISH_CLAUDE)
  const shell = useOptionalAppShellContext()
  const { providerHost } = useHostCapabilities()
  const publishing = usePublishing()
  const hasClaudeAccount = React.useMemo(() => (shell?.llmConnections ?? []).some(isClaudeAccountConnection), [shell?.llmConnections])
  return React.useMemo(() => {
    if (!workspaceId || !artifact || !version) return {}
    const state = claudePublishState(artifact, policy, hasClaudeAccount, t, providerHost)
    return {
      // A copy leaves the app, as an export does: offered only when that format is allowed
      ...(mayShare && isExportFormatAllowed(policy, ARTIFACT_BUNDLE_EXTENSION) ? { share: () => requestSendCopy({ workspaceId, artifact, version }) } : {}),
      // It leaves the workspace as an export does
      ...(publishing && isExportFormatAllowed(policy, 'html') ? { putOnline: () => publishing.open(artifact.id) } : {}),
      ...(mayPublish && state.offered
        ? { publish: { ...(state.reason ? { reason: state.reason } : {}), published: Boolean(artifact.claudeArtifact), run: () => void publishToClaude(workspaceId, artifact, version) } }
        : {}),
    }
  }, [workspaceId, artifact, version, policy, hasClaudeAccount, providerHost, publishing, mayShare, mayPublish, t])
}
