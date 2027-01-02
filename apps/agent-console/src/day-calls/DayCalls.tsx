/** The calls of a day of one connection. Its code comes with the page of a system whose calls are counted. */
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { CallsCardProps } from './pages/CallsCard.tsx'

/** A database, a folder and an MCP server have no number of calls for a day that a company shares. */
const COUNTED = ['http', 'app', 'servicenow', 'sharepoint', 'git', 'a2a', 'web']
/** They are asked like a database, and have one. */
const ASKED_LIKE_A_DATABASE = ['salesforce', 'sap', 'servicenow', 'dynamics']
const PAGE = { path: 'day-calls', load: async () => (await withLateTexts(import('./pages/CallsCard.tsx'), 'dayCalls')).CallsCard }

export const DayCalls = ({ kind, system, ...props }: CallsCardProps & { kind: string; system: unknown }) => (COUNTED.includes(kind) || (kind === 'sql' && ASKED_LIKE_A_DATABASE.includes(String(system))) ? <OpenPage<CallsCardProps> page={PAGE} {...props} /> : null)
