/** The page before an app that runs in somebody's workspace (SHW-1), without a browser: what each visitor reads, and what goes along to the app. */
import { describe, expect, test } from 'bun:test'
import { RETURN_TO_MAX_LENGTH } from '@nexgile/platform-client/schemas/auth'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { signInPathFor } from '../../shell/return-to'
import { PasswordEntry, pathAskedFor, PreviewCard, type PreviewLook, wayBack } from '../PreviewPage'

const whose = { person: 'Mia Member', organization: 'Acme Dev' }
const show = (look: PreviewLook, more: { email?: string; visitor?: string } = {}) => render(<PreviewCard look={look} onMain={() => {}} onOtherAccount={() => {}} {...more} />)

describe('what each visitor reads', () => {
  test('signed out: the same for every name, and no word of whose it is', () => {
    const page = show({ status: 'signedOut' })
    expect(textOf(page)).toBe('Sign in to see this preview Only the people whom it was shared with can open it. Continue with your Nexgile account')
  })
  test('the first visit: whose app it is, its address, its chat and what it learns', () => {
    const first = { status: 'asked', state: 'first', ...whose, address: 'https://brave-otter-41.previews.test', title: 'Voucher in the basket', namesVisitors: false } as const
    const page = textOf(show(first, { email: 'viewer@acme.test', visitor: 'Victor Viewer' }))
    for (const words of ['Mia Member at Acme Dev shares an app with you', 'is not a page of Nexgile', 'https://brave-otter-41.previews.test', 'Voucher in the basket', 'nothing about who you are', 'Open the preview']) expect(page).toContain(words)
    expect(page).not.toContain('Use another account')
    const named = textOf(show({ ...first, namesVisitors: true, title: null }, { email: 'viewer@acme.test', visitor: 'Victor Viewer' }))
    expect(named).toContain('your name, Victor Viewer')
    expect(named).not.toContain('Chat')
    expect(textOf(show({ ...first, person: null }))).toContain('Somebody at Acme Dev shares an app with you')
  })
  test('not shared with them: whom to ask, and the other account', () => {
    const page = textOf(show({ status: 'asked', state: 'ask', ...whose }, { email: 'viewer@acme.test' }))
    for (const words of ['Ask Mia Member for it', 'belongs to Mia Member at Acme Dev', 'You are signed in as viewer@acme.test.', 'Use another account']) expect(page).toContain(words)
    expect(page).not.toContain('Open the preview')
    expect(textOf(show({ status: 'asked', state: 'ask', person: null, organization: 'Acme Dev' }))).toContain('This preview is not open to you')
  })
  test('nothing there: no name of anybody, whether it never was, ended, or is of another organisation', () => {
    const page = textOf(show({ status: 'gone' }, { email: 'owner@globex.test' }))
    expect(page).toContain('There is no preview here')
    expect(page).not.toContain('Acme')
    expect(page).toContain('Use another account')
  })
  test('no answer: it can be tried again', () => {
    expect(textOf(show({ status: 'failed' }, { email: 'viewer@acme.test' }))).toBe('The preview could not be opened Nexgile did not answer as it should. Try again in a moment. Retry Go to the start page')
  })
  test('whoever came with the password has no name here, and no page of Nexgile to go to', () => {
    const page = textOf(render(<PreviewCard look={{ status: 'asked', state: 'first', ...whose, address: 'https://brave-otter-41.previews.test', title: null, namesVisitors: true }} isGuest onMain={() => {}} />))
    expect(page).toContain('nothing about who you are')
    expect(page).toContain('Open the preview')
    expect(page).not.toContain('Go to the start page')
  })
  test('the question for a password is closed at first', () => {
    expect(textOf(render(<PasswordEntry onOpen={async () => null} />))).toBe('Do you have a password?')
  })
  test('a name with markup in it stays text', () => {
    expect(show({ status: 'asked', state: 'ask', person: '<img src=x onerror=alert(1)>', organization: 'Acme' })).not.toContain('<img')
  })
})

describe('the page of the app that was asked for', () => {
  test('goes along, and nothing that leads elsewhere', () => {
    expect(pathAskedFor('?to=%2Fbasket%3Fid%3D2')).toBe('/basket?id=2')
    for (const search of ['', '?to=', '?to=https%3A%2F%2Fevil.test', '?to=%2F%2Fevil.test', '?to=%2F%5Cevil.test', '?to=basket', `?to=%2F${'a'.repeat(4_000)}`]) expect(pathAskedFor(search)).toBe('/')
  })
  test('survives a sign-in; one that is too long for it comes back to the first page of the app', () => {
    const back = wayBack('brave-otter-41', '/basket?id=2&q=a b')
    expect(back).toBe('/previews/brave-otter-41?to=%2Fbasket%3Fid%3D2%26q%3Da+b')
    expect(pathAskedFor(new URL(back, 'https://app.test').search)).toBe('/basket?id=2&q=a b')
    expect(new URL(signInPathFor(back), 'https://app.test').searchParams.get('returnTo')).toBe(back)
    expect(wayBack('brave-otter-41', '/')).toBe('/previews/brave-otter-41')
    expect(wayBack('brave-otter-41', `/${'a'.repeat(RETURN_TO_MAX_LENGTH)}`)).toBe('/previews/brave-otter-41')
  })
})
