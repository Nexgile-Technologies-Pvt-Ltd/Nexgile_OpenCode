/**
 * Writes the generated files of the runner security profile (RUN-09):
 * - profile.schema.json, from the zod schema in profile.ts;
 * - seccomp-runner.json, from Docker's default profile in seccomp/ plus the runner's rule (seccomp.ts).
 *
 *   bun infra/runner/security/generate.ts           # write them
 *   bun infra/runner/security/generate.ts --check   # exit 1 when one is out of date (profile.test.ts does the same)
 */

import { existsSync, readFileSync, writeFileSync } from 'fs'
import { relative } from 'path'
import { PROFILE_SCHEMA_FILE, profileSchemaText } from './profile.ts'
import { DOCKER_DEFAULT_FILE, DOCKER_DEFAULT_SHA256, RUNNER_SECCOMP_FILE, runnerSeccompText, sha256 } from './seccomp.ts'

export function generatedFiles(): Array<{ file: string; text: string }> {
  const upstream = readFileSync(DOCKER_DEFAULT_FILE, 'utf8')
  if (sha256(upstream) !== DOCKER_DEFAULT_SHA256) {
    throw new Error(`${relative(process.cwd(), DOCKER_DEFAULT_FILE)} is not the recorded upstream file (sha256 ${DOCKER_DEFAULT_SHA256})`)
  }
  return [
    { file: PROFILE_SCHEMA_FILE, text: profileSchemaText() },
    { file: RUNNER_SECCOMP_FILE, text: runnerSeccompText(upstream) },
  ]
}

if (import.meta.main) {
  const check = process.argv.includes('--check')
  let stale = 0
  for (const { file, text } of generatedFiles()) {
    const current = existsSync(file) ? readFileSync(file, 'utf8') : null
    if (current === text) continue
    if (check) {
      console.error(`${relative(process.cwd(), file)} is out of date: run bun infra/runner/security/generate.ts`)
      stale++
    } else {
      writeFileSync(file, text)
      console.log(`wrote ${relative(process.cwd(), file)}`)
    }
  }
  process.exit(stale ? 1 : 0)
}
