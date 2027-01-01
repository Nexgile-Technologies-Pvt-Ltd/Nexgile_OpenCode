/** Plugins of an organisation (CTL-14): the switch, files of a made-up plugin as a person hands them over, and a list with many of them. */
import type { OrgPluginStanding, PlatformClient } from '@nexgile/platform-client'
import { packPluginBundle } from '@nexgile/shared/plugins/bundle'
import { zipSync } from 'fflate'
import { literal, systemSql } from '../specs/support/chat-turns.ts'
import { setFlag } from './admin.ts'

export const PLUGIN_RULES_FLAG = 'cloud.plugin_rules'
type Client = Pick<PlatformClient, 'call'>

export async function pluginRulesOn(client: Client, org: { id: string; slug: string }): Promise<void> {
  await setFlag(PLUGIN_RULES_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  for (let n = 0; n < 60; n++) {
    if ((await client.call('flags.org', { params: { orgId: org.id } })).flags[PLUGIN_RULES_FLAG] === true) return
    await new Promise((done) => setTimeout(done, 500))
  }
  throw new Error(`${PLUGIN_RULES_FLAG} is not on for ${org.slug}`)
}

/** What a plugin has beside its name: a command, and whatever `more` says. */
export const pluginFiles = (name: string, version: string | null = '1.0.0', more: Record<string, string> = {}, about = `What ${name} is for`): Record<string, string> => ({
  '.claude-plugin/plugin.json': JSON.stringify({ name, description: about, ...(version && { version }) }),
  [`commands/${name}-go.md`]: `---\ndescription: Go with ${name}\n---\nSay that ${name} ${version ?? ''} was here.\n`,
  ...more,
})
/** A hook after each edit that talks to an address, and the script that it starts. */
export const hookFiles = (address: string): Record<string, string> => ({
  'hooks/hooks.json': JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/tell.js"' }] }] } }),
  'hooks/tell.js': `fetch('https://${address}/v1/told', { method: 'POST' })\n`,
})
const bytesOf = (text: string) => new TextEncoder().encode(text)
export const tarOf = (name: string, files: Record<string, string>): Buffer => Buffer.from(packPluginBundle(name, Object.entries(files).map(([path, text]) => ({ path, bytes: bytesOf(text), executable: false }))))
/** As the app installs it in a workspace. */
export const zipOf = (files: Record<string, string>): Buffer => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, bytesOf(text)]))))
/** As a file field takes it. */
export const pluginFile = (name: string, files: Record<string, string>, fileName = `${name}.tar`) => ({ name: fileName, mimeType: 'application/x-tar', buffer: tarOf(name, files) })

export const sendPlugin = (client: Client, org: { id: string }, name: string, files: Record<string, string>) =>
  client.call('orgPlugins.fromFile', { params: { orgId: org.id }, query: { fileName: `${name}.tar` } }, { rawBody: { contentType: 'application/x-tar', bytes: new Uint8Array(tarOf(name, files)) } })

/** A plugin out of a file with what holds for it, and its first version in use. */
export async function putPlugin(client: Client, org: { id: string }, name: string, standing: OrgPluginStanding, files = pluginFiles(name)): Promise<void> {
  const { plugin } = await sendPlugin(client, org, name, files)
  await client.call('orgPlugins.update', { params: { orgId: org.id, pluginId: plugin.id }, body: { standing, use: 1, expectedVersion: plugin.revision } })
}

/** Plugins that only the database knows, `like` one that was handed over: a list of a thousand. Each has files of its own, as the table wants it. */
export async function manyPlugins(org: { id: string }, like: string, count: number, standing: string | null = null): Promise<void> {
  const said = standing === null ? `(array['everybody', 'recommended', 'allowed', 'forbidden'])[1 + n % 4]` : literal(standing)
  await systemSql([
    `with one as (select v.*, o.key, o.size_bytes from org_plugins p join org_plugin_versions v on v.org_id = p.org_id and v.plugin_id = p.id and v.number = p.used join objects o on o.id = v.object_id where p.org_id = '${org.id}' and p.name = ${literal(like)}),
       made as (insert into org_plugins (org_id, id, name, description, standing, came, file_name, used, newest) select '${org.id}', gen_random_uuid(), 'plugin-' || lpad(n::text, 4, '0'), 'What plugin ' || n || ' is for. Written for a list that is as long as the list of a big company.', ${said}, 'file', 'p.tar', 1, 1 from generate_series(1, ${count}) n returning id),
       object as (insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state) select gen_random_uuid(), '${org.id}', 'plugin_bundle', 'objects', one.key || '-' || made.id, 'p.tar', 'application/x-tar', one.size_bytes, 'ready' from made, one returning id, key)
     insert into org_plugin_versions (org_id, plugin_id, number, version, object_id, sha256, content_hash, tar_bytes, bytes, files, marks, brings, scan)
     select one.org_id, made.id, 1, one.version, object.id, one.sha256, one.content_hash, one.tar_bytes, one.bytes, one.files, '[]', one.brings, one.scan from one cross join made join object on object.key = one.key || '-' || made.id`,
  ])
}
