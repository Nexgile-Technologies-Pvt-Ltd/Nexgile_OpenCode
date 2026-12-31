/** What people call the kinds of connections. One that is newer than this page has the name that the settings have for it. */
import type { TextKey } from '../i18n/index.ts'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type Listed = Answer<'connections.list'>['connections'][number]

const KINDS: Readonly<Record<string, TextKey>> = {
  a2a: 'connect.kind.a2a', app: 'connect.kind.app', document_system: 'connect.kind.documents', git: 'connect.kind.git', graph: 'connect.kind.graph', http: 'connect.kind.http', index: 'connect.kind.index', mcp: 'connect.kind.mcp', servicenow: 'connect.kind.servicenow', sftp: 'connect.kind.sftp', sharepoint: 'connect.kind.sharepoint', sql: 'connect.kind.sql', web: 'connect.kind.web', worker: 'connect.kind.worker',
}
export const kindName = (t: Texts['t'], kind: string): string => (Object.hasOwn(KINDS, kind) ? t(KINDS[kind]!) : visible(kind))

/** For whom each kind is, in one sentence. */
const MORE: Readonly<Record<string, TextKey>> = {
  app: 'connect.add.app.more', document_system: 'connect.add.documents.more', git: 'connect.add.git.more', http: 'connect.add.http.more', sql: 'connect.add.sql.more', mcp: 'connect.add.mcp.more', a2a: 'connect.add.a2a.more', servicenow: 'connect.add.servicenow.more', sftp: 'connect.add.sftp.more', sharepoint: 'connect.add.sharepoint.more', web: 'connect.add.web.more', worker: 'connect.add.worker.more',
}
export const kindMore = (kind: string): TextKey | null => (Object.hasOwn(MORE, kind) ? MORE[kind]! : null)

/** `Oracle` for a database, `Todoist` for a ready system, `SharePoint for knowledge bases`, and else the kind, as short as a list wants it. */
export const systemName = (t: Texts['t'], { kind, system, ready }: Pick<Listed, 'kind' | 'system' | 'ready'>): string =>
  // agents search live with another kind that is called SharePoint too
  kind === 'document_system' && system ? t('connect.kind.documents.of', { system: visible(system) }) : visible(ready?.system ?? system ?? (kind === 'http' ? t('connect.kind.http.short') : kindName(t, kind)))
