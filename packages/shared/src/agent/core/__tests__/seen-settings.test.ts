/** An agent's `Write` does not take away what somebody added on the app's pages since the agent read the file (found with #2305: a new scheduled task was gone without a word). */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrerequisiteManager } from '../prerequisite-manager.ts'
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts'
import { SeenSettings } from '../seen-settings.ts'

let root = ''
let file = ''
let manager: PrerequisiteManager

const task = (name: string, id?: string) => ({ ...(id && { id }), name, actions: [{ type: 'prompt', prompt: 'Look at it.' }] })
const config = (...tasks: unknown[]): string => JSON.stringify({ version: 2, automations: { SchedulerTick: tasks } }, null, 2)
const MINE = config(task('Look at bugs'))
const THEIRS = config(task('Broken build', 'a1b2c3'))
const BOTH = config(task('Broken build', 'a1b2c3'), task('Look at bugs'))

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'seen-settings-')))
  file = join(root, 'automations.json')
  manager = new PrerequisiteManager({ workspaceRootPath: root, settings: new SeenSettings(root) })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** One call through the whole pipeline, as an agent's engine makes it. Null: it may run. */
function call(toolName: string, input: Record<string, unknown>): string | null {
  const result = runPreToolUseChecks({
    toolName, input, sessionId: 'seen-settings', permissionMode: 'allow-all', workspaceRootPath: root, workspaceId: 'w', workingDirectory: root,
    activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false, prerequisiteManager: manager,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (command: string) => command.split(/\s+/)[0] ?? command, isDomainWhitelisted: () => false },
  } as unknown as PreToolUseInput)
  return result.type === 'block' ? result.reason : null
}
const read = (path = file) => manager.trackReadTool({ file_path: path })
/** A write that may run is done. */
function write(content: string, path = file): string | null {
  const refused = call('Write', { file_path: path, content })
  if (refused === null) writeFileSync(path, content)
  return refused
}

describe('the list of automations', () => {
  test('a task that came while the agent wrote its own stays, and the agent hears what to do', () => {
    // it looked, and there was no such file
    expect(call('Bash', { command: `cat ${file}` })).toBeNull()
    writeFileSync(file, THEIRS)
    const refused = write(MINE)
    expect(refused).toContain('not as you last read it')
    expect(refused).toContain(file)
    expect(readFileSync(file, 'utf8')).toBe(THEIRS)
    // it reads again, and keeps both
    read()
    expect(write(BOTH)).toBeNull()
  })

  test('one that changed after the agent had read it is no different; one that did not is written', () => {
    writeFileSync(file, MINE)
    read()
    writeFileSync(file, BOTH)
    expect(write(config())).toContain('not as you last read it')
    expect(call('Bash', { command: `cat ${file}` })).toBeNull()
    expect(write(config())).toBeNull()
  })

  test('a file that nobody made yet, and one that the agent itself wrote a moment ago, need no look', () => {
    expect(write(MINE)).toBeNull()
    expect(write(BOTH)).toBeNull()
    // the app gave the new entry its id: what stands there now is not what the agent wrote
    writeFileSync(file, config(task('Broken build', 'a1b2c3'), task('Look at bugs', 'd4e5f6')))
    expect(write(MINE)).toContain('not as you last read it')
  })

  test('an edit changes its own lines and is never held up; what it leaves is known, what came beside it is not', () => {
    writeFileSync(file, THEIRS)
    const edit = { file_path: file, old_string: 'Broken build', new_string: 'Broken $& build' }
    expect(call('Edit', edit)).toBeNull()
    read()
    expect(call('Edit', edit)).toBeNull()
    writeFileSync(file, THEIRS.replace('Broken build', () => 'Broken $& build'))
    expect(write(BOTH)).toBeNull()
    expect(call('Edit', { file_path: file, old_string: 'Look at bugs', new_string: 'Look at all bugs' })).toBeNull()
    writeFileSync(file, config(task('Somebody else', 'ffffff')))
    expect(write(MINE)).toContain('not as you last read it')
  })

  test('a command that puts a new file in its place is asked the same; one that only reads it, or writes elsewhere, is not', () => {
    writeFileSync(file, THEIRS)
    expect(call('Bash', { command: `cat > ${file} <<'EOF'\n${MINE}\nEOF` })).toContain('not as you last read it')
    expect(call('Bash', { command: `echo '{}' > automations.json` })).toContain('not as you last read it')
    expect(call('Bash', { command: `jq . automations.json > ${join(root, 'copy.json')}` })).toBeNull()
    read()
    expect(call('Bash', { command: `cat > ${file} <<'EOF'\n${BOTH}\nEOF` })).toBeNull()
  })

  test('after the chat was made shorter the agent has to read again, and through a link it is the same file', () => {
    writeFileSync(file, THEIRS)
    const link = join(root, 'link')
    symlinkSync(root, link)
    read(join(link, 'automations.json'))
    expect(write(BOTH)).toBeNull()
    manager.resetReadState()
    expect(write(MINE)).toContain('not as you last read it')
  })
})

test('the labels, the statuses, the permissions, the MCP servers and the hooks are kept in the same way; other files are not looked at', () => {
  for (const name of ['labels/config.json', 'statuses/config.json', 'permissions.json', 'mcp.json', 'project/.nexgile/mcp.json', 'project/.nexgile/hooks.json']) {
    const path = join(root, name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '{"version":1}')
    expect(new SeenSettings(root).refusal('Write', { file_path: path, content: '{}' })).toContain('not as you last read it')
  }
  const other = join(root, 'notes.json')
  writeFileSync(other, '{}')
  expect(write('[]', other)).toBeNull()
  expect(new SeenSettings(root).refusal('Read', { file_path: file })).toBeNull()
})
