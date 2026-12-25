/**
 * Makes the chart of a release from ./chart (.github/workflows/agents-release.yml): the image stands in it by its digest, and a list
 * names every image that an installation needs, for companies that copy them into a registry of their own.
 *
 *   bun infra/agent-runtime/release.ts --version 1.4.0 --image <registry>/agent-runtime@sha256:… \
 *     --part linux/amd64=sha256:… --part linux/arm64=sha256:… --out dist
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const DIGEST = /^sha256:[0-9a-f]{64}$/
const VERSION = /^\d+\.\d+\.\d+(-[0-9a-z.-]+)?$/

export interface Release {
  version: string
  /** The image for every processor: `<registry>/<name>@sha256:…`. */
  image: string
  /** By processor, such as `linux/arm64`: the digest of its image. */
  parts: Record<string, string>
}

function replaced(text: string, from: string, to: string): string {
  if (text.split(from).length !== 2) throw new Error(`The chart has ${JSON.stringify(from)} not exactly once.`)
  return text.replace(from, () => to)
}

/** Every image of an installation, with its digest. */
export function imageList({ version, image, parts }: Release): string {
  const [repository] = image.split('@')
  return [
    `# Every image that Nexgile agents ${version} needs. Nothing else is loaded while it is installed or while it runs.`,
    `# The first line is the one that the chart names. Copy it with all its processors, and its digest stays the same:`,
    `#   docker buildx imagetools create --tag <your registry>/agent-runtime:${version} ${image}`,
    image,
    '# It consists of:',
    ...Object.entries(parts).map(([processor, digest]) => `#   ${processor.padEnd(12)} ${repository}@${digest}`),
    '',
  ].join('\n')
}

/** Writes the folder `<out>/nexgile-agents`, which `helm package` takes. */
export function writeChart(release: Release, out: string): string {
  const [repository, digest] = release.image.split('@')
  if (!VERSION.test(release.version)) throw new Error(`"${release.version}" is no version such as 1.4.0.`)
  if (!repository || !DIGEST.test(digest ?? '')) throw new Error('The image has to be named by its digest: <registry>/<name>@sha256:<64 hex>.')
  for (const [processor, one] of Object.entries(release.parts)) if (!DIGEST.test(one)) throw new Error(`The image for ${processor} has no digest.`)
  const folder = join(out, 'nexgile-agents')
  mkdirSync(out, { recursive: true })
  cpSync(join(import.meta.dir, 'chart'), folder, { recursive: true })
  const chart = join(folder, 'Chart.yaml')
  // one number for both: a chart belongs to the image that stands in it
  writeFileSync(chart, `${readFileSync(chart, 'utf8').replace(/^version: .*$/m, `version: ${release.version}`)}appVersion: "${release.version}"\n`)
  const values = join(folder, 'values.yaml')
  writeFileSync(values, replaced(replaced(readFileSync(values, 'utf8'), '  repository: ""\n', `  repository: ${repository}\n`), '  digest: ""\n', `  digest: ${digest}\n`))
  writeFileSync(join(folder, 'images.txt'), imageList(release))
  return folder
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { version: { type: 'string' }, image: { type: 'string' }, part: { type: 'string', multiple: true }, out: { type: 'string' } } })
  const { version, image, part = [], out } = values
  if (!version || !image || !out || part.length === 0) throw new Error('Give --version, --image, --part (for each processor) and --out.')
  console.log(writeChart({ version, image, parts: Object.fromEntries(part.map((one) => one.split('=') as [string, string])) }, out))
}
