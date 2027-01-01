/** The questions of whoever is signed in, for each organisation (`AskBook`). The page, Home and the chat of Cowork share them, so a question that begins in one of them is answered once. */
import { browserTimeZone } from '../../format'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { AskBook } from './ask-book'

const books = new Map<string, AskBook>()

// nothing of it is there for the next person
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state !== 'signed-out') return
  for (const book of books.values()) book.forget('all')
  books.clear()
})

export function askBookFor(userId: string, orgId: string): AskBook {
  const owner = `${userId}/${orgId}`
  const book = books.get(owner) ?? new AskBook((body, signal) => {
    if (sessionStore.snapshot().session?.user.id !== userId) throw new Error('Signed out')
    return platform.download('companyMap.ask', { params: { orgId }, body }, { signal })
  }, { newId: () => crypto.randomUUID(), timeZone: browserTimeZone })
  books.set(owner, book)
  return book
}
