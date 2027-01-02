/** One reading at a time (#2493): who opens a part of the page shares the answer that is on its way, and who changed something never gets one from before it. */
import { describe, expect, test } from 'bun:test'
import { oneReading } from '../one-reading'

const late = () => {
  const answers: { resolve: (value: string) => void; reject: (error: unknown) => void }[] = []
  return { answers, reading: oneReading(() => new Promise<string>((resolve, reject) => answers.push({ resolve, reject }))) }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('one reading', () => {
  test('is shared by all who open at the same time; the next one after it asks again', async () => {
    const { answers, reading } = late()
    const both = [reading.share(), reading.share()]
    expect(answers).toHaveLength(1)
    answers[0]!.resolve('first')
    expect(await Promise.all(both)).toEqual(['first', 'first'])
    void reading.share()
    expect(answers).toHaveLength(2)
  })

  test('with nothing on its way a change is read at once', () => {
    const { answers, reading } = late()
    void reading.anew()
    expect(answers).toHaveLength(1)
  })

  test('a change during a reading waits for the next one, one for all who changed something; who opens meanwhile does not wait', async () => {
    const { answers, reading } = late()
    const opened = reading.share()
    const changed = [reading.anew(), reading.anew()]
    expect(answers, 'never two at once').toHaveLength(1)
    answers[0]!.resolve('before')
    expect(await opened).toBe('before')
    await settled()
    expect(answers).toHaveLength(2)
    const third = reading.anew()
    answers[1]!.resolve('after')
    expect(await Promise.all(changed)).toEqual(['after', 'after'])
    await settled()
    expect(answers, 'a change after the second question is not in its answer').toHaveLength(3)
    answers[2]!.resolve('last')
    expect(await third).toBe('last')
  })

  test('one that fails fails for who shares it, and the next one is asked all the same', async () => {
    const { answers, reading } = late()
    const opened = reading.share()
    const changed = reading.anew()
    answers[0]!.reject(new Error('away'))
    await expect(opened).rejects.toThrow('away')
    await settled()
    answers[1]!.resolve('there')
    expect(await changed).toBe('there')
  })
})
