/**
 * The Linux package test matrix and the rules of .github/workflows/linux-packages.yml
 * (DSK-03, docs/release.md "Linux packages").
 *
 *   bun scripts/ci/linux-packages.ts matrix                              # the install matrix as JSON
 *   bun scripts/ci/linux-packages.ts next-version <version> <run number> # build B's version
 *   bun scripts/ci/linux-packages.ts throwaway-key                       # a new secret key, armored, on stdout
 *   bun scripts/ci/linux-packages.ts public-key                          # public part of NEXGILE_LINUX_GPG_PRIVATE_KEY
 *
 * scripts/__tests__/linux-packages-workflow.test.ts checks the workflow with
 * `linuxPackagesWorkflowProblems` and compares its matrix with SUPPORTED_LINUX_CELLS.
 */

export type LinuxFormat = 'deb' | 'rpm' | 'pacman' | 'AppImage'
export type LinuxArch = 'x64' | 'arm64'

export interface LinuxCell {
  image: string
  format: LinuxFormat
  arch: LinuxArch
}

/**
 * The distributions each format is tested on (DSK-03 step 2, checked 2026-11-28
 * on Docker Hub and Red Hat's catalog; change it only with the owner's
 * agreement and record it in installing.md). archlinux has no arm64 image.
 * The AppImage runs on the runner itself (ubuntu-24.04), with FUSE and with
 * --appimage-extract-and-run.
 */
export const SUPPORTED_LINUX_IMAGES: Record<Exclude<LinuxFormat, 'AppImage'>, { image: string; arches: LinuxArch[] }[]> = {
  deb: [
    { image: 'ubuntu:22.04', arches: ['x64', 'arm64'] },
    { image: 'ubuntu:24.04', arches: ['x64', 'arm64'] },
    { image: 'ubuntu:26.04', arches: ['x64', 'arm64'] },
    { image: 'debian:12', arches: ['x64', 'arm64'] },
    { image: 'debian:13', arches: ['x64', 'arm64'] },
  ],
  rpm: [
    { image: 'fedora:44', arches: ['x64', 'arm64'] },
    { image: 'fedora:45', arches: ['x64', 'arm64'] },
    { image: 'registry.access.redhat.com/ubi9/ubi', arches: ['x64', 'arm64'] },
    { image: 'opensuse/leap:16.0', arches: ['x64', 'arm64'] },
  ],
  pacman: [{ image: 'archlinux:latest', arches: ['x64'] }],
}

/** Every (image, format, arch) cell of the install job, in a stable order. */
export function supportedLinuxCells(): LinuxCell[] {
  const cells: LinuxCell[] = []
  for (const [format, images] of Object.entries(SUPPORTED_LINUX_IMAGES) as [LinuxCell['format'], { image: string; arches: LinuxArch[] }[]][]) {
    for (const { image, arches } of images) for (const arch of arches) cells.push({ image, format, arch })
  }
  return cells
}

/**
 * The version of build B (the update target): A's patch number raised and the prerelease
 * tag `rc.<run>`, so electron-updater (which updates only to a greater version) offers it:
 * 0.15.11 → 0.15.12-rc.<run>. It follows the release tag policy (docs/release.md "Versions"),
 * which `bun run release <B>` enforces since DSK-04; B is set in the job's checkout only and
 * never committed, tagged or published.
 */
export function nextTestVersion(version: string, runNumber: string | number): string {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(version.trim())
  if (!match) throw new Error(`Not a version: ${version}`)
  const run = String(runNumber).trim()
  if (!/^[1-9]\d*$/.test(run)) throw new Error(`Not a run number: ${runNumber}`)
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}-rc.${run}`
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The trigger names of a parsed workflow (`on:` as a string, a list or a map). */
function triggers(workflow: JsonObject): string[] {
  const on = workflow.on ?? workflow['true' as string]
  if (typeof on === 'string') return [on]
  if (Array.isArray(on)) return on.filter((t): t is string => typeof t === 'string')
  return isObject(on) ? Object.keys(on) : []
}

/**
 * The release keys' secrets, however they are written (`secrets.NAME`, `secrets['NAME']`): the Linux signing key and
 * its passphrase, and the app's update key (DSK-15).
 */
const RELEASE_KEY_SECRETS = 'NEXGILE_LINUX_GPG_(?:PRIVATE_KEY|PASSPHRASE)|NEXGILE_UPDATE_SIGNING_KEY'
const RELEASE_KEY = new RegExp(`secrets\\s*(?:\\.\\s*(?:${RELEASE_KEY_SECRETS})\\b|\\[\\s*['"](?:${RELEASE_KEY_SECRETS})['"]\\s*\\])`)

/**
 * Problems with linux-packages.yml (empty = good):
 * - no top-level `permissions`;
 * - a job without `timeout-minutes`;
 * - a matrix job whose `strategy.fail-fast` is not `false` (every cell must report);
 * - a job that reads the release key (`secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY` or its
 *   passphrase, or the update key `secrets.NEXGILE_UPDATE_SIGNING_KEY`) or inherits all secrets, in a workflow that `schedule` or
 *   `workflow_dispatch` can start. Such runs sign with a key made in the job; a
 *   Release run tests the packages the Release workflow already signed.
 */
export function linuxPackagesWorkflowProblems(parsed: unknown): string[] {
  if (!isObject(parsed as Json)) return ['the workflow is not a YAML map']
  const workflow = parsed as JsonObject
  const problems: string[] = []
  if (workflow.permissions === undefined) problems.push('no top-level permissions')
  const startedByHand = triggers(workflow).some(t => t === 'schedule' || t === 'workflow_dispatch')
  const jobs = isObject(workflow.jobs) ? workflow.jobs : {}
  if (Object.keys(jobs).length === 0) problems.push('no jobs')
  for (const [name, job] of Object.entries(jobs)) {
    if (!isObject(job)) continue
    if (job['timeout-minutes'] === undefined && job.uses === undefined) problems.push(`job ${name}: no timeout-minutes`)
    const strategy = isObject(job.strategy) ? job.strategy : undefined
    if (strategy?.matrix !== undefined && strategy['fail-fast'] !== false) problems.push(`job ${name}: strategy.fail-fast is not false`)
    if (startedByHand) {
      const text = JSON.stringify(job)
      if (RELEASE_KEY.test(text)) problems.push(`job ${name}: reads the release key, but schedule or workflow_dispatch can start this workflow`)
      if (job.secrets === 'inherit') problems.push(`job ${name}: passes every secret on (secrets: inherit)`)
    }
  }
  return problems
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'matrix') {
    console.log(JSON.stringify(supportedLinuxCells()))
  } else if (command === 'next-version' && rest.length === 2) {
    console.log(nextTestVersion(rest[0]!, rest[1]!))
  } else if (command === 'throwaway-key') {
    const { makeThrowawayKey } = await import('./linux-signature-checks')
    process.stdout.write(makeThrowawayKey('Nexgile Code Test Build'))
  } else if (command === 'public-key') {
    const { exportPublicKey, openGpgSession } = await import('../release/linux-signing')
    const session = openGpgSession(process.env)
    try {
      process.stdout.write(exportPublicKey(session))
    } finally {
      session.close()
    }
  } else {
    console.error('Usage: bun scripts/ci/linux-packages.ts matrix | next-version <version> <run number> | throwaway-key | public-key')
    process.exit(2)
  }
}
