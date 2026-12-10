/**
 * RUN-20: a Publish to Claude task's key proxy grant in the cloud runner. The Claude CLI it starts gets the proxy's
 * address and a token in `env` in place of the key; the returned function revokes the grant when the publish ends.
 * A connection the proxy cannot stand in for (a Claude sign-in) is refused as unavailable. No change on the desktop.
 */
export async function claudeArtifactKeyGrant(env: Record<string, string>, task: string, connectionSlug: string): Promise<() => void> {
  const { KeyBrokerRefusal, proxyOneOffClaudeEnv } = await import('@nexgile/shared/agent/key-broker')
  try {
    return await proxyOneOffClaudeEnv(env, task, connectionSlug)
  } catch (error) {
    if (!(error instanceof KeyBrokerRefusal)) throw error
    const { ClaudeArtifactError } = await import('@nexgile/shared/pages/claude-artifact')
    throw new ClaudeArtifactError('ARTIFACT_UNAVAILABLE', error.message)
  }
}
