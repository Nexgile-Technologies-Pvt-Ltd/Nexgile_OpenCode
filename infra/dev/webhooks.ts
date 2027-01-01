import type { Arrives } from '../../apps/platform-api/test/fakes/fake-notices.ts'

export type { Arrives, FakeNotice } from '../../apps/platform-api/test/fakes/fake-notices.ts'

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

/** Brings a notice of SharePoint or Google Drive (KNW-7) to this machine, with what comes back: these two ask first whether somebody is there, and send again what was not taken. */
export const bringHere: Arrives = async ({ url, headers, body }) => {
  if (!onThisMachine(url)) return null
  const answer = await fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
  return { status: answer.status, type: answer.headers.get('content-type') ?? '', body: await answer.text() }
}
