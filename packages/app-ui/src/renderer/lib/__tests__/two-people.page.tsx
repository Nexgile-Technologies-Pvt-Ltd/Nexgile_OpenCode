/**
 * The forms that two people may have open at once, for two-people.browser.test.ts. `window.stored` is what the workspace
 * has; `colleague(name, value)` saves as somebody else, and with `isUnheard` the page does not hear of it yet.
 */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { sameSaved } from '@nexgile/shared/utils/same-saved'
import en from '../../../../../shared/src/i18n/locales/en.json'
import { Toaster } from '@/components/ui/sonner'
import { HookFormDialog } from '@/components/hooks-panel/HookFormDialog'
import { ProjectEnvironmentSection } from '@/components/projects/ProjectEnvironment'
import { ProjectInstructionsSection } from '@/components/projects/ProjectInstructions'
import { ProjectMemorySection } from '@/components/projects/ProjectMemory'
import { ProjectScheduleDialog } from '@/components/projects/ProjectSchedules'
import { parseAutomationsConfig } from '@/components/automations/types'
import { installAppHost, type AppHost } from '@/host'
import { AppShellProvider } from '@/context/AppShellContext'
import { ModalProvider } from '@/context/ModalContext'
import { ThemeProvider } from '@/context/ThemeContext'
import SteeringInfoPage from '@/pages/SteeringInfoPage'

type Any = Record<string, any>
const stored: Any = {
  instructions: 'Write tests.\n\nShort sentences.',
  environment: { variables: [{ name: 'REGION', value: 'eu' }], runCommand: 'bun run dev' },
  hook: { version: 1, name: 'Lint', enabled: true, trigger: 'manual', action: { type: 'agent', prompt: 'Look at the style.\n\nRepair it.' }, timeout: 60 },
  schedule: { id: 'a1', name: 'Report', cron: '0 9 * * *', timezone: 'UTC', actions: [{ type: 'prompt', prompt: 'Write the report.\n\nSend it.' }] },
  rule: { name: 'style', fileName: 'style.md', scope: 'workspace', path: '/x/style.md', inclusion: 'always', body: 'No slang.\n\nNo jokes.\n', updatedAt: 1 },
  notes: ['We ship on Fridays.\n\nAda signs it.', 'The shop closes at six.'],
}
/** What the page has heard of */
let heard: Any = { ...stored }
const listeners = new Set<() => void>()
const tell = () => { heard = { ...stored }; listeners.forEach(listener => listener()) }
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const refuse = () => { throw Object.assign(new Error('Nothing was saved.'), { code: 'CHANGED_MEANWHILE' }) }
const save = (name: string, now: unknown, basedOn: unknown, next: unknown) => {
  if (basedOn !== undefined && !sameSaved(now, basedOn)) refuse()
  stored[name] = next
  setTimeout(tell, 20)
}
const noteOf = (content: string) => ({ id: `id:${content}`, scope: 'project', type: 'note', title: '', content, writtenBy: 'user' })

