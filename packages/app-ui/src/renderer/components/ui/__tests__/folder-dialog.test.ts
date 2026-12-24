import { describe, expect, test } from 'bun:test'
import { createFolderQuestion } from '../folder-dialog'

describe('createFolderQuestion', () => {
  test('opens the dialog and answers the folder that was picked, or null when it was closed', async () => {
    const shown: boolean[] = []
    const question = createFolderQuestion(open => shown.push(open))
    const picked = question.ask()
    question.settle('/work/shop')
    expect(await picked).toBe('/work/shop')
    const closed = question.ask()
    question.settle(null)
    expect(await closed).toBeNull()
    expect(shown).toEqual([true, false, true, false])
  })

  test('asking again answers the first one as closed: nobody waits for ever', async () => {
    const question = createFolderQuestion(() => {})
    const first = question.ask()
    const second = question.ask()
    expect(await first).toBeNull()
    question.settle('/work/shop')
    expect(await second).toBe('/work/shop')
    question.settle('/late')
  })
})
