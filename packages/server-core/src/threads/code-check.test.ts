/** SCN-7: what is written into the text of a pull request about new lines that are like public code, and what is left alone. */
import { describe, expect, it } from 'bun:test'
import { keepCodeCheck } from './code-check'

const SECTION = '### New lines that are like public code\n\n- `line.ts`, lines 1 to 31'
function host(body: string) {
  const written: Array<{ number: number; repo: string; body: string }> = []
  return {
    written,
    prBody: async () => written.at(-1)?.body ?? body,
    prEditBody: async (_cwd: string, { number, repo }: { number: number; url: string; repo: string }, next: string) => { written.push({ number, repo, body: next }) },
  }
}
const pr = { number: 7, url: 'https://github.com/acme/shop/pull/7' }

describe('the section in the text of a pull request', () => {
  it('is written once, and not again while it says the same', async () => {
    const h = host('In my own words.')
    expect(await keepCodeCheck(h, '/repo', pr, SECTION)).toBe(true)
    expect(await keepCodeCheck(h, '/repo', pr, SECTION)).toBe(false)
    expect(h.written).toHaveLength(1)
    expect(h.written[0]).toMatchObject({ number: 7, repo: 'acme/shop' })
    expect(h.written[0]!.body).toStartWith('In my own words.\n\n')
    expect(h.written[0]!.body.split('New lines that are like public code')).toHaveLength(2)
  })

  it('goes when there is nothing to say any more, and nothing is written where there never was one', async () => {
    const h = host('In my own words.')
    expect(await keepCodeCheck(h, '/repo', pr, '')).toBe(false)
    await keepCodeCheck(h, '/repo', pr, SECTION)
    expect(await keepCodeCheck(h, '/repo', pr, '')).toBe(true)
    expect(h.written.at(-1)!.body).toBe('In my own words.')
  })
})
