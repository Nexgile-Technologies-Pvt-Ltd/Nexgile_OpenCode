/** `nexgile login cloud` and `nexgile logout` with a made-up engine: what a person reads, and what each end answers. */
import { describe, expect, it } from 'bun:test'
import type { CloudCodeSignIn, CloudSpecsStatus } from '@nexgile/shared/cloud/types'
import { signInToCloud, signOutOfCloud, type CloudSignIn } from '../src/commands/cloud'

const ADDRESS = 'https://cloud.shop.test'
const waiting: CloudCodeSignIn = {
  state: 'waiting', address: ADDRESS, userCode: 'WDJB-MJHT', page: `${ADDRESS}/oauth/device`, pageWithCode: `${ADDRESS}/oauth/device?code=WDJB-MJHT`, expiresAt: Date.now() + 600_000,
}
const signedIn: CloudCodeSignIn = { state: 'signed_in', address: ADDRESS }

function made({ begins = waiting, then = [signedIn], status = {}, ...more }: { begins?: CloudCodeSignIn | CloudCodeSignIn[]; then?: CloudCodeSignIn[]; status?: Partial<CloudSpecsStatus> } & Partial<CloudSignIn> = {}) {
  const calls: string[] = []
  const said: string[] = []
  const answers = Array.isArray(begins) ? [...begins] : [begins]
  const rest = [...then]
  const cloud: CloudSignIn = {
    workspaceId: 'w',
    output: { note: (text) => { said.push(text) } },
    open: async () => false,
    onStop: () => () => {},
    askAddress: async () => null,
    api: {
      signInToCloudWithCode: async (address) => { calls.push(`begin ${address ?? ''}`.trim()); return answers.length > 1 ? answers.shift()! : answers[0]! },
      waitForCloudCode: async () => { calls.push('wait'); return rest.length > 1 ? rest.shift()! : rest[0]! },
      cancelCloudSpecsSignIn: async () => { calls.push('cancel'); return {} as CloudSpecsStatus },
      signOutCloudAccount: async () => { calls.push('sign out'); return {} as CloudSpecsStatus },
      getCloudSpecsStatus: async () => ({ me: { email: 'editor@acme.test', name: 'Eddie', organisations: [] }, ...status }) as CloudSpecsStatus,
    },
    ...more,
  }
  return { cloud, calls, said, text: () => said.join('\n') }
}