Object.assign(window, {
  stored,
  tell,
  colleague: (name: string, value: unknown, isUnheard = false) => { stored[name] = value; if (!isUnheard) tell() },
  electronAPI: {
    updateProject: async (_: string, __: string, patch: Any, basedOn?: Any) => save('instructions', { details: stored.instructions }, basedOn, patch.details),
    saveProjectEnvironment: async (_: string, __: string, input: Any, basedOn?: Any) => save('environment', stored.environment, basedOn, input),
    saveHook: async (_: string, { hook, basedOn }: Any) => { save('hook', stored.hook, stored.hook ? basedOn : undefined, { version: 1, ...hook }); return { hook } },
    updateProjectSchedule: async ({ basedOn, id, ...task }: Any) => {
      const { name, cron, timezone, actions } = stored.schedule
      save('schedule', { name, cron, timezone, prompt: actions[0].prompt }, basedOn, { id, name: task.name, cron: task.cron, timezone: task.timezone, actions: [{ type: 'prompt', prompt: task.prompt }] })
      return { id }
    },
    createProjectSchedule: async (task: Any) => { save('schedule', null, undefined, { id: 'b2', name: task.name, cron: task.cron, actions: [{ type: 'prompt', prompt: task.prompt }] }); return { id: 'b2' } },
    getSteering: async () => heard.rule,
    saveSteering: async (_: string, __: null, ___: string, ____: string, input: Any, basedOn?: Any) => {
      const { name, inclusion, body, description } = stored.rule
      save('rule', { name, inclusion, body, description }, basedOn, { ...stored.rule, description: undefined, ...input, body: `${input.body.trim()}\n` })
      return stored.rule
    },
    createSteering: async (_: string, __: null, ___: string, input: Any) => { save('rule', null, undefined, { ...input, scope: 'workspace', path: '/x/style.md', updatedAt: 2 }); return stored.rule },
    onSteeringChanged: (told: (id: string) => void) => listen(() => told('w1')),
    getProjectMemory: async () => ({ settings: { mode: 'on' }, useAccountMemory: true, entries: stored.notes.map(noteOf) }),
    onProjectsChanged: (told: (id: string) => void) => listen(() => told('w1')),
    updateMemoryEntry: async (_: string, { id, content, putBack }: Any) => {
      const at = stored.notes.findIndex((note: string) => `id:${note}` === id)
      if (at < 0 && !putBack) return null
      stored.notes = putBack ? [...stored.notes, content] : stored.notes.map((note: string, i: number) => (i === at ? content : note))
      return noteOf(content)
    },
  },
})

const NEVER = { useOn: () => false, isOn: async () => false }
installAppHost({ capabilities: { kind: 'desktop', isMethodAvailable: () => true }, featureFlags: NEVER, filesPlatform: 'posix', api: (window as never as { electronAPI: never }).electronAPI } as unknown as AppHost)

const PROJECT = { id: 'p1', slug: 'shop', name: 'Shop' }
function Page() {
  const now = React.useSyncExternalStore(listen, () => heard)
  const [open, setOpen] = React.useState<string | null>(null)
  // As the page of a hook: an object of its own at each reading, also where nothing changed
  const hook = React.useMemo(() => now.hook && { id: 'lint', scope: 'project', filePath: '/x/hooks.json', hook: { ...now.hook } } as never, [now])
  const tasks = React.useMemo(() => parseAutomationsConfig({ automations: { SchedulerTick: now.schedule ? [now.schedule] : [] } }), [now])
  const [edited, setEdited] = React.useState<Any>({})
  const show = (name: string) => { setEdited({ hook, schedule: name === 'schedule' ? { mode: 'edit', task: tasks[0] } : null }); setOpen(name) }
  return (
    <>
      {['instructions', 'environment', 'hook', 'schedule', 'rule', 'notes'].map(name => <button key={name} type="button" id={`open-${name}`} onClick={() => show(name)}>{name}</button>)}
      <button type="button" id="open-none" onClick={() => setOpen(null)}>none</button>
      {open === 'instructions' && <ProjectInstructionsSection workspaceId="w1" projectSlug="shop" saved={now.instructions ?? ''} />}
      {open === 'environment' && <ProjectEnvironmentSection workspaceId="w1" project={{ config: { ...PROJECT, environment: now.environment } } as never} />}
      {open === 'rule' && <AppShellProvider value={{} as never}><SteeringInfoPage workspaceId="w1" scope="workspace" name="style" /></AppShellProvider>}
      {open === 'notes' && <ProjectMemorySection workspaceId="w1" projectId="p1" projectSlug="shop" projectName="Shop" />}
      <HookFormDialog open={open === 'hook'} onOpenChange={() => setOpen(null)} workspaceId="w1" hook={edited.hook} saved={hook ?? null} />
      <ProjectScheduleDialog form={open === 'schedule' ? edited.schedule : null} saved={tasks[0] ?? null} onClose={() => setOpen(null)} workspaceId="w1" projectId="p1" projectName="Shop" />
      <Toaster />
    </>
  )
}
await i18next.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
createRoot(document.getElementById('root')!).render(<ThemeProvider><ModalProvider><Page /></ModalProvider></ThemeProvider>)
