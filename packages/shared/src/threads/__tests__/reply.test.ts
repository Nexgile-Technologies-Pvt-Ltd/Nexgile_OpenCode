import { describe, expect, test } from 'bun:test'
import { replyForPerson } from '../reply.ts'

const titles = new Map([['thr_0123456789ab', 'Fix the cart'], ['thr_ba9876543210', 'Write the guide']])
const says = (text: string) => replyForPerson(text, titles)

describe("the coordinator's reply to the person", () => {
  test('an id in brackets goes, with the space before it', () => {
    expect(says('I passed your message (msg_0123456789ab) on.')).toBe('I passed your message on.')
    expect(says('"Fix the cart" (`thr_0123456789ab`) is done.')).toBe('"Fix the cart" is done.')
    expect(says('Both run [thr_0123456789ab, thr_ba9876543210]: wait for them.')).toBe('Both run: wait for them.')
    expect(says('You asked for it (entry="msg_0123456789ab").')).toBe('You asked for it.')
    expect(says('Done (id: **thr_0123456789ab**)')).toBe('Done')
  })

  test("a thread's id alone becomes its title", () => {
    expect(says('thr_0123456789ab waits for `thr_ba9876543210`.')).toBe('“Fix the cart” waits for “Write the guide”.')
    expect(says('thr_ffffffffffff is unknown')).toBe('thr_ffffffffffff is unknown')
  })

  test('quoted code and everything else stay as they are', () => {
    for (const text of [
      '```\ngrep (msg_0123456789ab) log\n```',
      'Run `grep msg_0123456789ab log`.',
      'The function (msg_handler) and the column (thr_id) are new.',
      '[thr_0123456789ab](https://example.com) stays a link',
      'A list:\n\n- one (two)\n  - three [x]',
    ]) expect(says(text).replace('“Fix the cart”', 'thr_0123456789ab')).toBe(text)
  })
})
