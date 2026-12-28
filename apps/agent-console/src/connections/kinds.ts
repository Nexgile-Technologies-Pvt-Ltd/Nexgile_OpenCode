/** What people call the kinds of connections. One that is newer than this page has the name that the settings have for it. */
import type { TextKey } from '../i18n/index.ts'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type Listed = Answer<'connections.list'>['connections'][number]

const KINDS: Readonly<Record<string, TextKey>> = {
  a2a: 'connect.kind.a2a', app: 'connect.kind.app', http: 'connect.kind.http', mcp: 'connect.kind.mcp', servicenow: 'connect.kind.servicenow', sharepoint: 'connect.kind.sharepoint', sql: 'connect.kind.sql', worker: 'connect.kind.worker',
}
export const kindName = (t: Texts['t'], kind: string): string => (Object.hasOwn(KINDS, kind) ? t(KINDS[kind]!) : visible(kind))

/** `Oracle` for a database, `Todoist` for a ready system, and else the kind. */
export const systemName = (t: Texts['t'], { kind, system, ready }: Pick<Listed, 'kind' | 'system' | 'ready'>): string => visible(ready?.system ?? system ?? kindName(t, kind))
