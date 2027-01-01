/** MCH-9: the card that pairs a machine and the bar of its load, as they are drawn. Pressing is in `apps/web/e2e/machines.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { Machine } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { GraphicsCards } from '../pages/MachineDetails'
import { LoadBar } from '../pages/MachineLoad'
import { PairMachine, type MadeKey } from '../pages/PairMachine'
import { GPU, key, withCards } from './machines-fixtures'

const KEY = 'NXM-7F2K-9QWD-3MXA-V8TR' // gitleaks:allow: a test value, not a secret (OPS-05)
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000 - 1_000).toISOString()
const card = (machine: Machine | null = null, made: Partial<MadeKey> = {}, newestVersion: string | null = '1.8.0') =>
  render(createElement(PairMachine, { made: { key: KEY, info: key({ expiresAt: inMinutes(58) }), again: null, ...made }, origin: 'https://code.acme.test', machine, newestVersion, busy: false, onAgain() {}, onClose() {} }))
const said = (markup: string) => textOf(markup).replace(/\s+/g, ' ')

describe('the card', () => {
  test('before the machine is there: the commands with the key, how long it works, and that no port is opened', () => {
    const markup = card()
    expect(said(markup)).toContain('Run this on it. The key works once and ends in 58 minutes. No port has to be opened.')
    expect(said(markup)).toContain(`pair ${KEY}`)
    expect(said(markup)).toContain('Copy')
    expect(markup).not.toContain('data-pair-came')
    expect(said(card(null, { info: key({ expiresAt: inMinutes(1) }) }))).toContain('ends in 1 minute.')
  })

  test('when it is there: what it has, that it is connected, and what it does now', () => {
    const facts = { processors: 32, architecture: 'x64' as const, memoryMiB: 131_072, diskGiB: 2_048, graphicsCards: [GPU] }
    const ready = said(card(withCards([GPU], { facts })))
    expect(ready).toContain('✓ 32 processors, 128 GB, 2 TB, 1 graphics card')
    expect(ready).toContain('✓ Connected outwards')
    expect(ready).toContain('waiting for work')
    expect(ready).toContain('The key was used, and works no more.')
    expect(said(card(withCards([], { isReady: false })))).toContain('fetching the image of the workspaces')
    const away = said(card(withCards([], { state: 'away', awaySince: new Date().toISOString() })))
    expect(away).toContain('connecting')
    expect(away).not.toContain('Connected outwards')
  })

  test('a key that ended is not shown any more, and another one is offered', () => {
    const markup = card(null, { info: key({ expiresAt: inMinutes(-1) }) })
    expect(said(markup)).toContain('The key ended before a machine used it.')
    expect(said(markup)).toContain('Make a new key')
    expect(markup).not.toContain(KEY)
  })

  test('a machine that is paired again keeps what it has, and an installation without a program says so', () => {
    const again = said(card(null, { again: { id: 'x', name: 'build-01' } }))
    expect(again).toContain('Pair build-01 again')
    expect(again).toContain('The machine keeps its name and its workspaces')
    const none = said(card(null, {}, null))
    expect(none).toContain('This installation has no program to download yet.')
    expect(none).not.toContain('curl')
  })
})

test('each graphics card says why no workspace gets it, in the words of the program on the machine', () => {
  const cards = render(createElement(GraphicsCards, { locale: 'en', cards: [{ ...GPU, problem: null }, { ...GPU, name: 'Card B', problem: 'Docker does not know this card yet.' }, { name: 'Card C', memoryMiB: 0 }] }))
  expect(said(cards)).toBe('RTX 6000 (48 GB) Card B (48 GB) No workspace gets this card. Docker does not know this card yet. Card C No workspace gets this card. Update the program on this machine.')
  expect(cards.match(/data-machine-card="(\w+)"/g)).toEqual(['data-machine-card="ready"', 'data-machine-card="problem"', 'data-machine-card="problem"'])
  // English in a page of any language and direction
  expect(cards).toMatch(/lang="en" dir="ltr">Docker does not know/)
})

test('the bar says its value to a screen reader, warns from 85 percent on, and is empty for what is not known', () => {
  const bar = (percent: number | null) => render(createElement(LoadBar, { label: 'Load', text: percent === null ? 'Not known' : `Memory ${percent}%`, percent }))
  expect(bar(84)).toMatch(/role="meter" aria-label="Load" aria-valuemin="0" aria-valuemax="100" aria-valuenow="84" aria-valuetext="Memory 84%"/)
  expect(bar(84)).toContain('bg-accent')
  expect(bar(85)).toContain('bg-info-solid')
  expect(bar(null)).not.toContain('role="meter"')
  expect(textOf(bar(null))).toContain('Not known')
})
