/** The test of a connection to any of the databases (test-with.ts). */
import type { ConnectionTest, OldOne } from '../../contracts/index.ts'
import type { Around } from './driver.ts'
import type { DatabaseSecret } from './secret.ts'
import type { SqlSettings } from './settings.ts'
import { systemOf } from './systems.ts'
import { takesSecretWith, testWith } from './test-with.ts'

export const testConnection = (settings: SqlSettings, secret: DatabaseSecret, around: Around, options: { old?: (() => Promise<OldOne>) | null; mayWrite?: boolean } = {}): Promise<ConnectionTest> => testWith(systemOf(settings), settings, secret, around, options)
export const takesSecret = (settings: SqlSettings, secret: DatabaseSecret, around: Around): Promise<boolean> => takesSecretWith(systemOf(settings), settings, secret, around)
