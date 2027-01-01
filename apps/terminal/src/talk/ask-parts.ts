/** Asks the person in a chat about what the folder brings, and shows it again when they ask for it (`/trust`). */
import { clean, wrap, type Line } from '../screen/text'
import type { Option } from './dialog'
import { allow, allowVariables, count, folderState, partLines, partsWords, refuse, signature, variablesWaiting, type Parts } from './folder-parts'
import type { Talk } from './talk'

const QUIET = { tone: 'quiet' } as const
const WARN = { tone: 'warn', bold: true } as const

const read = (talk: Talk) => folderState(talk.options.engine, talk.workspaceId, talk.folder, talk.chat?.id)

/** What waits, or null. Each state of it is told once, so that a "not now" is an answer. */
export async function partsToTell(talk: Talk, known: string): Promise<{ parts: Parts; signature: string } | null> {
  const { waiting } = await read(talk)
  const now = signature(waiting)
  return count(waiting) && now !== known ? { parts: waiting, signature: now } : null
}

/** Shows what waits and takes the answer. Resolves when the person has answered. */
export function askParts(talk: Talk, parts: Parts): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  const end = () => { talk.show(null); resolve() }
  const decide = (chosen: Parts) => async () => {
    // Allowed is what was read: a file that was changed meanwhile is shown again
    const { waiting } = await read(talk)
    if (signature(waiting) !== signature(parts)) {
      talk.show(null)
      talk.say('This was changed while you read it. Look again.', 'warn')
      if (count(waiting)) await askParts(talk, waiting)
      return resolve()
    }
    await allow(talk.api, talk.workspaceId, chosen)
    const names = await variablesWaiting(talk.api, chosen.servers)
    if (names.length) await askVariables(talk, names)
    talk.say(`${partsWords(chosen)} of this folder ${count(chosen) === 1 ? 'runs' : 'run'} from now on. /trust takes that back.`, 'good')
    end()
  }
  const { hooks, servers, skills } = parts
  const hasBoth = hooks.length > 0 && servers.length + skills.length > 0
  const them = count(parts) === 1 ? 'it' : 'them'
  talk.show({
    id: 'folder-parts',
    isFromWork: true,
    body: (cells) => [
      ...wrap([{ text: `This folder brings ${partsWords(parts)}. ${count(parts) === 1 ? 'It runs' : 'They run'} on your computer when you say yes.`, style: WARN }], cells),
      ...partLines(parts, cells),
    ],
    options: [
      { label: `Yes, let ${them} run`, means: 'always', run: decide(parts) },
      ...(hasBoth ? [
        { label: 'Only the hooks', means: 'always' as const, run: decide({ ...parts, servers: [], skills: [] }) },
        { label: 'Only the sources', means: 'always' as const, run: decide({ ...parts, hooks: [] }) },
      ] : []),
      { label: 'Not now', detail: `work without ${them}; /trust asks again`, means: 'no', run: end },
      { label: 'No, and do not ask again', means: 'no', run: async () => { await refuse(talk.api, talk.workspaceId, parts); end() } },
    ],
    cancel: end,
  })
  return promise
}

function askVariables(talk: Talk, names: string[]): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  const it = names.length === 1 ? 'it' : 'them'
  talk.show({
    id: 'folder-variables',
    isFromWork: true,
    body: (cells) => wrap([{ text: `May the sources of this folder read ${names.map(clean).join(', ')} of your computer?`, style: WARN }, { text: ` Without ${it} the place stays empty, and a sign-in may fail.`, style: QUIET }], cells),
    options: [
      { label: `Yes, give them ${it}`, means: 'always', run: async () => { await allowVariables(talk.api, names); resolve() } },
      { label: 'No', means: 'no', run: () => resolve() },
    ],
    cancel: () => resolve(),
  })
  return promise
}

/** `/trust` */
export async function showTrust(talk: Talk): Promise<void> {
  const isNew = !talk.isTrusted
  if (isNew) await talk.askTrust()
  if (!talk.isTrusted) return
  const { all, waiting } = await read(talk)
  if (count(waiting)) return askParts(talk, waiting)
  if (isNew) return talk.say('You trust this folder now.', 'good')
  const root = all.hooks.projectRoot
  const serversRoot = all.servers?.projectRoot ?? root
  const parts = (hooks: Parts['hooks'], servers: Parts['servers']): Parts => ({ root, serversRoot, hooks, servers, skills: [] })
  const { never } = all.hooks
  const hooks = all.hooks.hooks.filter((one) => one.enabled)
  const servers = all.servers?.servers.filter((one) => !one.disabled) ?? []
  const areServersOn = all.servers?.status === 'approved'
  const on = parts(all.areHooksOn && !never ? hooks : [], areServersOn ? servers : [])
  const off = parts(all.areHooksOn && never ? hooks : [], areServersOn ? [] : servers)
  const turnedOff = all.areHooksOn ? 0 : hooks.length
  const section = (title: string, some: Parts, cells: number): Line[] => (count(some) ? [...wrap([{ text: title, style: { bold: true } }], cells), ...partLines(some, cells)] : [])
  const done = (what: () => unknown) => async () => { talk.show(null); await what() }
  const options: Option[] = [
    { label: 'Leave it as it is', run: () => talk.show(null) },
    ...(count(off) ? [{ label: `Let ${partsWords(off)} run after all`, run: done(async () => {
      // "Never" is taken back first, and with it every yes to a hook: all of them are asked about again
      if (off.hooks.length) await talk.api.revokeHookApprovals(talk.workspaceId, root)
      const now = (await read(talk)).waiting
      return askParts(talk, count(now) ? now : off)
    }) }] : []),
    ...(count(on) ? [{ label: `Take back the yes to ${partsWords(on)}`, run: done(async () => {
      if (on.hooks.length) await talk.api.revokeHookApprovals(talk.workspaceId, root)
      if (on.servers.length) await talk.api.decideProjectMcp(talk.workspaceId, serversRoot, 'disable')
      await talk.knowParts()
      talk.say('They do not run any more.')
    }) }] : []),
    { label: 'Do not trust this folder any more', run: done(() => talk.distrust()) },
  ]
  talk.show({
    id: 'folder',
    body: (cells) => [
      ...wrap([{ text: 'You trust this folder.', style: { bold: true } }, { text: count(on) + count(off) + turnedOff ? '' : ' It brings no hooks and no sources of its own.', style: QUIET }], cells),
      ...section('These run:', on, cells),
      ...section('These do not run, because you said no:', off, cells),
      ...(turnedOff ? wrap([{ text: `Its ${turnedOff} ${turnedOff === 1 ? 'hook does' : 'hooks do'} not run: hooks are off in the settings, or by a rule of your organisation.`, style: QUIET }], cells) : []),
    ],
    options,
    cancel: () => talk.show(null),
  })
}
