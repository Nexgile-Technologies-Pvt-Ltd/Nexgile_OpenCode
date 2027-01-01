/**
 * The databases that the server of Nexgile asks for a chat of Cowork (WIS-4, docs/cloud/data-connections.md), with nothing around them: no store, no engine,
 * no gateway, and none of the drivers that only a Runtime has.
 *
 * **Nothing of this folder may import the rest of the Runtime** but what `infra/Dockerfile.api` has: `__tests__/imports.test.ts` follows every import and
 * says so. The server asks with it, and what holds a read there holds it here.
 */
export { entraOf } from '../apps/open.ts'
export { askOver } from '../asking.ts'
export { ASKED_SYSTEMS, type AskedSystemName } from '../asked-systems.ts'
export { type ContentColumn, type ContentReference, contentsOf, type Contents, type ContentTable } from '../contents.ts'
export type { AccountReport, Around, Column, Question, RawAnswer, Reader, ReadRequest, Session, TablePath, Taken } from '../driver.ts'
export { GoneBefore, SqlFailure } from '../failure.ts'
export { isOnlyHere, marksOf, type SameSource, sameSource, type SourceMarks } from '../marks.ts'
export { SessionPool } from '../pool.ts'
export { type DatabaseSecret, secretOf, secretsIn } from '../secret.ts'
export { DEFAULT_AT_ONCE, type SettingsOf, SqlSettingsSchema, type SqlSettings } from '../settings.ts'
export { type DatabaseSystem, refusalWith } from '../system.ts'
export { testWith } from '../test-with.ts'
export { baseOf, trusting } from '../warehouse/service.ts'
export { withoutSecrets } from '../../../secrets/without.ts'
