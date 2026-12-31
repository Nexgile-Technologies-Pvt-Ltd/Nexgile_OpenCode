/** What people call the kinds of connections. One that is newer than this page has the name that the settings have for it. In a file of its own: many pages need no more than the name. */
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

const KINDS: Readonly<Record<string, TextKey>> = {
  a2a: 'connect.kind.a2a', app: 'connect.kind.app', document_system: 'connect.kind.documents', git: 'connect.kind.git', graph: 'connect.kind.graph', http: 'connect.kind.http', index: 'connect.kind.index', mcp: 'connect.kind.mcp', servicenow: 'connect.kind.servicenow', sftp: 'connect.kind.sftp', sharepoint: 'connect.kind.sharepoint', sql: 'connect.kind.sql', web: 'connect.kind.web', worker: 'connect.kind.worker',
}
export const kindName = (t: Texts['t'], kind: string): string => (Object.hasOwn(KINDS, kind) ? t(KINDS[kind]!) : visible(kind))
