/** WIS-7: how a host asks the model about the notes of a memory. */
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatProjectMemoryHeading } from '@nexgile/shared/memory'
import { workstreamPlace } from '@nexgile/shared/memory/tidy'
import { appendProjectMemoryEntry, createProject, loadProject } from '@nexgile/shared/projects'
import type { CompletionAsk, CompletionModels } from '../../services/code-completion/models'
import { startMemoryTidy } from '../service'

test('the model may think before it names pairs, with room for what it thinks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tidy-service-'))
  const asked: CompletionAsk[] = []
  const models: CompletionModels = {
    pick: () => ({ connection: 'one', model: 'small', name: 'Small' }),
    ask: async (question) => { asked.push(question); return { text: '{"contradict":[["n1","n2","Two people, or one"]],"same":[]}', costUsd: 0.01 } },
    stop: () => {},
  }
  const service = startMemoryTidy({ sessions: { onSessionComplete: () => () => {}, getSession: async () => null }, changed: () => {}, models })
  try {
    const { slug } = createProject(root, { name: 'Shop' })
    for (const text of ['A release needs the yes of two people.', 'One person alone may release.']) appendProjectMemoryEntry(root, slug, formatProjectMemoryHeading(new Date(), 'Fix the cart', 'decision'), text)
    const place = workstreamPlace(root, loadProject(root, slug)!)
    service.tidy.look(place, { id: 'mia', name: 'Mia Member' })
    await service.tidy.idle()
    expect(asked).toMatchObject([{ person: 'mia', model: { model: 'small' }, thinks: true }])
    expect(asked[0]!.maxTokens).toBeGreaterThanOrEqual(8_000)
    expect(service.tidy.view(place).findings).toMatchObject([{ kind: 'contradiction' }])
  } finally {
    await service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
