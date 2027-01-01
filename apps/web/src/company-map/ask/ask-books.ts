/** The questions of whoever is signed in, for each organisation (`AskBook`). The page, Home and the chat of Cowork share them, so a question that begins in one of them is answered once. */
import { browserTimeZone } from '../../format'
import { statusOf } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { currentReturnTo } from '../../shell/return-to'
import { sessionStore } from '../../shell/session'
import { AskBook } from './ask-book'
import { keepQuestion } from './keep-question'

const books = new Map<string, AskBook>()

// nothing of it is there for the next person
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state !== 'signed-out') return
  for (const book of books.values()) book.forget('all')
  books.clear()
})

export function askBookFor(userId: string, orgId: string): AskBook {
  const owner = `${userId}/${orgId}`
  const book = books.get(owner) ?? new AskBook(async (body, signal) => {
    if (sessionStore.snapshot().session?.user.id !== userId) throw new Error('Signed out')
    // the page goes on to the address of the question in the same moment
    await Promise.resolve()
    const page = currentReturnTo()
    try {
      return await platform.download('companyMap.ask', { params: { orgId }, body }, { signal })
    } catch (error) {
      // the sign-in has ended, and the words have left their line: they wait with the others of the page. A chat keeps its own
      if (statusOf(error) === 401 && body.question !== undefined && /^\/o\/[^/]+\/map\//.test(page)) keepQuestion(userId, page, body.question)
      throw error
    }
  }, { newId: () => crypto.randomUUID(), timeZone: browserTimeZone })
  books.set(owner, book)
  return book
}
