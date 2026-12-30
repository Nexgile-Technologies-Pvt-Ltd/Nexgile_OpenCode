/** The base `test` of the web suite without what needs a browser: its share of the machine is what is looked at. */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base } from '../../fixtures.ts'

const none = async ({}, use: (value: never) => Promise<void>) => use(undefined as never)
export const test = base.extend({ consoleGuard: none, requestGuard: none, cspGuard: none })
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const at = (name: string) => join(tmpdir(), `nexgile-web-e2e-${process.env.NEXGILE_E2E_RUN_ID}`, name)
/** There once the other worker runs its first test, however long it took to start. */
export const BEGUN = at('begun')
/** There while a timing asks for the machine or has it. */
export const TIMING = at('alone')
/** There once the test runs that takes longer than the timing beside it has time. */
export const LONG = at('long')