describe('nexgile login cloud', () => {
  it('without a browser: names the page and the code, waits, and says who is signed in', async () => {
    const { cloud, calls, text } = made({ then: [waiting, waiting, signedIn] })
    expect(await signInToCloud({ ...cloud, address: ADDRESS })).toBe(0)
    expect(calls).toEqual([`begin ${ADDRESS}`, 'wait', 'wait', 'wait'])
    expect(text()).toContain(`Open ${ADDRESS}/oauth/device on any computer or phone`)
    expect(text()).toContain('\n    WDJB-MJHT\n')
    expect(text()).toContain('works for 10 minutes')
    expect(text()).toContain('Signed in at cloud.shop.test as Eddie (editor@acme.test).')
  })

  it('with a browser: opens the page that has the code already', async () => {
    const opened: string[] = []
    const { cloud, text } = made({ open: async (url) => { opened.push(url); return true } })
    expect(await signInToCloud(cloud)).toBe(0)
    expect(opened).toEqual([`${ADDRESS}/oauth/device?code=WDJB-MJHT`])
    expect(text()).toContain('Look whether it shows this code')
    expect(text()).toContain(`If no page opens: ${ADDRESS}/oauth/device`)
  })

  it('signed in already: nothing begins', async () => {
    const { cloud, calls, text } = made({ begins: signedIn })
    expect(await signInToCloud(cloud)).toBe(0)
    expect(calls).toEqual(['begin'])
    expect(text()).toContain('You are signed in already at cloud.shop.test')
  })

  it.each([
    [{ state: 'refused', address: ADDRESS }, 'refused in the browser', 1],
    [{ state: 'expired', address: ADDRESS }, 'Nobody typed the code in time', 1],
    [{ state: 'cancelled', address: ADDRESS }, 'was stopped', 1],
    [{ state: 'failed', address: ADDRESS, message: 'no\u001b[2J refresh token' }, 'did not work: no refresh token', 1],
    [{ ...waiting, userCode: 'ANOT-HERO' }, 'Another sign-in began', 1],
  ] as const)('%j ends it with words and a number', async (last, words, code) => {
    const { cloud, text } = made({ then: [waiting, last] })
    expect(await signInToCloud(cloud)).toBe(code)
    expect(text()).toContain(words)
    // eslint-disable-next-line no-control-regex
    expect(text()).not.toMatch(/\u001b/)
  })

  it.each([
    [{ state: 'not_offered', address: ADDRESS }, 'cloud.shop.test does not offer the sign-in from a terminal', 1],
    [{ state: 'unreachable', address: ADDRESS, message: 'Could not reach it' }, 'Could not reach it', 1],
    [{ state: 'no_address', address: null }, 'nexgile login cloud <address>', 2],
  ] as const)('%j: no code is shown', async (begins, words, code) => {
    const { cloud, calls, text } = made({ begins })
    expect(await signInToCloud(cloud)).toBe(code)
    expect(calls).toEqual(['begin'])
    expect(text()).toContain(words)
    expect(text()).not.toContain('WDJB')
  })

  it('asks for the address when none is known, once', async () => {
    const none: CloudCodeSignIn = { state: 'no_address', address: null }
    const { cloud, calls } = made({ begins: [none, waiting], askAddress: async () => ADDRESS })
    expect(await signInToCloud(cloud)).toBe(0)
    expect(calls).toEqual(['begin', `begin ${ADDRESS}`, 'wait'])
    // An address that was named and is none is not asked for again
    const wrong = made({ begins: { ...none, message: 'That is no address.' }, askAddress: async () => ADDRESS })
    expect(await signInToCloud({ ...wrong.cloud, address: 'ftp://x' })).toBe(2)
    expect(wrong.calls).toEqual(['begin ftp://x'])
    expect(wrong.text()).toBe('That is no address.')
  })

  it('Ctrl+C stops it at the engine too, and ends as every stopped program does', async () => {
    let stop = () => {}
    let isEnded = false
    const { cloud, calls, text } = made({ onStop: (now) => { stop = now; return () => { isEnded = true } } })
    cloud.api.waitForCloudCode = async () => { stop(); return { state: 'cancelled', address: ADDRESS } }
    expect(await signInToCloud(cloud)).toBe(130)
    expect(calls).toEqual(['begin', 'cancel'])
    expect(text()).toContain('was stopped')
    expect(isEnded).toBe(true)
  })

  it('Ctrl+C while the address is asked: the code that comes after it is given up, and no page opens', async () => {
    let stop = () => {}
    let opened = 0
    const { cloud, calls } = made({ onStop: (now) => { stop = now; return () => {} }, then: [{ state: 'cancelled', address: ADDRESS }], open: async () => { opened += 1; return true } })
    const { signInToCloudWithCode } = cloud.api
    cloud.api.signInToCloudWithCode = async (address) => { stop(); return signInToCloudWithCode(address) }
    expect(await signInToCloud(cloud)).toBe(130)
    expect(calls).toEqual(['cancel', 'begin', 'cancel', 'wait'])
    expect(opened).toBe(0)
  })
})

describe('nexgile logout', () => {
  it('signs the computer out, and says so when nobody was signed in', async () => {
    const { cloud, calls, text } = made({ status: { account: { address: ADDRESS, signedIn: true, needsSignIn: false, signInPending: false } } })
    expect(await signOutOfCloud(cloud)).toBe(0)
    expect(calls).toEqual(['sign out'])
    expect(text()).toContain('Signed out of cloud.shop.test, also in the desktop app')
    const none = made({ status: { account: { address: null, signedIn: false, needsSignIn: false, signInPending: false } } })
    expect(await signOutOfCloud(none.cloud)).toBe(0)
    expect([none.calls, none.text()]).toEqual([[], 'Nobody is signed in to Nexgile Cloud on this computer.'])
  })
})
