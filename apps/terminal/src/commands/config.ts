/** `nexgile config`: the settings that the program and the desktop app share, to look at and to change. */
import { PERMISSION_MODE_PICKER_ORDER } from '@nexgile/shared/agent/mode-types'
import { THINKING_LEVEL_IDS } from '@nexgile/shared/agent/thinking-levels'
import { MODE_NAMES, UsageError } from '../args'
import { choicesOf, findModel, usable } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { pad, wrap, type Line } from '../screen/text'
import { count, partsText, trustAsItIs } from '../talk/folder-parts'
import { t } from '../words'

/** How the command names a mode: the first of its names. */
const modeName = (mode: string): string => Object.entries(MODE_NAMES).find(([, one]) => one === mode)?.[0] ?? mode

const yes = (name: string, value: string): boolean => {
  if (/^(yes|on|true)$/i.test(value)) return true
  if (/^(no|off|false)$/i.test(value)) return false
  throw new UsageError(`${name} is yes or no, not "${value}".`)
}

export const SETTINGS = ['model', 'mode', 'effort', 'trust', 'sandbox'] as const

export async function config(here: Here, [name, ...rest]: string[], isJson: boolean, output: Output): Promise<ExitCode> {
  const value = rest.join(' ').trim()
  if (name !== undefined && !SETTINGS.some((one) => one === name)) throw new UsageError(`There is no setting ${name}. There are: ${SETTINGS.join(', ')}.`)
  const { engine, folder } = here
  const { api } = engine
  await engine.open()
  const workspace = await here.workspaceId()
  await engine.useWorkspace(workspace)
  if (name && value) {
    const more = await change(here, workspace, name as (typeof SETTINGS)[number], value)
    output.note(`${name}: ${value}`)
    if (more) output.note(more)
    return EXIT.done
  }
  const [connections, settings, level, isTrusted, sandbox] = await Promise.all([api.listLlmConnectionsWithStatus(), api.getWorkspaceSettings(workspace), api.getDefaultThinkingLevel(), api.isFolderTrusted(folder), api.getSandboxStatus().catch(() => null)])
  const standard = usable(connections).find((one) => one.slug === settings?.defaultLlmConnection) ?? usable(connections).find((one) => one.isDefault) ?? usable(connections)[0]
  const values = {
    model: settings?.model ?? standard?.defaultModel ?? null,
    mode: modeName(settings?.permissionMode ?? 'guarded'),
    effort: settings?.thinkingLevel ?? level,
    trust: isTrusted ? 'yes' : 'no',
    sandbox: sandbox === null ? null : sandbox.enabled ? 'on' : 'off',
  }
  if (name) {
    const one = values[name as keyof typeof values]
    output.out(isJson ? JSON.stringify(one) : one ?? '')
    return EXIT.done
  }
  const providers = connections.map((one) => ({ name: one.name, id: one.slug, ready: one.isAuthenticated, models: choicesOf([{ ...one, isAuthenticated: true }]).map((choice) => choice.model) }))
  if (isJson) {
    output.out(JSON.stringify({ ...values, files: here.configDir, folder, providers }))
    return EXIT.done
  }
  const row = (left: string, words: Line): Line[] => wrap(words, output.cells, pad([{ text: left, style: { tone: 'accent' } }], 10), [{ text: ' '.repeat(10) }])
  output.lines([
    ...row('model', [{ text: values.model ?? 'none is set up: nexgile login' }]),
    ...row('mode', [{ text: values.mode }, { text: `  ${t(`mode.${MODE_NAMES[values.mode] ?? 'guarded'}`)}; there are ${PERMISSION_MODE_PICKER_ORDER.map(modeName).join(', ')}`, style: { tone: 'quiet' } }]),
    ...row('effort', [{ text: values.effort }, { text: `  there are ${THINKING_LEVEL_IDS.join(', ')}`, style: { tone: 'quiet' } }]),
    ...row('trust', [{ text: values.trust }, { text: `  ${folder}`, style: { tone: 'quiet' } }]),
    ...(values.sandbox === null ? [] : row('sandbox', [{ text: values.sandbox }, ...(sandbox?.enabled && !sandbox.active ? [{ text: `  does not work here: ${sandbox.reason ?? ''}`, style: { tone: 'warn' as const } }] : [])])),
    ...row('files', [{ text: here.configDir }]),
    [],
    ...providers.flatMap((one) => wrap([{ text: one.name, style: { bold: true } }, { text: one.ready ? '' : '  needs a key or a sign-in', style: { tone: 'warn' } }, { text: `  ${one.models.join(', ')}`, style: { tone: 'quiet' } }], output.cells, [], [{ text: '  ' }])),
    ...(providers.length ? [[]] : []),
    [{ text: 'nexgile config <name> <value> changes one of the first five. They are those of the desktop app.', style: { tone: 'quiet' } }],
  ])
  return EXIT.done
}

/** Changes it. Answers what else the person should know. */
async function change({ engine, folder }: Here, workspace: string, name: (typeof SETTINGS)[number], value: string): Promise<string | void> {
  const { api } = engine
  switch (name) {
    case 'model': {
      const { found, near } = findModel(choicesOf(await api.listLlmConnectionsWithStatus()), value)
      if (!found) throw new UsageError(near.length ? `Several models fit "${value}": ${near.slice(0, 8).map((one) => `${one.connection}/${one.model}`).join(', ')}.` : `No model here is called "${value}".`)
      await api.setWorkspaceDefaultLlmConnection(workspace, found.connection)
      await api.updateWorkspaceSetting(workspace, 'model', found.model)
      return
    }
    case 'mode': {
      const mode = MODE_NAMES[value.toLowerCase()]
      if (!mode) throw new UsageError(`There is no mode "${value}". There are: ${PERMISSION_MODE_PICKER_ORDER.map(modeName).join(', ')}.`)
      return api.updateWorkspaceSetting(workspace, 'permissionMode', mode)
    }
    case 'effort': {
      const level = THINKING_LEVEL_IDS.find((one) => one === value.toLowerCase())
      if (!level) throw new UsageError(`There is no effort "${value}". There are: ${THINKING_LEVEL_IDS.join(', ')}.`)
      return api.updateWorkspaceSetting(workspace, 'thinkingLevel', level)
    }
    case 'trust': {
      if (yes('trust', value)) {
        const allowed = await trustAsItIs(engine, workspace, folder)
        return count(allowed) ? `These run now:\n${partsText(allowed)}` : undefined
      }
      const answer = await api.removeTrustedFolder(folder)
      if (!answer.success) throw new Error(answer.error ?? 'The trust could not be taken away.')
      if (await api.isFolderTrusted(folder)) throw new Error('This folder is still trusted, because a folder above it is.')
      return
    }
    case 'sandbox':
      if (!await api.setSandboxSettings({ enabled: yes('sandbox', value) })) throw new Error('There is no sandbox on this system.')
  }
}
