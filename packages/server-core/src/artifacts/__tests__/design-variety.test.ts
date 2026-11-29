/**
 * Variety across chats: the quickstart of a styled type names the design styles the workspace's
 * newest artifacts used, so a new chat does not land on the same style every time. A
 * design-system folder in force wins, so the line is left out then.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { lookUpDesignSystem } from '@nexgile/shared/design-system'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildArtifactToolCallbacks, defaultArtifactQuickstart } from '../tool-callbacks'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const registry = getSessionToolRegistry()
const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
const chat = { sessionId: 'chat-1', turnId: 'msg-1' }

let root: string
let workspace: ArtifactWorkspace
let folder: string
let config: string
let service: ArtifactService

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-variety-'))
  workspace = { id: 'ws-1', rootPath: join(root, 'workspace') }
  folder = join(root, 'folder')
  config = join(root, 'config')
  for (const dir of [workspace.rootPath, folder, config]) mkdirSync(dir, { recursive: true })
  service = new ArtifactService()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function ctx(): SessionToolContext {
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => chat,
    workingDirectory: () => folder,
    isAttended: () => true,
    confirm: async () => true,
    service,
    quickstart: (type, request) => defaultArtifactQuickstart(type, DOCS_DIR, request),
    designSystem: () => lookUpDesignSystem({ cwd: folder, configDir: config, machineDir: join(root, 'machine') }),
  })
  return { artifacts } as unknown as SessionToolContext
}

async function call(tool: string, args: Record<string, unknown>) {
  const result = await registry.get(tool)!.handler!(ctx(), args as never)
  const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
  if (result.isError) throw new Error(text)
  return text
}

const page = (style: string, title: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="kit:styles/${style}.css">
<link rel="stylesheet" href="kit:ui.css">
<style>body { background: var(--paper); }</style>
</head>
<body class="ui"><main class="ui-container"><h1>${title}</h1></main></body>
</html>`

async function make(style: string, title: string) {
  // Apart in time, so "newest first" never depends on two writes in the same millisecond
  await Bun.sleep(5)
  await call('create_artifact', { type: 'html', name: title, description: `${title} page.`, icon: 'chart', content: page(style, title) })
}

describe('recently used design styles in the quickstart', () => {
  it('says nothing in an empty workspace', async () => {
    expect(await call('create_artifact', { type: 'html' })).not.toContain('Recently used design styles')
  })

  it('names the styles of the newest artifacts, newest first, each once', async () => {
    await make('paper', 'Survey Report')
    await make('studio', 'Revenue Dashboard')
    await make('studio', 'Support Dashboard')
    const guide = await call('create_artifact', { type: 'html' })
    expect(guide).toContain('Recently used design styles in this workspace, newest first: studio, paper.')
  })

  it('is added to a template quickstart and a deck guide too', async () => {
    await make('studio', 'Revenue Dashboard')
    expect(await call('create_artifact', { type: 'html', template: 'dashboard-analytics' })).toContain('newest first: studio.')
    expect(await call('create_artifact', { type: 'slides' })).toContain('newest first: studio.')
  })

  it('is left out of a style card and of an unstyled type', async () => {
    await make('studio', 'Revenue Dashboard')
    expect(await call('create_artifact', { type: 'html', style: 'aurora' })).not.toContain('Recently used design styles')
    expect(await call('create_artifact', { type: 'mermaid' })).not.toContain('Recently used design styles')
  })

  it('is left out while a design-system folder is in force', async () => {
    await make('studio', 'Revenue Dashboard')
    mkdirSync(join(config, 'design-system'), { recursive: true })
    writeFileSync(join(config, 'design-system', 'manifest.json'), JSON.stringify({ name: 'Acme default', version: 1 }))
    writeFileSync(join(config, 'design-system', 'tokens.json'), JSON.stringify({ themes: { light: { primary: '#0f766e', background: '#ffffff', foreground: '#111827' } } }))
    expect(await call('create_artifact', { type: 'html' })).not.toContain('Recently used design styles')
  })
})
