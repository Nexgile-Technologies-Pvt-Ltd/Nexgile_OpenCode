/**
 * Makes the chart of a release from ./chart (.github/workflows/agents-release.yml): the images stand in it by their digests, and a list
 * names every image that an installation needs, for companies that copy them into a registry of their own.
 *
 *   bun infra/agent-runtime/release.ts --version 1.4.0 --out dist \
 *     --image <registry>/agent-runtime@sha256:… --part linux/amd64=sha256:… --part linux/arm64=sha256:… \
 *     --box-image <registry>/agent-box@sha256:… --box-part linux/amd64=sha256:… --box-part linux/arm64=sha256:… \
 *     --browser-image <registry>/agent-browser@sha256:… --browser-part linux/amd64=sha256:… --browser-part linux/arm64=sha256:… \
 *     --office-image <registry>/agent-office@sha256:… --office-part linux/amd64=sha256:… --office-part linux/arm64=sha256:… \
 *     --workbench-image <registry>/agent-workbench-node@sha256:… --workbench-part node=linux/amd64=sha256:… --workbench-part node=linux/arm64=sha256:… …
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const DIGEST = /^sha256:[0-9a-f]{64}$/
const VERSION = /^\d+\.\d+\.\d+(-[0-9a-z.-]+)?$/

/** What an agent that works with a shell finds beside it. Each is an image, `agent-workbench-<name>`. */
export const WORKBENCHES = ['general', 'python', 'node', 'java'] as const

export interface Image {
  /** The image for every processor: `<registry>/<name>@sha256:…`. */
  image: string
  /** By processor, such as `linux/arm64`: the digest of its image. */
  parts: Record<string, string>
}

export interface Release {
  version: string
  /** The Runtime with its Console. */
  runtime: Image
  /** The sealed box in which programs run. Only an installation with `boxes.enabled` loads it. */
  box: Image
  /** The sealed box with a browser. Only an installation with `browser.enabled` loads it. */
  browser: Image
  /** The Runtime with LibreOffice, for the service that opens files of old Office programs. Only an installation with `office.enabled` loads it. */
  office: Image
  /** The sealed boxes in which agents work with a shell. Only an installation with `workbenches.enabled` loads them. */
  workbenches: Record<(typeof WORKBENCHES)[number], Image>
}

/** Gives a value to the one empty entry of a block of values.yaml, such as `image:` or `boxes:`. */
function filled(text: string, block: RegExp, key: string, value: string): string {
  let times = 0
  const out = text.replace(block, (whole) => whole.replace(new RegExp(`^( +${key}: )""$`, 'm'), (_, name: string) => (times++, `${name}${value}`)))
  if (times !== 1) throw new Error(`The chart has "${key}" of ${block.source} not exactly once.`)
  return out
}

const named = (values: string, block: RegExp, { image }: Image) => {
  const [repository, digest] = image.split('@') as [string, string]
  return filled(filled(values, block, 'repository', repository), block, 'digest', digest)
}

/** Every image of an installation, with its digest. */
export function imageList({ version, runtime, box, browser, office, workbenches }: Release): string {
  const about = (name: string, { image, parts }: Image) => [
    `#   docker buildx imagetools create --tag <your registry>/${name}:${version} ${image}`,
    image,
    '# It consists of:',
    ...Object.entries(parts).map(([processor, digest]) => `#   ${processor.padEnd(12)} ${image.split('@')[0]}@${digest}`),
  ]
  return [
    `# Every image that Nexgile agents ${version} needs. Nothing else is loaded while it is installed or while it runs.`,
    '# Each line without "#" is one that the chart names. Copy it with all its processors, and its digest stays the same.',
    '',
    '# The Runtime with its Console:',
    ...about('agent-runtime', runtime),
    '',
    '# The sealed box in which programs run. Only an installation with "boxes.enabled: true" needs it:',
    ...about('agent-box', box),
    '',
    '# The sealed box with a browser, in which agents open pages. Only an installation with "browser.enabled: true" needs it:',
    ...about('agent-browser', browser),
    '',
    '# The service that opens files of old Office programs, such as .doc and .xls. Only an installation with "office.enabled: true" needs it:',
    ...about('agent-office', office),
    '',
    '# The sealed boxes in which agents work with a shell. Only an installation with "workbenches.enabled: true" needs them, and of them only what its agents use:',
    ...WORKBENCHES.flatMap((name) => about(`agent-workbench-${name}`, workbenches[name])),
    '',
  ].join('\n')
}

