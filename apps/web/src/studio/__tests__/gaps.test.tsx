/** A new part of Studio shows only once the platform said that its group is on (BAS-1). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { FLAG_KEYS, STUDIO_GAPS_GROUPS, type FlagKey } from '@nexgile/platform-client'
import { FlagsStore } from '../../shell/flags'
import { useGap } from '../gaps'

const ORG = 'org-1'

/** A store that has read these flags, or that could not ask when there are none. */
async function read(flags: Partial<Record<FlagKey, boolean>> | null): Promise<FlagsStore> {
  const store = new FlagsStore({ client: { call: (async () => { if (flags === null) throw new Error('no answer'); return { flags } }) as never }, setInterval: () => 0, clearInterval: () => {} })
  await store.load(ORG)
  return store
}

function shown(store: FlagsStore): string[] {
  const seen: string[] = []
  const One = ({ group }: { group: (typeof STUDIO_GAPS_GROUPS)[number] }) => {
    if (useGap(group, ORG, store)) seen.push(group)
    return null
  }
  renderToStaticMarkup(<>{STUDIO_GAPS_GROUPS.map(group => <One key={group} group={group} />)}</>)
  return seen
}

describe('the switch of a group of new parts', () => {
  test('each group has a flag, named after it', () => {
    expect(STUDIO_GAPS_GROUPS).toHaveLength(17)
    expect(STUDIO_GAPS_GROUPS.map(group => `studio.gaps.${group}`)).toEqual(FLAG_KEYS.filter(key => key.startsWith('studio.gaps.')))
  })

  test('a part shows when its own group is on, whatever the other groups say', async () => {
    expect(shown(await read({ 'studio.gaps.cht': true, 'studio.gaps.fil': false, 'studio.enabled': true }))).toEqual(['cht'])
  })

  test('it does not show before the answer, when nobody could ask, and when an older server does not name it', async () => {
    expect(shown(new FlagsStore({ client: { call: (() => new Promise(() => {})) as never }, setInterval: () => 0, clearInterval: () => {} }))).toEqual([])
    expect(shown(await read(null))).toEqual([])
    expect(shown(await read({ 'studio.enabled': true }))).toEqual([])
  })
})
