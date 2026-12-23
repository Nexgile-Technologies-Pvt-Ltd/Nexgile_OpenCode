export const onThisMachine = (url: string) => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)

/**
 * Brings the messages of the fakes' webhooks (Jira, Azure DevOps, Bitbucket) to where they go, on this machine only. What is refused or
 * not there is lost, as with the real ones.
 */
export function deliverHere(messages: ReadonlyArray<{ url: string; headers: Record<string, string>; body: string }>): void {
  for (const message of messages) {
    if (!onThisMachine(message.url)) continue
    void fetch(message.url, { method: 'POST', headers: message.headers, body: message.body, signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
  }
}
