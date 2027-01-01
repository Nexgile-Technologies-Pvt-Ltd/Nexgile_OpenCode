/** EVR-3: what a speech model writes when it has lost its way (`../speech-model.ts`). The real model: apps/web/e2e/dictation-voices.nightly.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { withoutLoop } from '../speech-model'

describe('words that a model says again and again', () => {
  test.each([
    ['Starte die Tests. Danke. Danke. Danke. Danke.', 'Starte die Tests. Danke'],
    ['Extra la la la la la', 'Extra la'],
    ['open the file, open the file. Open it: open the file open the file open the file open the file', 'open the file, open the file. Open it: open the file'],
    // cut off in the middle, where it may not go on
    ['und dann und dann und dann und dann und da', 'und dann'],
    ['ありがとうありがとうありがとうありがとう', 'ありがとう'],
  ])('%j', (heard, written) => expect(withoutLoop(heard)).toBe(written))

  test.each(['', 'Nein, nein, nein.', 'Sehr, sehr, sehr gut', 'Mississippi', 'Es sind 1000 Zeilen in total.ts', 'Bitte ändere die Rundung und starte danach die Tests noch einmal.'])('%j is speech', (heard) => expect(withoutLoop(heard)).toBe(heard))

  test('a long text takes no time', () => {
    const from = performance.now()
    withoutLoop(' '.repeat(5_000) + 'ab '.repeat(5_000) + 'x')
    expect(performance.now() - from).toBeLessThan(500)
  })
})
