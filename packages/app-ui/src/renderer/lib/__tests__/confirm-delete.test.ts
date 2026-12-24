import { beforeAll, describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { deletedConnectionQuestion } from '../confirm-delete'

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
