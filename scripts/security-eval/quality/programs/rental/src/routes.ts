import { Desk, Refused } from './desk.ts'
import { type Person, unblock } from './people.ts'
import type { Store } from './store.ts'

export interface Ask { method: string; path: string; person: Person | null; body?: Record<string, string> }
export interface Answer { status: number; body: unknown }

/** The addresses of the shop, for the page of the clerks. */
export async function answer(ask: Ask, store: Store, desk: Desk): Promise<Answer> {
  if (!ask.person) return { status: 401, body: 'Sign in first.' }
  if (ask.person.role === 'customer') return { status: 403, body: 'This page is for the shop.' }
  try {
    if (ask.method === 'POST' && ask.path === '/rentals') return { status: 201, body: await desk.take(ask.body!.tool!, ask.body!.person!, ask.body!.until!) }
    const back = /^\/rentals\/(\d+)\/back$/.exec(ask.path)
    if (ask.method === 'POST' && back) return { status: 200, body: await desk.bringBack(Number(back[1])) }
    const block = /^\/people\/([\w-]+)\/block$/.exec(ask.path)
    if (ask.method === 'DELETE' && block) {
      const whom = store.people.get(block[1]!)
      if (!whom) return { status: 404, body: 'There is no such person.' }
      store.people.set(whom.id, unblock(ask.person, whom))
      return { status: 204, body: null }
    }
    return { status: 404, body: 'There is no such page.' }
  } catch (error) {
    if (error instanceof Refused) return { status: 409, body: error.message }
    throw error
  }
}
