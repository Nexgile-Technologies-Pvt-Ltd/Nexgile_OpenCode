/** Runs in a page of a browser: checks packages, given as texts, and says how long each check took. */
import * as cedar from '@cedar-policy/cedar-wasm/web'
import { checkPackage, type Finding } from '../index.ts'

/** The test puts the engine for browsers in front of this script. */
cedar.initSync({ module: Uint8Array.from(atob((globalThis as unknown as { CEDAR: string }).CEDAR), (char) => char.charCodeAt(0)) })

export interface PageResult {
  ms: number[]
  findings: Finding[]
  rest: number
}

export function checkInPage(packages: Record<string, string>[]): PageResult[] {
  return packages.map((texts) => {
    const files = new Map(Object.entries(texts).map(([path, text]) => [path, new TextEncoder().encode(text)]))
    const ms: number[] = []
    let result = checkPackage(new Map())
    for (let round = 0; round < 5; round++) {
      const started = performance.now()
      result = checkPackage(files, { cedar })
      ms.push(performance.now() - started)
    }
    return { ms, findings: result.findings, rest: result.rest }
  })
}
;(globalThis as unknown as { runCases: typeof checkInPage }).runCases = checkInPage
