/**
 * The notices every image carries (OPS-14, #475), checked by infra/tests/image-notices.test.ts:
 *
 * - on the Dockerfile (always): a stage runs scripts/licenses/collect.ts for the image's app with `--check --out
 *   /licenses`; the final stage copies /licenses to /usr/share/doc/nexgile, appends the Debian packages with
 *   infra/notices/debian-packages.sh after every step that installs one, and has the OCI labels (licenses, vendor,
 *   source, title, and its own url and description in place of the base image's);
 * - on the built image (NEXGILE_IMAGE_TESTS=1): LICENSE, NOTICE and TRADEMARK.md in /usr/share/doc/nexgile equal the
 *   repository's, THIRD_PARTY_LICENSES.txt lists the npm packages and the Debian packages, and the labels are there.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseThirdPartyList } from '../scripts/licenses/collect.ts'
import { parseDockerfile, type Instruction } from './dockerfile-rules.ts'
import { labelPairs, SOURCE_URL } from './image-rules.ts'

export const NOTICE_DIR = '/usr/share/doc/nexgile'
export const NOTICE_FILES = ['LICENSE', 'NOTICE', 'TRADEMARK.md', 'THIRD_PARTY_LICENSES.txt'] as const
export const VENDOR = 'Nexgile Technologies Pvt Ltd'
export const DEBIAN_SCRIPT = 'infra/notices/debian-packages.sh'
const LABEL = 'org.opencontainers.image.'

/** The app whose production install each image of infra/images.json lists (scripts/licenses/collect.ts CLOUD_ENTRIES). One with `workspace: false` has none, and lists its programs itself. */
export const IMAGE_APPS: Record<string, string> = { 'platform-api': 'apps/platform-api', 'knowledge-extract': 'apps/platform-api', 'cloud-runner': 'apps/cloud-runner', backup: 'apps/platform-api', 'agent-runtime': 'apps/agent-runtime', 'agent-office': 'apps/agent-runtime' }

const COLLECTOR = 'scripts/licenses'
/** What the stage of the collector needs of the repository: the collector with every file that it loads, its rules, and our own texts. */
export const COLLECTOR_FILES = [
  'LICENSE', 'NOTICE', 'TRADEMARK.md',
  ...['collect.ts', ...importsOf('collect.ts'), 'policy.json', 'binaries.json', 'texts/'].map(name => `${COLLECTOR}/${name}`),
]

function importsOf(name: string): string[] {
  const text = readFileSync(join(resolve(import.meta.dir, '..'), COLLECTOR, name), 'utf8')
  return [...text.matchAll(/^import .* from '\.\/([^']+)'$/gm)].map(match => match[1]!.replace(/(\.ts)?$/, '.ts')).flatMap(file => [file, ...importsOf(file)])
}

/** A step that installs Debian packages: the listing must come after the last one. */
const INSTALLS_DEBIAN = /\bapt-get\s+(install|upgrade|dist-upgrade)\b|\bapt\s+install\b|\bdpkg\s+-i\b|--with-deps\b/

const stageOf = (instructions: Instruction[]): Instruction[] => {
  const last = instructions.findLast(i => i.keyword === 'FROM')
  return last ? instructions.filter(i => i.stage === last.stage && i.line >= last.line) : []
}
const labelsOf = (final: Instruction[]): Record<string, string> => Object.fromEntries(final.filter(i => i.keyword === 'LABEL').flatMap(i => [...labelPairs(i.args)]))

/** The same for an image without a package of this repository: a stage of its own gathers our texts and its list. The built image shows what is in it. */
export function ownNoticeDockerfileProblems(text: string): string[] {
  const instructions = parseDockerfile(text)
  const final = stageOf(instructions)
  const from = final.map(i => (i.keyword === 'COPY' ? new RegExp(`--from=(\\S+)\\s+/licenses/?\\s+${NOTICE_DIR}/?$`).exec(i.args)?.[1] : undefined)).find(stage => stage !== undefined)
  const copied = instructions.some(i => i.stage === from && i.keyword === 'COPY' && i.args === 'LICENSE NOTICE TRADEMARK.md /licenses/')
  return [
    ...(from === undefined ? [`the final stage does not copy /licenses to ${NOTICE_DIR}/`] : copied ? [] : [`the ${from} stage does not copy LICENSE, NOTICE and TRADEMARK.md to /licenses`]),
    ...labelProblems(labelsOf(final)),
  ]
}