/** Writes the folder `<out>/nexgile-agents`, which `helm package` takes. */
export function writeChart(release: Release, out: string): string {
  if (!VERSION.test(release.version)) throw new Error(`"${release.version}" is no version such as 1.4.0.`)
  for (const { image, parts } of [release.runtime, release.box, release.browser, release.office, ...WORKBENCHES.map((name) => release.workbenches[name])]) {
    const [repository, digest] = image.split('@')
    if (!repository || !DIGEST.test(digest ?? '')) throw new Error(`"${image}" has to be named by its digest: <registry>/<name>@sha256:<64 hex>.`)
    for (const [processor, one] of Object.entries(parts)) if (!DIGEST.test(one)) throw new Error(`${repository} for ${processor} has no digest.`)
  }
  const folder = join(out, 'nexgile-agents')
  mkdirSync(out, { recursive: true })
  cpSync(join(import.meta.dir, 'chart'), folder, { recursive: true })
  const chart = join(folder, 'Chart.yaml')
  // one number for all: a chart belongs to the images that stand in it
  writeFileSync(chart, `${readFileSync(chart, 'utf8').replace(/^version: .*$/m, `version: ${release.version}`)}appVersion: "${release.version}"\n`)
  const values = join(folder, 'values.yaml')
  const block = (name: string) => new RegExp(`^${name}:\\n(?:[ #].*\\n|\\n)+`, 'm')
  const workbench = (name: string) => new RegExp(`(?<=^workbenches:\\n(?:[ #].*\\n)*)    ${name}:\\n(?:      .*\\n)+`, 'm')
  const filledIn: Array<[RegExp, Image]> = [
    [block('image'), release.runtime], [block('boxes'), release.box], [block('browser'), release.browser], [block('office'), release.office],
    ...WORKBENCHES.map((name): [RegExp, Image] => [workbench(name), release.workbenches[name]]),
  ]
  writeFileSync(values, filledIn.reduce((text, [where, image]) => named(text, where, image), readFileSync(values, 'utf8')))
  writeFileSync(join(folder, 'images.txt'), imageList(release))
  return folder
}

if (import.meta.main) {
  const one = { type: 'string' } as const
  const each = { type: 'string', multiple: true } as const
  const { values } = parseArgs({ options: { version: one, image: one, part: each, 'box-image': one, 'box-part': each, 'browser-image': one, 'browser-part': each, 'office-image': one, 'office-part': each, 'workbench-image': each, 'workbench-part': each, out: one } })
  const { version, image, part = [], 'box-image': boxImage, 'box-part': boxPart = [], 'browser-image': browserImage, 'browser-part': browserPart = [], 'office-image': officeImage, 'office-part': officePart = [], 'workbench-image': benchImages = [], 'workbench-part': benchParts = [], out } = values
  const parts = (words: string[]) => Object.fromEntries(words.map((word) => word.split('=') as [string, string]))
  if (!version || !image || !boxImage || !browserImage || !officeImage || !out || [part, boxPart, browserPart, officePart].some((all) => all.length === 0)) {
    throw new Error('Give --version, --image and --part (for each processor), the same with --box-image and --box-part, with --browser-image and --browser-part, and with --office-image and --office-part, and --out.')
  }
  const workbenches = Object.fromEntries(WORKBENCHES.map((name) => {
    const its = { image: benchImages.find((one) => one.includes(`/agent-workbench-${name}@`)), parts: benchParts.filter((one) => one.startsWith(`${name}=`)).map((one) => one.slice(name.length + 1)) }
    if (!its.image || its.parts.length === 0) throw new Error(`Give --workbench-image and --workbench-part (for each processor) for agent-workbench-${name}.`)
    return [name, { image: its.image, parts: parts(its.parts) }]
  })) as Release['workbenches']
  console.log(writeChart({ version, runtime: { image, parts: parts(part) }, box: { image: boxImage, parts: parts(boxPart) }, browser: { image: browserImage, parts: parts(browserPart) }, office: { image: officeImage, parts: parts(officePart) }, workbenches }, out))
}
