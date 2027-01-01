/** Both engines around a call while the chat is used from an editor (CLI-3). What the editor does with the texts is in files.test.ts. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts'
import { readFileBaseline } from '../../../review/file-baselines.ts'
import { getSessionPath } from '../../../sessions/storage.ts'
import type { BackendConfig } from '../../backend/types.ts'
import { ClaudeAgent } from '../../claude-agent.ts'
import { needsGuardedModeCheck, getGuardedModeCall } from '../../core/guarded-mode.ts'
import { runPreToolUseChecks, type PreToolUseInput } from '../../core/pre-tool-use.ts'
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts'
import { permissionsConfigCache } from '../../permissions-config.ts'
import type { PermissionMode } from '../../mode-types.ts'
import { PiAgent } from '../../pi-agent.ts'
import { mergeSessionScopedToolCallbacks, registerSessionScopedToolCallbacks, unregisterSessionScopedToolCallbacks } from '../../session-scoped-tool-callback-registry.ts'
import { EDITOR_TEXTS, EditorFiles, saveInEditor } from '../index.ts'
import { aged, MadeUpEditor } from './made-up-editor.ts'

const CHAT = 'chat-with-an-editor'
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR
let root = ''
let configDir = ''
let editor: MadeUpEditor
let isThere = true
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'editor-engines-')))
  configDir = mkdtempSync(join(tmpdir(), 'editor-config-'))
  mkdirSync(join(configDir, 'permissions'), { recursive: true })
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }))
  process.env.NEXGILE_CONFIG_DIR = configDir
  permissionsConfigCache.clear()
  addTrustedFolder(root)
  editor = new MadeUpEditor()
  const files = new EditorFiles(editor)
  isThere = true
  registerSessionScopedToolCallbacks(CHAT, {})
  mergeSessionScopedToolCallbacks(CHAT, { editorFilesFn: () => (isThere ? files : null) })
})
afterEach(() => {
  cleanupModeState(CHAT)
  unregisterSessionScopedToolCallbacks(CHAT)
  removeTrustedFolder(root)
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir
  permissionsConfigCache.clear()
  for (const folder of [root, configDir]) rmSync(folder, { recursive: true, force: true })
})
const at = (name: string) => join(root, name)

describe('the Claude engine', () => {
  const agent = () => {
    const one = Object.create(ClaudeAgent.prototype) as ClaudeAgent
    Object.assign(one, { config: { session: { id: CHAT, workingDirectory: root }, workspace: { rootPath: root } }, usageTracker: { getContextWindow: () => 200_000 }, runPostToolUseHooks: async () => null, fileSkillOfferFor: () => null })
    return one
  }
  const readOf = (name: string) => ({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: at(name) }, tool_use_id: 'read-1', tool_response: { type: 'text', file: { filePath: at(name), content: readFileSync(at(name), 'utf8'), numLines: 1, startLine: 1, totalLines: 1 } } }) as never

  it('reads the text that is not saved, with the way to save it', async () => {
    aged(at('a.ts'), 'saved')
    editor.type(at('a.ts'), 'typed')
    const answer = await agent().replaceToolOutput(readOf('a.ts'))
    expect(answer.hookSpecificOutput?.updatedToolOutput).toMatchObject({ file: { content: 'typed' } })
    expect(answer.hookSpecificOutput?.additionalContext).toContain('save_in_editor')
  })

  it('leaves the answer as it is where nothing is typed, no editor is there, or the tool is another one', async () => {
    aged(at('a.ts'), 'saved')
    editor.type(at('a.ts'))
    expect(await agent().replaceToolOutput(readOf('a.ts'))).toEqual({ continue: true })
    editor.type(at('a.ts'), 'typed')
    expect(await agent().replaceToolOutput({ ...(readOf('a.ts') as object), tool_name: 'Grep' } as never)).toEqual({ continue: true })
    isThere = false
    expect(await agent().replaceToolOutput(readOf('a.ts'))).toEqual({ continue: true })
  })

  it('tells the editor after the call, whether it worked or not', async () => {
    aged(at('a.ts'), 'saved')
    editor.isWatching = false
    editor.type(at('a.ts'))
    const files = new EditorFiles(editor)
    mergeSessionScopedToolCallbacks(CHAT, { editorFilesFn: () => files })
    for (const event of ['PostToolUse', 'PostToolUseFailure']) {
      await files.beforeChange(event, at('a.ts'))
      writeFileSync(at('a.ts'), event)
      await agent().agentPostToolUseHook({ hook_event_name: event, tool_name: 'Write', tool_input: { file_path: at('a.ts'), content: event }, tool_use_id: event, tool_response: '', error: 'no' } as never)
      expect(await editor.read(at('a.ts'))).toBe(event)
    }
  })
})

describe('the other engine', () => {
  const agent = () => {
    const one = new PiAgent({
      provider: 'pi', isHeadless: true,
      workspace: { id: 'ws-test', name: 'Test', rootPath: root },
      session: { id: CHAT, workspaceRootPath: root, createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: root },
    } as unknown as BackendConfig)
    const sent: Array<Record<string, unknown>> = []
    Object.assign(one, { send: (message: Record<string, unknown>) => { sent.push(message) }, emitAutomationEvent: async () => {} })
    const run = async (toolName: string, input: Record<string, unknown>, toolCallId = toolName) => {
      await (one as unknown as { handlePreToolUseRequest(request: object): Promise<void> }).handlePreToolUseRequest({ requestId: toolCallId, toolName, toolCallId, input })
      return sent.at(-1)!
    }
    const ran = (toolName: string, input: Record<string, unknown>, toolCallId = toolName) =>
      (one as unknown as { handlePostToolUseRequest(request: object): Promise<void> }).handlePostToolUseRequest({ requestId: toolCallId, toolName, toolCallId, input, output: '', isError: false })
    return { run, ran }
  }

  it('reads a copy of the text that is not saved, which nobody else can open', async () => {
    initializeModeState(CHAT, 'allow-all')
    aged(at('a.ts'), 'saved')
    editor.type(at('a.ts'), 'typed')
    const answer = await agent().run('Read', { file_path: at('a.ts') })
    const copy = (answer.input as { file_path: string }).file_path
    expect(answer.action).toBe('modify')
    expect(answer.hookContext).toContain('not saved yet')
    expect(answer.hookContext).not.toContain('save_in_editor')
    expect(copy.startsWith(join(getSessionPath(root, CHAT), EDITOR_TEXTS))).toBe(true)
    expect(copy.endsWith('/a.ts')).toBe(true)
    expect(readFileSync(copy, 'utf8')).toBe('typed')
    if (process.platform !== 'win32') expect(statSync(copy).mode & 0o777).toBe(0o600)
    expect(readFileSync(at('a.ts'), 'utf8')).toBe('saved')
  })

  it('has the typed text on the disk before an edit, which is no change of the agent, and shows the edit after it', async () => {
    initializeModeState(CHAT, 'allow-all')
    aged(at('a.ts'), 'saved')
    editor.isWatching = false
    editor.type(at('a.ts'), 'typed')
    const { run, ran } = agent()
    const input = { file_path: at('a.ts'), old_string: 'typed', new_string: 'changed' }
    expect(await run('Edit', input)).toMatchObject({ action: 'allow', postToolHooks: true })
    expect(readFileSync(at('a.ts'), 'utf8')).toBe('typed')
    expect(await readFileBaseline(getSessionPath(root, CHAT), 'Edit')).toMatchObject({ content: 'typed' })
    writeFileSync(at('a.ts'), 'changed')
    await ran('Edit', input)
    expect(await editor.read(at('a.ts'))).toBe('changed')
  })

  it('does not run an edit before the person allowed it, and refuses it where the text cannot be saved', async () => {
    initializeModeState(CHAT, 'safe')
    aged(at('a.ts'), 'saved')
    editor.type(at('a.ts'), 'typed')
    const input = { file_path: at('a.ts'), old_string: 'typed', new_string: 'changed' }
    expect(await agent().run('Edit', input)).toMatchObject({ action: 'block' })
    expect(readFileSync(at('a.ts'), 'utf8')).toBe('saved')
    cleanupModeState(CHAT)
    initializeModeState(CHAT, 'allow-all')
    editor.refuses = 'locked'
    expect(await agent().run('Edit', input)).toMatchObject({ action: 'block', reason: expect.stringContaining('locked') })
    expect(readFileSync(at('a.ts'), 'utf8')).toBe('saved')
  })

  it('asks for nothing after a call when no editor is there', async () => {
    initializeModeState(CHAT, 'allow-all')
    isThere = false
    aged(at('a.ts'), 'saved')
    editor.type(at('a.ts'), 'typed')
    const answer = await agent().run('Read', { file_path: at('a.ts') })
    expect(answer).toMatchObject({ action: 'allow' })
    expect((await agent().run('Edit', { file_path: at('a.ts'), old_string: 'saved', new_string: 'x' })).postToolHooks).toBeUndefined()
    expect(existsSync(join(getSessionPath(root, CHAT), EDITOR_TEXTS))).toBe(false)
  })
})

describe('the tool that saves a file in the editor', () => {
  const check = (mode: PermissionMode, path: string) => {
    cleanupModeState(CHAT)
    initializeModeState(CHAT, mode)
    const call = {
      toolName: 'mcp__session__save_in_editor', input: { path }, sessionId: CHAT, permissionMode: mode, workspaceRootPath: configDir, workspaceId: 'ws', workingDirectory: root,
      activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false,
      permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (command: string) => command, isDomainWhitelisted: () => false },
    } as unknown as PreToolUseInput
    return { call, result: runPreToolUseChecks(call) }
  }

  it('is allowed, asked about and refused as an edit of that file is', () => {
    aged(at('a.ts'), 'saved')
    expect(check('safe', at('a.ts')).result.type).toBe('block')
    expect(check('ask', at('a.ts')).result).toMatchObject({ type: 'prompt', promptType: 'file_write', description: `Save in the editor: ${at('a.ts')}` })
    expect(check('accept-edits', at('a.ts')).result.type).toBe('allow')
    expect(check('allow-all', at('a.ts')).result.type).toBe('allow')
    // A file that decides what the agent may do is the person's in every mode
    mkdirSync(at('.git'))
    expect(check('accept-edits', at('.git/config')).result.type).not.toBe('allow')
  })

  it('goes to the check of auto mode where an edit does', () => {
    const inside = check('guarded', at('a.ts'))
    expect(needsGuardedModeCheck(inside.result, inside.call)).toBe(true)
    expect(getGuardedModeCall(inside.call.toolName, inside.call.input, inside.call)).toBeNull()
    const outside = check('guarded', '/somewhere/else.ts')
    expect(getGuardedModeCall(outside.call.toolName, outside.call.input, outside.call)).toMatchObject({ toolName: 'mcp__session__save_in_editor', alwaysAsk: 'outside_workspace', command: '/somewhere/else.ts' })
  })

  it('says what happened', async () => {
    aged(at('a.ts'), 'saved')
    editor.type(at('a.ts'), 'typed')
    expect(await saveInEditor(CHAT, 'a.ts', root)).toContain('a.ts is saved')
    expect(readFileSync(at('a.ts'), 'utf8')).toBe('typed')
    expect(await saveInEditor(CHAT, at('a.ts'), root)).toContain('nothing that is not saved')
    await expect(saveInEditor(CHAT, '', root)).rejects.toThrow('whole path')
    editor.type(at('a.ts'), 'more')
    editor.refuses = 'locked'
    await expect(saveInEditor(CHAT, at('a.ts'), root)).rejects.toThrow('locked')
    isThere = false
    expect(await saveInEditor(CHAT, at('a.ts'), root)).toContain('No editor')
  })
})
