/** Who gets which button on a shared cloud workspace's scheduled tasks. */
import { afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { automationsAtom } from '../../../atoms/automations'
import { AppShellProvider } from '../../../context/AppShellContext'
import { ModalProvider } from '../../../context/ModalContext'
import type { AppShellContextType } from '../../../context/AppShellContext'
import type { WorkspaceAccess } from '../../../host/types'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { AutomationListItem } from '../../automations/types'

// mock-module-hygiene: the worker '?url' import is Vite's, with no module behind it under bun test
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
// mock-module-hygiene: the real pdfjs-dist cannot load under bun test (it builds a DOMMatrix when it loads)
mock.module('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument: () => ({}) }))
// mock-module-hygiene: the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob)
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))

let ProjectSchedulesSection: typeof import('../ProjectSchedules').ProjectSchedulesSection
let TooltipProvider: typeof import('@nexgile/ui').TooltipProvider
beforeAll(async () => {
  setupI18n([initReactI18next])
  TooltipProvider = (await import('@nexgile/ui')).TooltipProvider
  ProjectSchedulesSection = (await import('../ProjectSchedules')).ProjectSchedulesSection
})

const task = {
  id: 'a1', name: 'Retention check', event: 'SchedulerTick', matcherIndex: 0, enabled: true, cron: '0 9 * * 1-5', projectId: 'p1',
  summary: '', actions: [{ type: 'prompt', prompt: 'x' }],
} as unknown as AutomationListItem

function panel(workspaceAccess: WorkspaceAccess): string {
  installAppHost({
    capabilities: { kind: 'web', isMethodAvailable: () => true },
    workspaceAccess,
    minRoleOf: (channel: string) => cloudChannel(channel)?.minRole,
  } as unknown as Parameters<typeof installAppHost>[0])
  const store = createStore()
  store.set(automationsAtom, [task])
  // What `useAutomations` gives a person who may not change them
  const shell = (workspaceAccess === 'owner' ? { onToggleAutomation: () => {}, onDeleteAutomation: () => {} } : {}) as unknown as AppShellContextType
  return renderToStaticMarkup(
    <Provider store={store}><ModalProvider><AppShellProvider value={shell}><TooltipProvider>
      <ProjectSchedulesSection workspaceId="w1" projectId="p1" projectName="ditto" />
    </TooltipProvider></AppShellProvider></ModalProvider></Provider>,
  )
}

describe('scheduled tasks of a shared workspace', () => {
  afterEach(() => resetAppHostForTests())

  test('its owner makes, runs, changes and deletes them', () => {
    const html = panel('owner')
    for (const words of ['New scheduled task', 'Start from a template', 'Run now', 'Edit', 'Delete', 'role="switch"']) expect(html).toContain(words)
    expect(html).not.toContain('Only the workspace')
  })

  test('an editor runs one now and is told who changes them', () => {
    const html = panel('editor')
    expect(html).toContain('Run now')
    expect(html).toContain('Only the workspace&#x27;s owner makes and changes scheduled tasks.')
    for (const words of ['New scheduled task', 'Start from a template', 'role="switch"', 'lucide-pencil', 'lucide-trash']) expect(html).not.toContain(words)
  })

  test('a viewer reads them', () => {
    const html = panel('viewer')
    expect(html).toContain('Retention check')
    for (const words of ['Run now', 'New scheduled task', 'role="switch"']) expect(html).not.toContain(words)
  })
})
