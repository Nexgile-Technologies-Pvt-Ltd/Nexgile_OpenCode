/** The GitHub account that a person linked for what agents read (BRN-4). A link for commits (PRQ-6) leaves one too. */
import type { Page } from '@playwright/test'
import { expect } from './fixtures.ts'
import { stack } from './stack.ts'

export const LINK_ROUTE = '/api/v1/me/git-identities/github'

/** Unlinks the signed-in person's, as the app does (Origin and the session's CSRF token). The seeded people are shared: a test leaves none. */
export async function unlinkGithub(page: Page): Promise<void> {
  const { csrfToken } = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
  const res = await page.request.delete(`${stack.web}${LINK_ROUTE}`, { headers: { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken } })
  expect([204, 404], '404: none was linked').toContain(res.status())
}

/** GitHub's page signs in `login`; without this it is the fake's first person. */
export async function signedInAtGithub(page: Page, login: string): Promise<void> {
  await page.context().route(`${stack.fakeGithub}/login/oauth/authorize**`, async (route) => {
    const url = new URL(route.request().url())
    url.searchParams.set('login', login)
    const answer = await route.fetch({ url: url.toString(), maxRedirects: 0 })
    // a page that sends the browser on: a browser test cannot answer with a redirect everywhere (#822)
    const to = answer.headers().location!.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    await route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>GitHub</title><meta http-equiv="refresh" content="0;url=${to}">` })
  })
}
