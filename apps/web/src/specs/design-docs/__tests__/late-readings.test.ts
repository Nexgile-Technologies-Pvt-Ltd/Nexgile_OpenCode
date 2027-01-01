/** What the page of a document shares: links, mentions and the registry of parts. An answer that was on its way when something changed is not the last one (#2493). */
import { afterEach, describe, expect, test } from 'bun:test'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { linksView, loadLinks, resetLinks } from '../links-store'
import { loadMentions, mentionsOf, resetMentions } from '../mentions-store'
import { loadRegistry, registryOf, resetRegistry } from '../registry-store'

afterEach(() => {
  resetLinks()
  resetMentions()
  resetRegistry()
})
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const late = () => {
  const answers: ((value: unknown) => void)[] = []
  const client = { call: () => new Promise((resolve) => answers.push(resolve)) } as unknown as Pick<SpecsClient, 'call'>
  return { client, answers }
}
const list = (names: string[]) => ({ items: names.map((name) => ({ href: name, name })), check: { paused: true }, repositoryId: null })

const stores = [
  ['links', loadLinks, () => linksView('d1').list?.items],
  ['mentions', loadMentions, () => mentionsOf('d1')],
  ['registry', loadRegistry, () => registryOf('d1')],
] as const

describe('something changes while the answer is on its way', () => {
  for (const [what, load, shown] of stores)
    test(what, async () => {
      const { client, answers } = late()
      const opened = [load(client, 'o1', 'd1'), load(client, 'o1', 'd1')]
      const changed = [load(client, 'o1', 'd1', true), load(client, 'o1', 'd1', true)]
      expect(answers, 'one at a time').toHaveLength(1)
      answers[0]!(list(['before']))
      await Promise.all(opened)
      expect(shown()).toMatchObject([{ name: 'before' }])
      await settled()
      expect(answers).toHaveLength(2)
      answers[1]!(list(['before', 'after']))
      await Promise.all(changed)
      expect(shown()).toMatchObject([{ name: 'before' }, { name: 'after' }])
    })
})
