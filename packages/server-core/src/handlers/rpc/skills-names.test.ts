/** The calls about one skill take its name, and no way to another folder of the computer. */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceSkillsPath } from '@nexgile/shared/workspaces'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSkillsHandlers } from './skills'

const config = join(CONFIG_DIR, 'config.json')
const saved = existsSync(config) ? readFileSync(config, 'utf8') : null
const root = mkdtempSync(join(tmpdir(), 'skills-names-'))

beforeAll(() => {
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(config, JSON.stringify({ workspaces: [{ id: 'ws-names', name: 'Names', slug: 'names', rootPath: join(root, 'ws'), createdAt: 1 }], activeWorkspaceId: 'ws-names' }))
  mkdirSync(join(getWorkspaceSkillsPath(join(root, 'ws')), 'own'), { recursive: true })
  writeFileSync(join(getWorkspaceSkillsPath(join(root, 'ws')), 'own', 'SKILL.md'), '---\nname: own\ndescription: Own\n---\nOwn.\n')
  mkdirSync(join(root, 'elsewhere'))
  writeFileSync(join(root, 'elsewhere', 'private.txt'), 'private')
})
afterAll(() => {
  if (saved === null) rmSync(config, { force: true })
  else writeFileSync(config, saved)
  rmSync(root, { recursive: true, force: true })
})

it('lists and opens the files of a skill by its name only', async () => {
  const handlers = new Map<string, (ctx: unknown, workspaceId: string, name: unknown) => Promise<unknown>>()
  const opened: string[] = []
  registerSkillsHandlers(
    { handle: (channel: string, handler: never) => { handlers.set(channel, handler) }, push: () => {} } as unknown as RpcServer,
    { platform: { logger: { info() {}, warn() {}, error() {}, debug() {} }, openPath: async (path: string) => { opened.push(path) }, showItemInFolder: async (path: string) => { opened.push(path) } } } as unknown as HandlerDeps,
  )
  const ask = (channel: string, name: unknown) => handlers.get(channel)!(null, 'ws-names', name)
  const way = relative(getWorkspaceSkillsPath(join(root, 'ws')), join(root, 'elsewhere'))
  expect(JSON.stringify(await ask(RPC_CHANNELS.skills.GET_FILES, 'own'))).toContain('SKILL.md')
  for (const name of [way, join(root, 'elsewhere'), '..', '.', '', null, 7]) {
    expect(await ask(RPC_CHANNELS.skills.GET_FILES, name)).toEqual([])
    for (const channel of [RPC_CHANNELS.skills.OPEN_EDITOR, RPC_CHANNELS.skills.OPEN_FINDER]) await expect(ask(channel, name)).rejects.toThrow('Invalid skill')
  }
  expect(opened).toEqual([])
  await ask(RPC_CHANNELS.skills.OPEN_FINDER, 'own')
  expect(opened).toEqual([join(getWorkspaceSkillsPath(join(root, 'ws')), 'own')])
})
