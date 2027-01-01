/** The files of made-up plugins and marketplaces (CTL-14). */
import { type PluginFile, packPluginBundle } from '@nexgile/shared/plugins/bundle'
import { zipSync } from 'fflate'

export type Folder = Record<string, string | Uint8Array>
/** A plugin with a command, and what else is said. */
export const pluginFolder = (name: string, version: string | null = '1.0.0', more: Folder = {}): Folder => ({
  '.claude-plugin/plugin.json': JSON.stringify({ name, description: `What ${name} does.`, ...(version && { version }) }),
  'commands/go.md': `---\ndescription: Goes.\n---\nGo with ${name}.\n`,
  ...more,
})
export const hooks = (command: string, event = 'PreToolUse'): Folder => ({ 'hooks/hooks.json': JSON.stringify({ hooks: { [event]: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] } }) })
export const below = (folder: string, files: Folder): Folder => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${folder}/${path}`, content]))
const bytesOf = (content: string | Uint8Array) => (typeof content === 'string' ? new TextEncoder().encode(content) : content)
export const filesOf = (files: Folder): PluginFile[] => Object.entries(files).map(([path, content]) => ({ path, bytes: bytesOf(content), executable: path.endsWith('.sh') }))
export const tarOf = (name: string, files: Folder): Uint8Array => packPluginBundle(name, filesOf(files))
export const zipOf = (files: Folder): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, bytesOf(content)])))
export const market = (name: string, plugins: object[]): Folder => ({ '.claude-plugin/marketplace.json': JSON.stringify({ name, owner: { name: 'Acme' }, plugins }) })
