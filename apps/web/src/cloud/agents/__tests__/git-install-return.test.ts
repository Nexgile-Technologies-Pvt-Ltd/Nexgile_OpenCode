/**
 * WEB-04 step 9: what the Git return page shows for PLT-05's callback parameters (never an unknown error code as it
 * came), and the install call (`git.install` with the CSRF token, then the same tab goes to GitHub).
 */
import { describe, expect, test } from 'bun:test'
import { GIT_INSTALL_ERRORS } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { INSTALL_ERROR_KEYS, INSTALL_ERROR_OTHER_KEY, installReturnOf } from '../GitInstallReturnPage'
import { startInstall } from '../InstallButton'

const words = en as Record<string, string>

describe('installReturnOf', () => {
  test('?installed=1', () => {
    expect(installReturnOf('?installed=1')).toEqual({ kind: 'installed' })
  })

  test("each of PLT-05's codes has its words; only already_attached names the account", () => {
    for (const code of GIT_INSTALL_ERRORS) {
      expect(installReturnOf(`?error=${code}&account=other-org`)).toEqual({ kind: 'error', key: INSTALL_ERROR_KEYS[code], account: code === 'already_attached' ? 'other-org' : null })
      expect(words[INSTALL_ERROR_KEYS[code]], code).toBeString()
    }
    expect(words['cloud.github.installError.github_unavailable']).toBe('GitHub did not answer. Try again in a moment.')
  })

  test('anything else is the generic words, never the raw value', () => {
    for (const value of ['', 'meteor', '<script>alert(1)</script>', 'constructor', '__proto__', 'NOT_OWNER', 'not_owner ']) {
      const shown = installReturnOf(`?error=${encodeURIComponent(value)}`)
      expect(shown).toEqual({ kind: 'error', key: INSTALL_ERROR_OTHER_KEY, account: null })
    }
    expect(words[INSTALL_ERROR_OTHER_KEY]).toBeString()
  })

  test('already_attached without an account, or with an empty one, names none; a long one is cut to 255', () => {
    expect(installReturnOf('?error=already_attached')).toEqual({ kind: 'error', key: INSTALL_ERROR_KEYS.already_attached, account: null })
    expect(installReturnOf('?error=already_attached&account=')).toEqual({ kind: 'error', key: INSTALL_ERROR_KEYS.already_attached, account: null })
    const shown = installReturnOf(`?error=already_attached&account=${'a'.repeat(400)}`)
    expect(shown.kind === 'error' && shown.account?.length).toBe(255)
  })

  test('an error wins over installed=1, and nothing (or another value) is the plain settings view', () => {
    expect(installReturnOf('?installed=1&error=not_owner').kind).toBe('error')
    expect(installReturnOf('')).toEqual({ kind: 'none' })
    expect(installReturnOf('?installed=0')).toEqual({ kind: 'none' })
    expect(installReturnOf('?installed=true')).toEqual({ kind: 'none' })
    expect(installReturnOf('installed=1')).toEqual({ kind: 'installed' })
  })
})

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
