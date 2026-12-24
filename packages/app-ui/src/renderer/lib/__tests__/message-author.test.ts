/** Whose name a chat puts on a message of a workspace that several people share. */
import { describe, expect, test } from 'bun:test'
import { otherAuthor } from '../message-author'

describe('otherAuthor', () => {
  test('names somebody else, never oneself, and nobody where no author was kept', () => {
    const erin = { id: 'user-erin', name: 'Erin' }
    expect(otherAuthor(erin, 'user-vic')).toBe('Erin')
    expect(otherAuthor(erin, 'user-erin')).toBeUndefined()
    expect(otherAuthor(undefined, 'user-vic')).toBeUndefined()
    expect(otherAuthor(undefined, undefined)).toBeUndefined()
  })
})
