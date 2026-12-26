/**
 * WEB-04 step 9: the install call (`git.install` with the CSRF token, then the same tab goes to GitHub). What the Git
 * page shows for PLT-05's callback parameters is WEB-07's (`settings/__tests__/git-page.test.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { startInstall } from '../InstallButton'

describe('startInstall', () => {
  test('POST git.install with the CSRF token, then this tab goes to the URL it answers', async () => {
    const url = 'http://127.0.0.1:4110/apps/nexgile-dev/installations/new?state=s1'
    const { fetch, requests } = fakeFetch(() => ({ status: 200, body: { url } }))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-1')
    const went: string[] = []
    await startInstall(client, IDS.acme, u => went.push(u))
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: `/api/v1/orgs/${IDS.acme}/git/github/install` })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
    expect(went).toEqual([url])
  })

  test('connecting an existing personal installation starts GitHub authorization in the same tab', async () => {
    const url = 'https://github.com/login/oauth/authorize?client_id=app&state=s1'
    const { fetch, requests } = fakeFetch(() => ({ status: 200, body: { url } }))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-1')
    const went: string[] = []
    await startInstall(client, IDS.acme, u => went.push(u), { existing: 'personal' })
    expect(requests[0]).toMatchObject({ method: 'POST', path: `/api/v1/orgs/${IDS.acme}/git/github/install?existing=personal` })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
    expect(went).toEqual([url])
  })

  test('a named team reconnect asks only for the chosen account in the current organisation', async () => {
    const url = 'https://github.com/login/oauth/authorize?client_id=app&state=s2'
    const { fetch, requests } = fakeFetch(() => ({ status: 200, body: { url } }))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-2')
    const went: string[] = []
    await startInstall(client, IDS.beta, u => went.push(u), { teamAccount: 'octo-team' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: `/api/v1/orgs/${IDS.beta}/git/github/install?teamAccount=octo-team` })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-2')
    expect(went).toEqual([url])
  })

  test('a refusal goes nowhere and reaches the caller', async () => {
    const { fetch } = fakeFetch(() => errorAnswer(403, 'forbidden'))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-1')
    const went: string[] = []
    await expect(startInstall(client, IDS.acme, u => went.push(u))).rejects.toMatchObject({ status: 403, code: 'forbidden' })
    expect(went).toEqual([])
  })

  describe('with the App installed already', () => {
    const installed = 'https://github.com/settings/installations'
    const start = async (answer: ReturnType<typeof errorAnswer> | { status: number; body: unknown }, installedUrl: string | null) => {
      const { fetch } = fakeFetch(() => answer)
      const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
      client.setCsrfToken('csrf-token-1')
      const went: string[] = []
      const error = await startInstall(client, IDS.acme, u => went.push(u), { installedUrl }).then(() => null, (e: unknown) => e)
      return { went, error }
    }
    const noApp = errorAnswer(503, 'unavailable', { reason: 'github_app_not_configured' })

    test('a service without the App: this tab goes to the installations on GitHub', async () => {
      expect(await start(noApp, installed)).toEqual({ went: [installed], error: null })
    })

    test('a service with the App: its own URL still wins', async () => {
      const url = 'https://github.com/apps/nexgile-dev/installations/new?state=s1'
      expect(await start({ status: 200, body: { url } }, installed)).toEqual({ went: [url], error: null })
    })

    test('any other failure, and no App installed yet, are still errors', async () => {
      const other = await start(errorAnswer(503, 'unavailable'), installed)
      expect(other.went).toEqual([])
      expect(other.error).toMatchObject({ status: 503 })
      const none = await start(noApp, null)
      expect(none.went).toEqual([])
      expect(none.error).toMatchObject({ status: 503, reason: 'github_app_not_configured' })
    })
  })
})
