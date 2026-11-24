/**
 * `/computer-use <task>`: computer use on for one chat only (Settings stay off), the command's
 * message, and that nothing but the person can run it.
 */
import { beforeAll, describe, expect, it } from 'bun:test'
import { ensureConfigDir } from '../../config/storage/config-file.ts'
import {
  allowComputerUseForSession,
  forgetComputerUseForSession,
  getComputerUseSettings,
  getComputerUseSettingsForSession,
  isComputerUseAllowedForSession,
  isComputerUseOffered,
  setComputerUseUnavailableReason,
} from '../settings.ts'
import { getSessionToolProxyDefs } from '../../agent/backend/pi/session-tool-defs.ts'
import {
  COMPUTER_USE_COMMAND_PROMPT,
  PROMPT_SLASH_COMMANDS,
  buildPromptCommandMessage,
  computerUseLaunchHint,
  computerUseSetupBlock,
  isReservedSlashCommandName,
  parseComputerUseCommandArgs,
  resolveBuiltinSlashCommand,
} from '../../slash-commands/index.ts'
import { BUILTIN_SLASH_COMMAND_NAMES } from '../../slash-commands/editor-commands.ts'

const TOOL = 'mcp__session__computer_use'
const hasTool = (sessionId?: string) => getSessionToolProxyDefs(undefined, sessionId).some(def => def.name === TOOL)

describe('computer use for one chat (/computer-use)', () => {
  // The tool list reads the app's config defaults
  beforeAll(() => ensureConfigDir())

  it('is off by default, and Settings stay off when a chat turns it on', async () => {
    setComputerUseUnavailableReason(null)
    expect(getComputerUseSettings().enabled).toBe(false)
    expect(isComputerUseOffered()).toBe(false)
    expect(isComputerUseOffered('cu-chat-a')).toBe(false)

    await allowComputerUseForSession('cu-chat-a')
    expect(isComputerUseAllowedForSession('cu-chat-a')).toBe(true)
    expect(isComputerUseOffered('cu-chat-a')).toBe(true)
    // Only that chat: another chat, and the Settings switch, are unchanged
    expect(isComputerUseOffered('cu-chat-b')).toBe(false)
    expect(isComputerUseOffered()).toBe(false)
    expect(getComputerUseSettings().enabled).toBe(false)
    // The controller of that chat sees it on; another chat's does not
    expect(getComputerUseSettingsForSession('cu-chat-a').enabled).toBe(true)
    expect(getComputerUseSettingsForSession('cu-chat-b').enabled).toBe(false)

    await forgetComputerUseForSession('cu-chat-a')
    expect(isComputerUseOffered('cu-chat-a')).toBe(false)
    expect(getComputerUseSettingsForSession('cu-chat-a').enabled).toBe(false)
  })

  it("offers the tool in that chat's tool list (Pi) and nowhere else", async () => {
    setComputerUseUnavailableReason(null)
    expect(hasTool('cu-chat-c')).toBe(false)
    await allowComputerUseForSession('cu-chat-c')
    expect(hasTool('cu-chat-c')).toBe(true)
    expect(hasTool('cu-chat-d')).toBe(false)
    expect(hasTool()).toBe(false)
    await forgetComputerUseForSession('cu-chat-c')
    expect(hasTool('cu-chat-c')).toBe(false)
  })

  it('is not offered where the desktop app said computer use cannot work', async () => {
    await allowComputerUseForSession('cu-chat-e')
    setComputerUseUnavailableReason('xdotool is missing')
    expect(isComputerUseOffered('cu-chat-e')).toBe(false)
    setComputerUseUnavailableReason(null)
    expect(isComputerUseOffered('cu-chat-e')).toBe(true)
    await forgetComputerUseForSession('cu-chat-e')
  })
})

describe('the /computer-use command', () => {
  it('is a built-in prompt command the person runs with a task, or off', () => {
    expect(PROMPT_SLASH_COMMANDS.find(c => c.id === 'computer-use')).toMatchObject({ argumentHint: '<task> | off' })
    expect(resolveBuiltinSlashCommand('/computer-use open Calculator and add 2 and 3', [])).toEqual({ kind: 'prompt', command: 'computer-use', args: 'open Calculator and add 2 and 3' })
    expect(parseComputerUseCommandArgs('open Calculator')).toEqual({ off: false, task: 'open Calculator' })
    expect(parseComputerUseCommandArgs(' OFF ')).toEqual({ off: true, task: '' })
    expect(parseComputerUseCommandArgs('')).toEqual({ off: false, task: '' })
    // "off" only as the whole argument: a task that starts with it is a task
    expect(parseComputerUseCommandArgs('off the lights in the Home app')).toEqual({ off: false, task: 'off the lights in the Home app' })
  })

  it('cannot be shadowed by a file, skill or steering file, nor run by the agent', () => {
    expect(isReservedSlashCommandName('computer-use')).toBe(true)
    expect(resolveBuiltinSlashCommand('/computer-use x', ['computer-use'])?.kind).toBe('prompt')
    // run_slash_command refuses the BUILTIN names: "only the user can run it from the composer"
    expect(BUILTIN_SLASH_COMMAND_NAMES).toContain('computer-use')
  })

  it('gives the model the typed command, the instructions, the task and the setup', () => {
    const setup = computerUseSetupBlock({ platform: 'win32', mode: 'background', onInSettings: false })
    const message = buildPromptCommandMessage('computer-use', 'open Calculator and add 2 and 3', { projectSkillsDir: null, globalSkillsDir: '/g' }, [setup])
    expect(message).toStartWith('/computer-use open Calculator and add 2 and 3\n\n<command name="computer-use">\nDescription: Do a task in the desktop apps on this computer by screen')
    // The task follows the instructions inside the block
    expect(message).toContain(`${COMPUTER_USE_COMMAND_PROMPT}\n\nopen Calculator and add 2 and 3\n</command>`)
    expect(message).toContain('"list_apps"')
    expect(message).toContain('Do not do the task another way')
    // The setup block comes after the host notes (the instructions only mention its name)
    expect(message.indexOf('</host_notes>')).toBeLessThan(message.indexOf('<computer_use_setup>\n'))
    expect(message).toContain('on for this chat only')
    expect(message).toContain('Start-Process calc')
  })

  it('says how this computer starts an app and what the mode means', () => {
    expect(computerUseLaunchHint('darwin')).toContain('open -a')
    expect(computerUseLaunchHint('linux')).toContain('nohup')
    const full = computerUseSetupBlock({ platform: 'darwin', mode: 'full', onInSettings: true })
    expect(full).toContain('on in Settings > App > Computer use')
    expect(full).toContain('Full control')
    expect(full).not.toContain('Explore')
    expect(computerUseSetupBlock({ platform: 'linux', mode: 'background', onInSettings: false, readOnly: true })).toContain('blocks clicking and typing')
  })
})
