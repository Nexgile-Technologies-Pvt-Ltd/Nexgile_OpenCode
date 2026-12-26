/**
 * The guides an agent reads before it writes an automation, a label, a status, a source or a rule said that the file
 * is in `~/.nexgile-opencode/workspaces/{id}/`. A workspace the app makes keeps its data in `.nexgile` below that, so
 * an agent that followed the guide wrote a file nothing reads, or looked for the right place in 25 steps (#1120, E11).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionPlansPath } from '../../sessions/storage.ts'
import { resolveWorkspaceRoot } from '../storage.ts'

const DOCS = join(import.meta.dir, '..', '..', '..', '..', 'agent-resources', 'resources', 'docs')
const guides = readdirSync(DOCS).filter(name => name.endsWith('.md')).map(name => ({ name, text: readFileSync(join(DOCS, name), 'utf8') }))

describe('the workspace folder in the guides', () => {
  it('no guide names a file of a workspace without its `.nexgile`, or with an id the agent does not know', () => {
    const wrong = guides.flatMap(({ name, text }) =>
      [...text.matchAll(/~\/\.nexgile-opencode\/workspaces\/[{<][^/`\s]+[}>](?!\/\.nexgile)[^`\s]*/g)].map(match => `${name}: ${match[0]}`))
    expect(wrong).toEqual([])
  })

  it('a guide that says {workspace folder} says where that is', () => {
    const users = guides.filter(({ text }) => text.includes('{workspace folder}'))
    expect(users.map(({ name }) => name)).toEqual(expect.arrayContaining(['automations.md', 'labels.md', 'permissions.md', 'sources.md', 'statuses.md', 'themes.md']))
    for (const { name, text } of users) {
      expect({ name, said: /`plansFolderPath`[\s\S]{0,60}before `\/sessions\/`/.test(text) }).toEqual({ name, said: true })
    }
  })

  it('what they say is so: the part of plansFolderPath before /sessions/ is the folder a new workspace gets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-folder-'))
    try {
      const root = resolveWorkspaceRoot(join(dir, 'my-workspace 工作区'))
      const folder = getSessionPlansPath(root, '261226-vast-cascade').replaceAll('\\', '/').split('/sessions/')[0]!
      expect(folder).toBe(join(dir, 'my-workspace 工作区', '.nexgile').replaceAll('\\', '/'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
