/** A program of its own that makes one read, for the test that kills it in the middle. The connection and the call come over its input. */
import type { ToolCall } from '../../../contracts/index.ts'
import { createSqlConnector, type SqlConnection } from '../index.ts'

const { connection, call } = (await Bun.stdin.json()) as { connection: SqlConnection; call: ToolCall }
await createSqlConnector({ connectionOf: () => Promise.resolve(connection) }).read(call)
