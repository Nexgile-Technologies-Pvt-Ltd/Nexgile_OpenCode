import { describe, expect, it } from 'bun:test'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import { ScreenTakeover, type HandBack } from '../takeover.ts'

const caller = (sub: string, role: BrowserPanelCaller['role'] = 'editor'): BrowserPanelCaller => ({ clientId: `client-${sub}`, sub, name: sub === 'nobody' ? '' : sub, role })
const [eddie, mia, victor, olivia] = [caller('Eddie'), caller('Mia'), caller('Victor', 'viewer'), caller('Olivia', 'owner')]

function takeover() {
  let at = 0
  const changes: Array<HandBack | null> = []
  const screen = new ScreenTakeover({ what: 'screen', now: () => at, changed: how => changes.push(how), idleMs: 1000 })
  return { screen, changes, pass: (ms: number) => { at += ms; screen.sweep() } }
}

describe('who drives the screen', () => {
  it('is the member who took it, until they give it back', () => {
    const { screen, changes } = takeover()
    screen.act('take-over', eddie)
    screen.act('take-over', eddie)
    expect(screen.holder).toEqual({ sub: 'Eddie', name: 'Eddie' })
    expect(screen.takesInput(eddie)).toBe(true)
    expect(screen.takesInput(mia)).toBe(false)
    screen.act('give-back', eddie)
    expect(screen.holder).toBeNull()
    expect(screen.takesInput(eddie)).toBe(false)
    expect(changes).toEqual([null, 'given-back'])
  })

  it('is never a viewer', () => {
    const { screen } = takeover()
    expect(() => screen.act('take-over', victor)).toThrow('A viewer can watch the screen but not take it over.')
    expect(() => screen.assertMayChange(victor, 'change its size')).toThrow('A viewer can watch the screen but not change its size.')
  })

  it('is nobody without the right to use the browser of a workspace (CTL-3)', () => {
    const { screen } = takeover()
    const without = { ...mia, rights: ['cowork.threads.start'] }
    expect(() => screen.act('take-over', without)).toThrow('Your roles in the organisation do not let you use the browser and the screen of a workspace, so you can watch it but not take it over.')
    const withIt = { ...mia, rights: ['cowork.browser.use'] }
    screen.act('take-over', withIt)
    expect(screen.takesInput(withIt)).toBe(true)
    // it was taken away while they had it
    expect(screen.takesInput(without)).toBe(false)
  })

  it('changes from one member to another only through the workspace\'s owner', () => {
    const { screen } = takeover()
    screen.act('take-over', eddie)
    expect(() => screen.act('take-over', mia)).toThrow('Eddie has the screen. Only the workspace\'s owner can take it from them.')
    expect(() => screen.act('give-back', mia)).toThrow('Eddie has the screen')
    expect(() => screen.assertMayChange(mia, 'copy from it')).toThrow('Eddie has the screen: only they can copy from it now.')
    screen.assertMayChange(eddie, 'copy from it')
    screen.act('take-over', olivia)
    expect(screen.holder?.sub).toBe('Olivia')
  })

  it('names a member without a name', () => {
    const { screen } = takeover()
    screen.act('take-over', caller('nobody'))
    expect(() => screen.act('take-over', mia)).toThrow('Another member has the screen')
  })

  it('is nobody any more once the holder closes the panel, writes to the chat or does nothing for a while', () => {
    const { screen, changes, pass } = takeover()
    screen.act('take-over', eddie)
    screen.act('panel-closed', mia)
    screen.message('Mia')
    expect(screen.holder).not.toBeNull()
    screen.act('panel-closed', eddie)
    screen.act('take-over', eddie)
    screen.message('Eddie')
    screen.act('take-over', eddie)
    pass(900)
    screen.takesInput(eddie)
    pass(900)
    expect(screen.holder).not.toBeNull()
    pass(100)
    expect(screen.holder).toBeNull()
    expect(changes).toEqual([null, 'panel-closed', null, 'message', null, 'timeout'])
  })
})
