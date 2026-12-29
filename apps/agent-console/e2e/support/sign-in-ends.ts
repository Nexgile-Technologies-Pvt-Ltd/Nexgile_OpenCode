import type { BrowserContext, Page, Route } from '@playwright/test'

const API = /\/api\//
const ANSWER = { status: 401, json: { error: { code: 'not_signed_in', message: 'Sign in first.', requestId: 'r-1' } } }

/**
 * The sign-in ends, and the person hears of it with their next press. From that press on every answer says so: one of another request that is fine would close the
 * window again. What the page asks by itself before the press is still answered, or its window would lie over the button. Gives what signs the person in again.
 */
export async function signInEnds(where: Page | BrowserContext): Promise<() => Promise<void>> {
  let isOver = false
  const says = (route: Route): Promise<void> => {
    isOver ||= route.request().method() !== 'GET'
    return isOver ? route.fulfill(ANSWER) : route.fallback()
  }
  await where.route(API, says)
  return () => where.unroute(API, says)
}
