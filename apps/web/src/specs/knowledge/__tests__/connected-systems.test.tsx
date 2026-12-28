/**
 * The other systems that a project's agent may ask (docs/specs/other-systems.md) as the Knowledge page draws them
 * (`../ConnectedSystems.tsx`): who has a switch, what is said of a system that gives no answer, and what is left while the kill
 * switch is off. `e2e/specs/specs-other-systems.e2e.ts` and `specs-system-sign-in.e2e.ts` use the page in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import type { ConnectedSystem } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ConnectedSystemsCard, connectSystemPath, hasSignIn, systemTrouble, type ConnectedSystemsCardProps } from '../ConnectedSystems'

const system = (over: Partial<ConnectedSystem> = {}): ConnectedSystem => ({ id: '00000000-0000-4000-8000-000000000c01', name: 'Policy library', state: 'ok', on: true, tools: ['Search policies', 'Read a policy'], signIn: null, ...over })
const card = (props: Partial<ConnectedSystemsCardProps> = {}) =>
  render(<ConnectedSystemsCard systems={[system()]} enabled mayChoose connectHref={connectSystemPath('acme')} busy={null} said="" problem={null} onChange={() => {}} saidOf={() => null} onSignIn={() => {}} onSignOut={() => {}} {...props} />)
/** Each switch: whether it is on, and whether it can be pressed. */
const switches = (html: string) => [...html.matchAll(/<input([^>]*)role="switch"([^>]*)>/g)].map((m) => `${m[1]}${m[2]}`).map((attrs) => [/\schecked=""/.test(attrs), !/\sdisabled=""/.test(attrs)])

describe('the other systems of a project', () => {
  test('who may choose has a switch for each and the way to connect another; anybody else reads which are on', () => {
    const html = card({ systems: [system(), system({ id: '00000000-0000-4000-8000-000000000c02', name: 'Register', on: false })] })
    expect(switches(html)).toEqual([[true, true], [false, true]])
    for (const part of ['Other systems', 'Nothing is copied, so nobody is told when something changes there.', 'The agent may use: Search policies and Read a policy', 'Where one account signs in, everybody who asks the agent in this project gets what that account can see.', 'Connect another']) expect(textOf(html)).toContain(part)
    expect(html).toContain('href="/o/acme/settings/connections?connect=mcp"')
    const read = card({ mayChoose: false })
    expect(switches(read)).toEqual([])
    expect(textOf(read)).toContain('Policy library')
    expect(textOf(read)).not.toContain('Connect')
  })

  test('none is connected yet: what it is for, and the way there', () => {
    const html = card({ systems: [] })
    for (const part of ['any other system that has an MCP server', 'Connect a system']) expect(textOf(html)).toContain(part)
    expect(html).not.toContain('<ul')
  })

  test('why there is no answer: paused, its sign-in ended, nothing is on, or it did not answer', () => {
    expect(systemTrouble(system())).toBeNull()
    for (const [over, words] of [
      [{ state: 'paused' }, 'It is paused, so the agent does not ask there.'],
      [{ state: 'expired' }, 'Its sign-in has ended, so the agent can’t ask there. Give it a new one in Settings, Connections.'],
      [{ state: 'failing' }, 'It did not work last time, and Settings, Connections says why. The agent tries again when it needs it.'],
      [{ tools: [] }, 'The agent may do nothing there yet. Choose it in Settings, Connections.'],
      [{ signIn: 'needed', tools: [] }, 'Sign in there, and the agent finds for you what you may see there.'],
      [{ signIn: 'ended' }, 'Your sign-in there has ended. Sign in again, so that the agent can look there for you.'],
      [{ signIn: 'needed', state: 'paused' }, 'It is paused, so the agent does not ask there.'],
      // the state says more than an empty list
      [{ state: 'paused', tools: [] }, 'It is paused, so the agent does not ask there.'],
    ] as const) expect(en(systemTrouble(system(over as Partial<ConnectedSystem>))!)).toBe(words)
  })

  test('where each person signs in, everybody who reads the page does so here, and reads who sees what', () => {
    const button = (html: string) => [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, inner]) => [/aria-label="([^"]*)"/.exec(attrs!)?.[1], textOf(inner!), !/\sdisabled=""/.test(attrs!)])
    const html = card({ mayChoose: false, systems: [system({ signIn: 'needed', tools: [] }), system({ id: '00000000-0000-4000-8000-000000000c02', name: 'Register' })] })
    expect(button(html)).toEqual([['Sign in to Policy library', 'Sign in', true]])
    expect(textOf(html)).toContain('Where each person signs in, the agent finds what the person who asks may see there.')
    expect(textOf(html)).not.toContain('Where one account signs in')
    expect(button(card({ systems: [system({ signIn: 'ended' })] }))).toEqual([['Sign in again at Policy library', 'Sign in again', true]])
    const mine = card({ systems: [system({ signIn: 'done' })] })
    expect(button(mine)).toEqual([['Sign out of Policy library', 'Sign out', true]])
    expect(textOf(mine)).toContain('The agent may use: Search policies and Read a policy')
    // one account: nothing to do for a person who only reads the page
    expect(textOf(card())).not.toContain('Where each person signs in')
    // while the window is open
    const waits = card({ systems: [system({ signIn: 'needed' })], saidOf: () => ({ at: 'waiting' }) })
    expect(textOf(waits)).toContain('Sign in there in the window that opened.')
    expect(button(waits).map(([, words]) => words)).toEqual(['Sign in', 'Start over'])
    // nobody signs in at one that is asked for nobody, and signing out always works
    expect([hasSignIn({ state: 'paused', signIn: 'needed' }, true), hasSignIn({ state: 'ok', signIn: 'needed' }, false), hasSignIn({ state: 'paused', signIn: 'done' }, false), hasSignIn({ state: 'ok', signIn: null }, true)]).toEqual([false, false, true, false])
  })

  test('while they are turned off none can be switched on, and one that is on can be switched off; no two at once', () => {
    const both = [system(), system({ id: '00000000-0000-4000-8000-000000000c02', name: 'Register', on: false })]
    const off = card({ systems: both, enabled: false })
    expect(switches(off)).toEqual([[true, true], [false, false]])
    expect(textOf(off)).toContain('Other systems are turned off for now, so the agent asks none.')
    expect(textOf(off)).not.toContain('Connect another')
    expect(switches(card({ systems: both, busy: both[0]!.id }))).toEqual([[true, false], [false, false]])
  })
})
