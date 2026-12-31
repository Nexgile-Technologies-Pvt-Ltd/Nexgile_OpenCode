import { describe, expect, test } from 'bun:test'
import { GITHUB_WORDS as H } from '../hosts/words.ts'
import { fixCommandOf, parseFixCommand } from '../fix-command.ts'
import { fixAnswer, fixRefusal } from '../texts.ts'

describe('fixCommandOf', () => {
  test.each([
    ['/nexgile fix', ''],
    ['  /Nexgile\tFIX  ', ''],
    ['\n\r\n/nexgile fix\r\n', ''],
    ['/nexgile fix with a default', 'with a default'],
    ['/nexgile fix: use 0', ': use 0'],
    ['/nexgile fix\n\nKeep the name.\nThank you', 'Keep the name.\nThank you'],
    ['/nexgile fix bitte mit einem Test, größer als 0', 'bitte mit einem Test, größer als 0'],
  ])('%j is one', (body, note) => {
    expect(fixCommandOf(body)).toEqual({ note })
  })

  test.each([['/nexgile fixed'], ['/nexgile fix-it'], ['/nexgile drift'], ['please\n/nexgile fix'], ['> /nexgile fix'], ['`/nexgile fix`'], ['/nexgilefix'], ['nexgile fix'], [''], ['\n\n'], [null], [7]])('%j is none', (body) => {
    expect(fixCommandOf(body)).toBeNull()
  })

  test('takes no more than 4,000 characters along, and is quick with a long one', () => {
    const at = performance.now()
    expect(fixCommandOf(`/nexgile fix ${'a '.repeat(500_000)}`)!.note.length).toBeLessThanOrEqual(4_000)
    expect(fixCommandOf(`${'\n '.repeat(200_000)}x`)).toBeNull()
    expect(performance.now() - at).toBeLessThan(1_000)
  })
})

test('a payload that is not whole is none', () => {
  const good = { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d3', prNumber: 7, commentId: 501 }
  expect(parseFixCommand({ ...good, body: 'x' })).toEqual(good)
  for (const wrong of [{}, { ...good, repositoryId: 'x' }, { ...good, prNumber: 0 }, { ...good, commentId: 1.5 }, { ...good, commentId: '501' }]) expect(parseFixCommand(wrong)).toBeNull()
})

describe('our answer', () => {
  const thread = { state: 'working' as const, link: 'https://app.test/o/a/agents/w/1?thread=2', pullRequest: null, error: null }
  const pr = { url: 'https://github.test/a/b/pull/9', number: 9, state: 'open' as const, checks: 'none' as const }

  test('says how the thread stands, with the way to it, and can be found again', () => {
    const first = (t: Parameters<typeof fixAnswer>[1]) => fixAnswer(5, t, H).split('\n')[0]
    expect(first(thread)).toBe('An agent works on it. [Open the thread](https://app.test/o/a/agents/w/1?thread=2)')
    expect(first({ ...thread, link: null })).toBe('An agent works on it.')
    expect(first({ ...thread, state: 'finished', pullRequest: pr })).toStartWith('**Finished.** The repair is in [#9](https://github.test/a/b/pull/9)')
    expect(first({ ...thread, state: 'finished' })).toStartWith('**Finished,** without a change')
    expect(first({ ...thread, state: 'needs_you' })).toStartWith('**The agent needs a person.**')
    expect(first({ ...thread, state: 'stopped' })).toStartWith('**Stopped.**')
    expect(fixAnswer(5, thread, H)).toEndWith('<!-- nexgile-review:fix:5 -->')
  })

  test('what a thread or an address says is only text on the page', () => {
    const said = fixAnswer(5, { ...thread, link: null, state: 'failed', error: { code: 'thread_failed', message: 'See [this](https://evil.test) @somebody <!-- x -->' } }, H)
    expect(said).not.toContain('](https://evil.test)')
    expect(said).not.toContain('@somebody')
    expect(said).not.toContain('<!-- x')
    expect(fixAnswer(5, { ...thread, state: 'finished', pullRequest: { ...pr, url: 'javascript:alert(1)' } }, H)).not.toContain('javascript')
    expect(fixRefusal(5, 'No @one may', H)).not.toContain('@one')
  })
})
