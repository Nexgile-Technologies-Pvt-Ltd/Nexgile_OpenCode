import { beforeAll, describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { deleteChats, deletedConnectionQuestion, memoryEntryName } from '../confirm-delete'

beforeAll(() => { setupI18n() })

describe('the question before an AI connection is deleted', () => {
  const work = { slug: 'work', name: 'Work' }
  const other = { slug: 'other', name: 'Other' }
  const fast = { slug: 'fast', name: 'Fast', credentialsFrom: 'work' }

  it('says the key goes too when nothing else signs in with it', () => {
    expect(deletedConnectionQuestion(work, [work, other])).toBe(i18n.t('dialog.confirmDelete.connection'))
  })

  it('names the profile that keeps the key', () => {
    const question = deletedConnectionQuestion(work, [work, other, fast])
    expect(question).toContain('Its key stays, because Fast signs in with it too.')
    expect(question).not.toContain('its key are deleted')
  })

  it('says of a profile that the connection it was made from stays', () => {
    expect(deletedConnectionQuestion(fast, [work, fast])).toBe(i18n.t('dialog.confirmDelete.profile'))
  })
})

describe('the name of a memory entry in the question before it is deleted', () => {
  it('is its first words on one line, or its title when it has no words', () => {
    expect(memoryEntryName({ content: 'Use the staging\n  account', title: 'Tests' })).toBe('Use the staging account')
    expect(memoryEntryName({ content: '', title: 'Tests' })).toBe('Tests')
    expect(memoryEntryName({ content: 'a'.repeat(61), title: '' })).toBe(`${'a'.repeat(60)}…`)
  })
})

describe('deleting several chats', () => {
  const run = async (ids: string[], answer: boolean) => {
    const asked: number[] = []
    const deleted: string[] = []
    const done = await deleteChats(ids, async (id, skip) => { deleted.push(skip ? id : `${id} (asked)`); return answer }, async count => { asked.push(count); return answer })
    return { done, asked, deleted }
  }

  it('asks once and says how many, and deletes nothing when the person cancels', async () => {
    expect(await run(['empty', 'a', 'b'], true)).toEqual({ done: true, asked: [3], deleted: ['empty', 'a', 'b'] })
    expect(await run(['a', 'b'], false)).toEqual({ done: false, asked: [2], deleted: [] })
    expect(i18n.t('dialog.confirmDelete.chatsTitle', { count: 3 })).toBe('Delete 3 chats?')
  })

  it("leaves one chat alone to its own question, which names it", async () => {
    expect(await run(['a'], true)).toEqual({ done: true, asked: [], deleted: ['a (asked)'] })
  })
})
