/** A sign-in that ran out on the machine of a thread is renewed in the workspace, which alone has what renews it (MCH-2). */
import type { CredentialId } from '@nexgile/shared/credentials'
import { getSourceCredentialManager, loadSource, TokenRefreshManager } from '@nexgile/shared/sources'

const managers = new Map<string, TokenRefreshManager>()

/** Renews the sign-in when that is due. One that cannot be renewed stays as it is, and who uses it is told by its service. */
export async function renewSignIn(workspaceRoot: string, id: CredentialId): Promise<void> {
  if (id.type === 'source_oauth' && id.sourceId) {
    const source = loadSource(workspaceRoot, id.sourceId)
    if (!source) return
    // One for each workspace: a sign-in that failed just now is not tried by every thread
    const manager = managers.get(workspaceRoot) ?? new TokenRefreshManager(getSourceCredentialManager())
    managers.set(workspaceRoot, manager)
    await manager.ensureFreshToken(source)
  } else if ((id.type === 'llm_oauth' && id.connectionSlug) || id.type === 'claude_oauth') {
    const { getValidClaudeOAuthToken } = await import('@nexgile/shared/auth')
    await getValidClaudeOAuthToken(id.connectionSlug ?? 'claude-max').catch(() => undefined)
  }
}
