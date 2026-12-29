/**
 * The check of a whole package (PKG-4), the first safety gate before a release. docs/agents/checks.md has every code with an example.
 *
 *   import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
 *   const { ok, findings, rest } = checkPackage(files, { cedar })          // files: a map from path to bytes
 *   for (const { file, line, code, message, fix } of findings) console.log(`${file}:${line} ${code} ${message} ${fix}`)
 *
 * It runs in a browser, in Node.js and in Bun, reads no clock and asks no network, so the same files always give the same answer.
 */
export { checkPackage, MOST_FINDINGS } from './check.ts'
export type { PackageCheck } from './check.ts'
export { CODE_GROUPS, CODES, EXPRESSION_CODES, FILE_CODES, WAITS_FOR_A_PERSON } from './codes.ts'
export type { CheckCode, CodeGroup, CodeInfo, Severity } from './codes.ts'
export type { Finding } from './finding.ts'
export { rowProblemWords } from './made-up-rows.ts'
