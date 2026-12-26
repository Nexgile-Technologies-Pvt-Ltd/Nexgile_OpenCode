import { describe, expect, it } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { meantId, withLinksThatOpen } from '../own-links.ts'

const THREADS = ['01a2b0df-3ba3-75ea-8c91-3281009208bb', '01a2b0df-3b67-7225-a139-869093609ef0', '01a2b0df-3a25-77e9-9413-87b5c21df6d4']
const SUGGESTIONS = ['01a2b0df-3a53-7349-b0fc-420b1018330d']
const asked: string[] = []
const tx = { orgId: 'org', named: (name: string) => async () => (asked.push(name), (name.endsWith('threads') ? THREADS : SUGGESTIONS).map((id) => ({ id }))) } as unknown as OrgTx
const fixed = (text: string) => withLinksThatOpen(tx, 'project', text)
const page = 'http://localhost:5180/o/acme/specs/WAIT/s/collect/requirements'

describe('the id the model must have read', () => {
  it('is the written one, or the only one that a few characters part from it', () => {
    expect(meantId(THREADS[0]!, THREADS)).toBe(THREADS[0]!)
    expect(meantId(THREADS[0]!.toUpperCase(), THREADS)).toBe(THREADS[0]!)
    // "3-" lost, as DeepSeek wrote it on 26 December 2026
    expect(meantId('01a2b0df-3ba75ea-8c91-3281009208bb', THREADS)).toBe(THREADS[0]!)
    expect(meantId('01a2b0df-3a25-77e9-9413-87b5c21df6d44', THREADS)).toBe(THREADS[2]!)
  })

  it('is nothing when no id is close, or two are as close', () => {
    expect(meantId('01a2b0df-0000-7000-8000-000000000000', THREADS)).toBeNull()
    expect(meantId('01a2b0df-3a25-77e9-9413', THREADS)).toBeNull()
    expect(meantId('aaaaaaaaaaaaaaaaaaaaaaab', ['aaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaac'])).toBeNull()
    expect(meantId(THREADS[0]!, [])).toBeNull()
  })
})

describe('the links of an answer', () => {
  it('open what they name: a right id stays, a mistyped one is corrected, one of nothing leads to the document', async () => {
    const text = (a: string, b: string, c: string) => `- [thread](${page}?thread=${a}) and [suggestion](${page}?suggestion=${b}).\n- [gone](${page}${c})`
    expect(await fixed(text(THREADS[1]!, '01a2b0df-3a53-7349-b0fc-420b101833', '?thread=01a2b0df-0000-7000-8000-000000000000'))).toBe(text(THREADS[1]!, SUGGESTIONS[0]!, ''))
    expect(await fixed(`<${page}?thread=01a2b0df-3ba75ea-8c91-3281009208bb>`)).toBe(`<${page}?thread=${THREADS[0]}>`)
  })

  it('keep the rest of the query', async () => {
    const none = '01a2b0df-0000-7000-8000-000000000000'
    for (const [written, expected] of [
      [`?thread=${none}&view=reading`, '?view=reading'],
      [`?view=reading&thread=${none}`, '?view=reading'],
      [`?view=reading&thread=${none}&panel=comments`, '?view=reading&panel=comments'],
      [`?view=reading&thread=${none}#goals`, '?view=reading#goals'],
      [`?view=reading&thread=01a2b0df-3ba75ea-8c91-3281009208bb&panel=comments`, `?view=reading&thread=${THREADS[0]}&panel=comments`],
    ]) expect(await fixed(`[x](${page}${written})`)).toBe(`[x](${page}${expected})`)
  })

  it('of another site, and a text without such links, are left alone; without one nothing is asked', async () => {
    asked.length = 0
    for (const same of ['https://forum.example.test/topic?thread=01a2b0df-0000-7000-8000-000000000000', `${page}?thread=short`, `thread=${THREADS[0]}`, 'No link at all.', ''])
      expect(await fixed(same)).toBe(same)
    expect(asked).toEqual([])
    // only the kind that is linked is read
    await fixed(`${page}?suggestion=${SUGGESTIONS[0]}`)
    expect(asked).toEqual(['specs.agent_chat.linked_suggestions'])
  })

  it('are found in a long answer in no time', async () => {
    const start = performance.now()
    for (const long of ['/specs/A/'.repeat(8_000), `${page}?${'a=b&'.repeat(16_000)}`, `${page}?thread=${'a'.repeat(64_000)}`]) expect(await fixed(long)).toBe(long)
    expect(performance.now() - start).toBeLessThan(1_500)
  })
})
