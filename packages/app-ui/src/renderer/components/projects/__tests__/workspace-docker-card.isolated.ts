/** MCH-5: the card "Docker and system packages" of a workstream's settings, as it is drawn for each state. Pressing is in `apps/web/e2e/docker.e2e.ts`. */
import { beforeAll, describe, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { ContainersState, SystemPackagesState } from '@nexgile/shared/protocol'
import type { WorkspaceDockerViewProps } from '../WorkspaceDocker'

// In a process of its own (`*.isolated.ts`): Vite's `?url` import and pdfjs-dist's DOMMatrix do not load under bun test
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
mock.module('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument: () => ({}) }))
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))

let WorkspaceDockerView: typeof import('../WorkspaceDocker').WorkspaceDockerView
beforeAll(async () => {
  setupI18n([initReactI18next])
  WorkspaceDockerView = (await import('../WorkspaceDocker')).WorkspaceDockerView
})

const GIB = 1024 ** 3
const docker = (over: Partial<ContainersState> = {}): ContainersState => ({ status: 'ready', memoryMb: 2048, diskGb: 8, diskBytes: 3.1 * GIB, ports: [], ...over })
const packages = (over: Partial<SystemPackagesState> = {}): SystemPackagesState => ({ status: 'ready', names: [], bytes: 0, ...over })

describe('the card', () => {
  const card = (over: Partial<WorkspaceDockerViewProps> = {}, state: { docker?: Partial<ContainersState>; packages?: Partial<SystemPackagesState> } = {}) =>
    renderToStaticMarkup(
      React.createElement(WorkspaceDockerView, {
        state: { docker: docker(state.docker), packages: packages(state.packages) },
        mayEdit: true, busy: false, onPort: () => {}, onSwitch() {}, onReset() {}, onAdd: async () => true, onRemove() {}, onResetPackages() {}, ...over,
      }),
    )
  const said = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

  test('ready: the switch is on, what is used of the limits, and that it starts by itself', () => {
    const markup = card()
    expect(markup).toMatch(/role="switch" aria-checked="true"/)
    expect(said(markup)).toContain('Images 3.1 GB of 8 GB · at most 2 GB of memory · containers reach what the workspace may reach')
    expect(said(markup)).toContain('Starts by itself with the first docker command.')
    expect(said(markup)).toContain('Delete everything')
  })
  test('running: how many containers, their memory, and each port to open', () => {
    const state = { docker: { status: 'running' as const, containers: 2, memoryBytes: 412 * 1024 ** 2, ports: [5432, 8080] } }
    expect(said(card({}, state))).toContain('2 containers run, 412 MB of memory in use')
    expect(card({}, state)).toContain('aria-label="Open localhost:8080 in the Browser panel"')
    expect(card({ onPort: undefined }, state)).not.toContain('Open localhost:8080')
    expect(said(card({ onPort: undefined }, state))).toContain('localhost:8080')
  })
  test('where it cannot be, the reason stands there and no switch', () => {
    for (const status of ['unsupported', 'too-small', 'not-allowed'] as const) {
      const markup = card({}, { docker: { status, reason: 'It has an ARM processor.' } })
      expect(said(markup)).toContain('It has an ARM processor.')
      expect(markup).not.toContain('role="switch"')
      expect(said(markup)).not.toContain('Images')
    }
  })
  test('turned off here: the switch is off, and what is on the disk can be deleted', () => {
    const markup = card({}, { docker: { status: 'turned-off', reason: 'Docker is turned off in this workspace.' } })
    expect(markup).toMatch(/role="switch" aria-checked="false"/)
    expect(said(markup)).toContain('Delete everything')
    expect(said(card({}, { docker: { status: 'turned-off', diskBytes: 0 } }))).not.toContain('Delete everything')
  })
  test('after a mistake it says it as an alert, and stays usable', () => {
    const markup = card({}, { docker: { status: 'failed', reason: 'Docker ended by itself: no memory.' } })
    expect(markup).toMatch(/role="alert"[^>]*>Docker ended by itself: no memory\./)
    expect(markup).toMatch(/role="switch" aria-checked="true"/)
  })
  test('who may not change the workspace sees all of it, and no control works', () => {
    const markup = card({ mayEdit: false }, { packages: { names: ['libvips-dev'], bytes: 700 * 1024 ** 2 } })
    expect(markup).toMatch(/role="switch"[^>]*disabled=""/)
    expect(said(markup)).toContain('libvips-dev')
    expect(said(markup)).not.toMatch(/Delete everything|Put back/)
    expect(markup).not.toMatch(/Names of the packages|Remove libvips-dev/)
  })
  test('the packages: the names, what they take, and what works now', () => {
    expect(said(card())).toContain('None were added.')
    const markup = card({}, { packages: { status: 'working', names: ['jq'], working: 'apt-get install libvips-dev', bytes: 700 * 1024 ** 2 } })
    expect(said(markup)).toContain("700 MB of the workspace's disk")
    expect(said(markup)).toContain('apt-get install libvips-dev')
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Remove jq"|aria-label="Remove jq"[^>]*disabled=""/)
    const none = card({}, { packages: { status: 'unsupported', reason: 'The image has none yet.' } })
    expect(said(none)).toContain('The image has none yet.')
    expect(none).not.toContain('Names of the packages')
  })
})