/** The Dockerfile rules for the notices of the image of `app`. */
export function noticeDockerfileProblems(text: string, app: string): string[] {
  const instructions = parseDockerfile(text)
  const problems: string[] = []
  const collect = instructions.find(i => i.keyword === 'RUN' && /\bbun\s+\S*scripts\/licenses\/collect\.ts\b/.test(i.args))
  if (!collect) {
    problems.push('no stage runs scripts/licenses/collect.ts')
  } else {
    const args = collect.args
    if (!args.includes(`--entry ${app}`)) problems.push(`line ${collect.line}: the collector does not list ${app} (--entry ${app})`)
    if (!/--check\b/.test(args)) problems.push(`line ${collect.line}: the collector runs without --check, so a denied licence would not fail the build`)
    if (!/--out \/licenses\b/.test(args)) problems.push(`line ${collect.line}: the collector does not write to /licenses (--out /licenses)`)
    const stage = instructions.filter(i => i.stage === collect.stage && i.line < collect.line)
    const copied = stage.filter(i => i.keyword === 'COPY').map(i => i.args).join(' ')
    for (const file of COLLECTOR_FILES) {
      if (!new RegExp(`(^|\\s)${file.replace(/\./g, '\\.')}(\\s|$)`).test(copied)) problems.push(`the ${collect.stage} stage does not copy ${file}`)
    }
  }
  const final = stageOf(instructions)
  const copy = final.find(i => i.keyword === 'COPY' && collect && new RegExp(`--from=${collect.stage}\\s+/licenses/?\\s+${NOTICE_DIR}/?$`).test(i.args))
  if (!copy) problems.push(`the final stage does not copy /licenses from the collector's stage to ${NOTICE_DIR}/`)
  const listing = final.find(i => i.keyword === 'RUN' && i.args.includes(`source=${DEBIAN_SCRIPT}`))
  if (!listing) {
    problems.push(`the final stage does not run ${DEBIAN_SCRIPT}`)
  } else {
    if (!listing.args.includes(`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt`)) problems.push(`line ${listing.line}: ${DEBIAN_SCRIPT} is not given ${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt`)
    if (copy && listing.line < copy.line) problems.push(`line ${listing.line}: the Debian packages are listed before the notices are copied`)
    const later = final.filter((i: Instruction) => i.keyword === 'RUN' && i.line > listing.line && INSTALLS_DEBIAN.test(i.args))
    for (const step of later) problems.push(`line ${step.line} installs Debian packages after the listing (line ${listing.line}), so they would be missing from it`)
  }
  problems.push(...labelProblems(labelsOf(final)))
  return problems
}

/**
 * The four OCI labels of the issue (licenses, vendor, source and title), and the two a base image sets for itself:
 * `oven/bun` labels its images with Bun's own url and description, which an image built on it keeps unless it sets
 * its own, so ours must name Nexgile's.
 */
export function labelProblems(labels: Record<string, string>): string[] {
  const problems: string[] = []
  if (labels[`${LABEL}licenses`] !== 'Apache-2.0') problems.push(`label ${LABEL}licenses is ${JSON.stringify(labels[`${LABEL}licenses`] ?? null)}, not "Apache-2.0"`)
  if (labels[`${LABEL}vendor`] !== VENDOR) problems.push(`label ${LABEL}vendor is ${JSON.stringify(labels[`${LABEL}vendor`] ?? null)}, not "${VENDOR}"`)
  if (labels[`${LABEL}source`] !== SOURCE_URL) problems.push(`label ${LABEL}source is ${JSON.stringify(labels[`${LABEL}source`] ?? null)}, not ${SOURCE_URL}`)
  if (!labels[`${LABEL}title`]?.trim()) problems.push(`label ${LABEL}title is missing`)
  if (labels[`${LABEL}url`] !== SOURCE_URL) problems.push(`label ${LABEL}url is ${JSON.stringify(labels[`${LABEL}url`] ?? null)}, not ${SOURCE_URL}`)
  if (!/\bNexgile\b/.test(labels[`${LABEL}description`] ?? '')) problems.push(`label ${LABEL}description is ${JSON.stringify(labels[`${LABEL}description`] ?? null)}, not one that names Nexgile`)
  return problems
}

export interface BuiltNotices {
  /** Each file of NOTICE_FILES as read from the image's NOTICE_DIR, or null when it is missing */
  files: Record<string, string | null>
  labels: Record<string, string>
}

/**
 * The rules on a built image's notices. `repository` holds the repository's LICENSE, NOTICE and TRADEMARK.md;
 * `packages` names npm packages the list must hold (the runner's Claude Agent SDK). An image that holds none of the packages that we
 * install (a workbench) says what it holds `beside` the programs of Debian, and the list names each of these with its version.
 */
export function builtNoticeProblems(image: BuiltNotices, repository: Record<string, string>, packages: readonly string[] | { beside: readonly string[] } = []): string[] {
  const problems: string[] = []
  for (const file of NOTICE_FILES) {
    const content = image.files[file]
    if (content == null) problems.push(`${NOTICE_DIR}/${file} is missing`)
    else if (file in repository && content !== repository[file]) problems.push(`${NOTICE_DIR}/${file} differs from the repository's ${file}`)
  }
  const list = image.files['THIRD_PARTY_LICENSES.txt']
  if (list != null) {
    const listed = parseThirdPartyList(list)
    if ('beside' in packages) {
      const lines = list.split('\n')
      for (const name of packages.beside) if (!lines.some(line => line.startsWith(`${name} `) && /^v?\d/.test(line.slice(name.length + 1)) && line.includes(': /'))) problems.push(`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not name ${name} with its version and the place of its licence`)
    } else {
      if (!listed.length) problems.push(`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt lists no npm package`)
      for (const name of packages) if (!listed.some(entry => entry.name === name)) problems.push(`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not list ${name}`)
    }
    const debian = /^Debian packages: (\d+)$/m.exec(list)
    if (!debian || Number(debian[1]) === 0) problems.push(`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not list the Debian packages (${DEBIAN_SCRIPT})`)
  }
  problems.push(...labelProblems(image.labels))
  return problems
}
