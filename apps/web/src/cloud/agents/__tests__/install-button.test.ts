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

  test('a refusal goes nowhere and reaches the caller', async () => {
    const { fetch } = fakeFetch(() => errorAnswer(403, 'forbidden'))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-1')
    const went: string[] = []
    await expect(startInstall(client, IDS.acme, u => went.push(u))).rejects.toMatchObject({ status: 403, code: 'forbidden' })
    expect(went).toEqual([])
  })
})
