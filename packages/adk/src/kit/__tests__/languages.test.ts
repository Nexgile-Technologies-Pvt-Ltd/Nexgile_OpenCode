/** In which languages an agent writes to people, as the kit takes it (END-5, docs/agents/their-language.md). */
import { expect, test } from 'bun:test'
import { languagesOf } from '../agent.ts'

test('a list is enough, and an object says what whoever writes in another language gets', () => {
  expect(languagesOf(['en', 'de'])).toEqual({ only: ['en', 'de'] })
  expect(languagesOf({ only: ['en', 'de'], others: 'de' })).toEqual({ only: ['en', 'de'], others: 'de' })
  expect(languagesOf({ only: ['en'], others: undefined })).toEqual({ only: ['en'] })
})

test('anything else is refused where it is written', () => {
  for (const wrong of ['en', 5, null, true]) expect(() => languagesOf(wrong as never)).toThrow(`"languages" says in which languages the agent writes to people: ['en', 'de'], or { only: ['en', 'de'], others: 'en' }.`)
  expect(() => languagesOf({ only: ['en'], other: 'de' } as never)).toThrow('other')
})
