/** What the tests of cloud runs with a real workspace share: reading a scripted thread's requests, and a project whose items can run. */
import type { PlatformClient } from '@nexgile/platform-client'
import type { TestOrg } from '../../support/fixtures.ts'

/** How many tool results the thread got since its last user message (the scripted thread's step). */
export function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> })?.messages ?? []
  let count = 0
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i]?.role === 'tool') count++
  return count
}

/** Whether an answer of a tool in this thread names a pull request: a thread that is spoken to once more begins at step 0 again. */
export function hasOpenedPull(body: unknown): boolean {
  const messages = (body as { messages?: Array<{ role?: string; content?: unknown }> })?.messages ?? []
  return messages.some(m => m.role === 'tool' && /\/pull\/\d+/.test(JSON.stringify(m.content)))
}

/** The text of the request's first user message (a string, or the text parts of a list). */
export function firstUserText(body: unknown): string {
  const first = (body as { messages?: Array<{ role: string; content: unknown }> }).messages?.find(m => m.role === 'user')
  if (typeof first?.content === 'string') return first.content
  if (Array.isArray(first?.content)) return (first.content as Array<{ text?: string }>).map(p => p.text ?? '').join('\n')
  return ''
}

/** A spec project with the workspace's repository connected, and its items (Ready). */
export async function projectWith(client: PlatformClient, org: TestOrg, repositoryId: string, key: string, items: ReadonlyArray<{ title: string; purpose: string; acceptance: string[] }>) {
  const project = await client.call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Run in cloud', key, visibility: 'private' } })
  await client.call('specs.repositories.connect', { params: { orgId: org.id, projectId: project.id }, body: { gitRepositoryId: repositoryId } })
  const made: Array<{ key: string; id: string }> = []
  for (const it of items) {
    const item = await client.call('specs.workItems.create', { params: { orgId: org.id, projectId: project.id }, body: { title: it.title, status: 'ready', description: { purpose: it.purpose, acceptance: it.acceptance } } })
    made.push({ key: item.key, id: item.id })
  }
  return { projectId: project.id, items: made }
}
