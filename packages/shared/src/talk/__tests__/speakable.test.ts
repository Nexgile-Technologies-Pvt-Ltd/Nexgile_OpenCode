import { describe, expect, it } from 'bun:test'
import { MOST_SPOKEN, partsOf, sentenceEnd, Speaker, spokenLine, type SpokenNames } from '../speakable'

const NAMES: SpokenNames = { code: 'some code', codeBlock: 'There is code.', table: 'There is a table.', address: 'an address', picture: 'a picture' }
/** The answer in pieces of `size` letters. */
function said(answer: string, size = answer.length || 1): string[] {
  const speaker = new Speaker(NAMES)
  const all: string[] = []
  for (let at = 0; at < answer.length; at += size) all.push(...speaker.push(answer.slice(at, at + size)))
  return [...all, ...speaker.end()]
}

describe('what is said aloud', () => {
  it('sentence by sentence, as soon as each is whole', () => {
    const speaker = new Speaker(NAMES)
    expect(speaker.push('The export is nearly')).toEqual([])
    expect(speaker.push(' done. It wai')).toEqual(['The export is nearly done.'])
    expect(speaker.push('ts for a word of yours')).toEqual([])
    expect(speaker.end()).toEqual(['It waits for a word of yours'])
    expect(speaker.end()).toEqual([])
  })

  it('names code, tables, addresses and pictures', () => {
    const answer = 'The build is red:\n\n```ts\nconst a = 1\nrm -rf /\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nSee https://example.test/a/b?c=d#e. Write to me@example.test, please.\n![](x.png)'
    expect(said(answer)).toEqual(['The build is red:', 'There is code.', 'There is a table.', 'See an address.', 'Write to an address, please.', 'a picture'])
    for (const size of [1, 2, 3, 7, 50]) expect([size, said(answer, size).join(' ')]).toEqual([size, said(answer).join(' ')])
  })

  it('says a short name out of the code and names the rest', () => {
    expect(spokenLine('On `main`, in `export.ts` with `dry-run`.', NAMES)).toBe('On main, in export.ts with dry-run.')
    expect(spokenLine('Run `git log --oneline | head`.', NAMES)).toBe('Run some code.')
    expect(spokenLine('In `src/lib/export.ts` and packages/shared/src/index.ts it stands.', NAMES)).toBe('In export.ts and index.ts it stands.')
    expect(spokenLine('Commit 376725bf90ab12 is there.', NAMES)).toBe('Commit some code is there.')
    expect(spokenLine('1,250 of 2026 and/or 24/7', NAMES)).toBe('1,250 of 2026 and/or 24/7')
  })

  it('leaves the signs of Markdown out', () => {
    expect(said('# Today\n\n- **Export**: done\n- _Prices_ wait\n1. one\n\n> A *quote* [here](https://example.test/x_(y))\n\n***\n<b>bold</b> 🎉')).toEqual(['Today.', 'Export: done.', 'Prices wait.', 'one.', 'A quote here', 'bold'])
    expect(spokenLine('snake_case_name and 2 * 3', NAMES)).toBe('snake_case_name and 2 3')
  })

  it('stops at the line that ends the short part, and never says more than a person can listen to', () => {
    expect(said('Short one here.\n---\nThe long part. It goes on.')).toEqual(['Short one here.'])
    expect(said('Short one here.\n---\nThe long part.', 1)).toEqual(['Short one here.'])
    const long = said('This is one more sentence that goes on. '.repeat(100))
    expect(long.join('').length).toBeLessThan(MOST_SPOKEN + 60)
    const speaker = new Speaker(NAMES)
    speaker.push('Short one here.\n---\n')
    expect(speaker.isAtRest).toBe(true)
  })

  it('knows where a sentence ends', () => {
    const first = (text: string) => text.slice(0, sentenceEnd(text))
    expect(first('Am 3. Januar geht es los. Dann weiter')).toBe('Am 3. Januar geht es los.')
    expect(first('Some, e.g. this one. And')).toBe('Some, e.g. this one.')
    expect(first('Version 1.4.5 is out! Yes')).toBe('Version 1.4.5 is out!')
    expect(first('終わりました。次は')).toBe('終わりました。')
    expect(sentenceEnd('It goes on.')).toBe(-1)
    expect(sentenceEnd('')).toBe(-1)
  })

  it('does not end where a sign is still open', () => {
    expect(said('Look at [the page. It](https://example.test) is new. Really it is.', 3)).toEqual(['Look at the page.', 'It is new. Really it is.'])
    expect(said('```\nnever closed. Nothing of it.', 4)).toEqual(['There is code.'])
  })

  it('has both parts of a whole answer', () => {
    expect(partsOf('Short.\n\n---\n\nLong.\n---\nx')).toEqual({ short: 'Short.', long: 'Long.\n---\nx' })
    expect(partsOf('Only.')).toEqual({ short: 'Only.', long: '' })
    expect(partsOf('```\n---\n```\nend')).toEqual({ short: '```\n---\n```\nend', long: '' })
    expect(partsOf('')).toEqual({ short: '', long: '' })
  })

  it('takes no time for strange text', () => {
    const started = performance.now()
    for (const text of ['`'.repeat(20_000), '*'.repeat(20_000), '['.repeat(20_000), '('.repeat(20_000), '/'.repeat(20_000), 'a/'.repeat(10_000), 'a@'.repeat(10_000), '<a'.repeat(10_000), '. '.repeat(10_000), '|'.repeat(20_000), 'x'.repeat(20_000)]) said(text, 40)
    expect(performance.now() - started).toBeLessThan(4_000)
  })
})
