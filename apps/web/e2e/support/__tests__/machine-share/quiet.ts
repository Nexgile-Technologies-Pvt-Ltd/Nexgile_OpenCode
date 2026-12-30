/** The base `test` of the web suite without what needs a browser: its share of the machine is what is looked at. */
import { test as base } from '../../fixtures.ts'

const none = async ({}, use: (value: never) => Promise<void>) => use(undefined as never)
export const test = base.extend({ consoleGuard: none, requestGuard: none, cspGuard: none })
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
