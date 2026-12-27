/**
 * WEB-16: the sign-ins a tab runs, kept outside the screens so a screen mounted again still shows the wait, its
 * Continue sign-in link and how it ended; a newer attempt for the same source or request replaces the older one.
 */
import { describe, expect, it } from 'bun:test'
import { authRequestSignInKey, forgetFailedSignIn, runSignIn, signInRun, sourceSignInKey, startSignInRun, updateSignInRun } from '../sign-in-runs'

describe('sign-in runs', () => {
  it('an attempt runs, gets its link, and ends well (nothing kept) or fails (its words kept)', () => {
    const key = sourceSignInKey('ws-1', 'docs')
    expect(signInRun(key)).toBeNull()
    const attempt = startSignInRun(key)
    expect(signInRun(key)).toEqual({ kind: 'running', link: null })
    updateSignInRun(key, attempt, { kind: 'running', link: 'https://provider.example/authorize' })
    expect(signInRun(key)).toEqual({ kind: 'running', link: 'https://provider.example/authorize' })
    updateSignInRun(key, attempt, null)
    expect(signInRun(key)).toBeNull()

    const again = startSignInRun(key)
    updateSignInRun(key, again, { kind: 'failed', error: 'declined' })
    expect(signInRun(key)).toEqual({ kind: 'failed', error: 'declined' })
  })

  it('a sign-out ends the words of an attempt that failed, and leaves one that runs', () => {
    const key = sourceSignInKey('ws-1', 'signed-out')
    forgetFailedSignIn(key)
    const attempt = startSignInRun(key)
    forgetFailedSignIn(key)
    expect(signInRun(key)).toEqual({ kind: 'running', link: null })
    updateSignInRun(key, attempt, { kind: 'failed', error: 'This sign-in link was used already.' })
    forgetFailedSignIn(key)
    expect(signInRun(key)).toBeNull()
  })

  it('a newer attempt replaces the older one, whose late answers are ignored', () => {
    const key = authRequestSignInKey('req-1')
    const first = startSignInRun(key)
    const second = startSignInRun(key)
    expect(second).toBeGreaterThan(first)
    updateSignInRun(key, first, null)
    updateSignInRun(key, first, { kind: 'failed', error: 'old' })
    expect(signInRun(key)).toEqual({ kind: 'running', link: null })
    updateSignInRun(key, second, null)
    expect(signInRun(key)).toBeNull()
  })

  it('keeps why a sign-in did not work, for the chat\'s card as for the source\'s page', async () => {
    const key = authRequestSignInKey('req-2')
    await runSignIn(key, async onSignInLink => {
      onSignInLink('https://provider.example/authorize')
      expect(signInRun(key)).toEqual({ kind: 'running', link: 'https://provider.example/authorize' })
      return { success: false, error: 'Declined on the provider\'s page.' }
    }, 'Could not start.')
    expect(signInRun(key)).toEqual({ kind: 'failed', error: 'Declined on the provider\'s page.' })

    await runSignIn(key, async () => ({ success: false }), 'Could not start.')
    expect(signInRun(key)).toEqual({ kind: 'failed', error: 'Could not start.' })
    await runSignIn(key, async () => { throw new Error('Connection lost') }, 'Could not start.')
    expect(signInRun(key)).toEqual({ kind: 'failed', error: 'Connection lost' })
    await runSignIn(key, async () => ({ success: true }), 'Could not start.')
    expect(signInRun(key)).toBeNull()
  })

  it('each source of each workspace, and each request, has its own run', () => {
    const a = sourceSignInKey('ws-1', 'docs')
    const b = sourceSignInKey('ws-2', 'docs')
    const c = authRequestSignInKey('docs')
    expect(new Set([a, b, c]).size).toBe(3)
    startSignInRun(a)
    expect(signInRun(b)).toBeNull()
    expect(signInRun(c)).toBeNull()
    expect(signInRun(null)).toBeNull()
  })
})
