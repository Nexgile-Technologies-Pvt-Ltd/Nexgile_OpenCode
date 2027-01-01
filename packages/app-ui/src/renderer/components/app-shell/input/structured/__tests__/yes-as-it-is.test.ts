/** Every card on which a person says yes to a command, an address or an edit of somebody else shows it with `writtenOut` (shared/utils/written-out). */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const SRC = join(import.meta.dir, '..', '..', '..', '..', '..')
const CARDS = [
  'components/app-shell/input/structured/AdminApprovalRequest.tsx',
  'components/app-shell/input/structured/ElicitationRequest.tsx',
  'components/app-shell/input/structured/PermissionPreviews.tsx',
  'components/app-shell/input/structured/PermissionRequest.tsx',
  'components/app-shell/input/structured/SkillCommandsRequest.tsx',
  'components/hooks-panel/HookReviewDialog.tsx',
  'components/mcp/McpInstallDialog.tsx',
  'components/mcp/McpMarketplaceInstallDialog.tsx',
  'components/mcp/McpUpdateReviewDialog.tsx',
  'components/mcp/ProjectMcpReviewDialog.tsx',
  'components/mcp/SkillMcpServers.tsx',
  'components/projects/threads/ThreadAsks.tsx',
  'crafty/CraftyApp.tsx',
  'pages/HookInfoPage.tsx',
]
/** A command or an address in the markup as it came. */
const AS_IT_CAME = />\s*\{\s*(?:request|shownPermission|hook|preview|server|entry|def\.action|line|ask)\.(?:command|commandLine|executable|url|whole|text|what)\s*(?:\?\?[^}]*)?\}/

function* filesOf(folder: string): Generator<string> {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) { if (entry.name !== '__tests__') yield* filesOf(path) } else if (entry.name.endsWith('.tsx')) yield path
  }
}

test('what a person says yes to is shown as it is', () => {
  const all = [...filesOf(SRC)].map((path) => ({ name: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf-8') }))
  expect(all.filter(({ text }) => text.includes('writtenOut(')).map(({ name }) => name).sort()).toEqual(CARDS)
  expect(all.filter(({ name, text }) => CARDS.includes(name) && AS_IT_CAME.test(text)).map(({ name }) => name)).toEqual([])
})
