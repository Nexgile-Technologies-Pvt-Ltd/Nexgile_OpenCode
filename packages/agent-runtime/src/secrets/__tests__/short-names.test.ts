/** The short name that the Runtime makes out of what people call a secret. The page in the Console shows it before it is sent, and its test reads the same list. */
import { expect, test } from 'bun:test'
import { secretNameOf } from '../named.ts'
import { SECRET_NAME } from '../places.ts'
import names from './short-names.json'

test('the short name of each title is what the list says, and a name that settings take', () => {
  for (const [title, name] of Object.entries(names)) {
    expect([title, secretNameOf(title)]).toEqual([title, name])
    if (name !== '') expect(name).toMatch(SECRET_NAME)
  }
})
