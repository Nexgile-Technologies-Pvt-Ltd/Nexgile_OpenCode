/**
 * OPS-06 (#496): infra/Dockerfile.backup, the image of the daily dump job and the drill's check, under the release rules of OPS-03
 * (infra/image-rules.ts) and OPS-14 (infra/image-notices.ts).
 *
 * The image is in infra/images.json, so cloud-ci.yml's `images` job builds it, holds it to the release rules and its
 * size budget, and makes its SBOM (cloud-ci-workflow.test.ts requires the workflow and the list to change together).
 *
 *   docker build -f infra/Dockerfile.backup --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/backup:dev .
 *   NEXGILE_IMAGE_TESTS=1 bun test ./infra/tests/backup-image.test.ts
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseDockerfile, workspaceManifests } from '../dockerfile-rules.ts'
import { noticeDockerfileProblems } from '../image-notices.ts'
import { dockerfileProblems, inspectProblems, readImageList, ROOT, type InspectedImage } from '../image-rules.ts'

const FILE = 'infra/Dockerfile.backup'
const text = readFileSync(join(ROOT, FILE), 'utf8')
// As image-rules.test.ts: cloud-ci.yml's `images` job builds one image per matrix entry and names it in
// NEXGILE_IMAGE_ONLY, so the backup image is checked only where it is built (or when no image is named)
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'backup')
const IMAGE = process.env.NEXGILE_IMAGE_BACKUP || 'nexgile/backup:dev'

/** The repository files a script imports, itself included, following relative imports (type-only ones left out). */
function localImports(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  const source = readFileSync(join(ROOT, file), 'utf8')
  // Repository paths with / on every system (path.relative gives \ on Windows)
  for (const m of source.matchAll(/^(?:import|export)\s+(?!type\b)[^'"]*?from\s+'(\.[^']+)'/gm)) localImports(relative(ROOT, resolve(dirname(join(ROOT, file)), m[1]!)).split(sep).join('/'), seen)
  return seen
}

describe(FILE, () => {
  test('manifests, digests, non-root numeric USER, HEALTHCHECK, OCI labels (the rules of every image)', () => {
    expect(dockerfileProblems(text, workspaceManifests(ROOT))).toEqual([])
  })

  test("the notices: the collector's stage, /usr/share/doc/nexgile, the Debian packages last, the four OCI labels", () => {
    expect(noticeDockerfileProblems(text, 'apps/platform-api')).toEqual([])
  })

  test('the official PostgreSQL 16 by digest, the major version the databases run, the same Bun as the other images, the job bundled, the base entrypoint dropped', () => {
    const from = parseDockerfile(text).filter((i) => i.keyword === 'FROM').map((i) => i.args.split(' ')[0]!)
    expect(from.at(-1)).toMatch(/^postgres:16@sha256:[0-9a-f]{64}$/)
    // pg_dump must be of the server's major version: the local stack's and staging's are 16 as well
    expect(readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8')).toMatch(/image: pgvector\/pgvector:[\d.]+-pg16-/)
    expect(readFileSync(join(ROOT, 'infra/fly/staging/db/Dockerfile'), 'utf8')).toMatch(/^FROM postgres:16\.\d+@sha256:/m)
    const bun = (file: string) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/g)].map((m) => m[0])
    expect(new Set([...bun(FILE), ...bun('infra/Dockerfile.api')]).size).toBe(1)
    expect(text).toContain('RUN bun build /app/infra/dr/dump-job.ts --target=bun --outfile=/out/dump-job.js')
    expect(text).toMatch(/^ENTRYPOINT \[\]$/m)
    expect(text).toMatch(/^CMD \["bun", "\/app\/dump-job.js"\]$/m)
    expect(text).toMatch(/^USER 999:999$/m)
    // The base image's gosu (a Go binary only its dropped entrypoint uses) is removed, so Trivy's gate does not hold it
    expect(text).toContain('rm -f /usr/local/bin/gosu')
  })

  test('.dockerignore lets in the jobs and the files they import, not their tests; the build copies each', () => {
    const ignore = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').map((l) => l.trim())
    expect(ignore.some((l) => l === '!infra/dr/' || l === '!infra/dr')).toBe(false)
    // The dump job stays small: its one import holds no import of its own
    expect([...localImports('infra/dr/dump-job.ts')].sort()).toEqual(['infra/dr/dump-job.ts', 'infra/dr/provider.ts'])
    expect(readFileSync(join(ROOT, 'infra/dr/provider.ts'), 'utf8')).not.toMatch(/^import /m)
    const files = new Set([...localImports('infra/dr/dump-job.ts'), ...localImports('infra/dr/drill.ts')])
    expect(files.has('infra/dr/verify-db.ts')).toBe(true)
    const copied = [...text.matchAll(/^COPY (?!--from)(.+) (\S+)\/$/gm)].flatMap((m) => m[1]!.split(' ').map((f) => f))
    for (const f of files) {
      // infra/ is ignored but for the files let in by name; the rest of the repository is in the context
      if (f.startsWith('infra/')) expect([f, ignore.includes(`!${f}`)]).toEqual([f, true])
      expect([f, copied.includes(f)]).toEqual([f, true])
    }
    expect(ignore).toContain('!infra/dr/tables.json')
    expect(text).toContain('RUN bun build /app/infra/dr/drill.ts --target=bun --outfile=/out/drill.js')
    expect(text).toContain('COPY packages/db/migrations /app/packages/db/migrations')
    expect(text).toContain('COPY infra/dr/tables.json /app/tables.json')
  })

  test('in infra/images.json, so cloud-ci.yml builds it and holds it to the release rules and its budget', () => {
    expect(readImageList().find((i) => i.name === 'backup')).toMatchObject({ dockerfile: 'infra/Dockerfile.backup', imageEnv: 'NEXGILE_IMAGE_BACKUP', defaultImage: 'nexgile/backup:dev' })
  })
})

// LNG-1.1 (#945): search by meaning needs the extension pgvector on the server, wherever the database comes from
describe('pgvector in the database images', () => {
  const compose = readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8')
  const staging = readFileSync(join(ROOT, 'infra/fly/staging/db/Dockerfile'), 'utf8')
  const image = /image: (pgvector\/pgvector:[\d.]+-pg16-trixie@sha256:[0-9a-f]{64})/.exec(compose)?.[1]

  test('the local stack runs an image with it, and a restore of the local stack runs the same one', () => {
    expect(image).toBeString()
    // the server of a point-in-time restore is started from the image of the stack's running container
    expect(readFileSync(join(ROOT, 'infra/dr/providers/local-pitr.ts'), 'utf8')).toContain('{{.Config.Image}}')
  })

  test("staging's server is the official image with the extension's files of that same image, and nothing is installed", () => {
    const steps = parseDockerfile(staging)
    expect(steps.filter((i) => i.keyword === 'FROM').map((i) => i.args)).toEqual([`${image} AS pgvector`, expect.stringMatching(/^postgres:16\.\d+@sha256:[0-9a-f]{64}$/)])
    const copied = steps.filter((i) => i.keyword === 'COPY' && i.args.startsWith('--from=pgvector')).map((i) => i.args)
    expect(copied).toHaveLength(2)
    expect(copied[0]).toContain('/usr/lib/postgresql/16/lib/vector.so')
    expect(copied[1]).toContain('vector.control')
    expect(copied[1]).toContain('vector--*.sql')
    expect(staging).not.toContain('apt-get')
  })
})

describe.skipIf(!ENABLED)(`the built image (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  test('not root, HEALTHCHECK, OCI labels; pg_dump 16 and the job run as the image user', () => {
    const inspect = spawnSync('docker', ['image', 'inspect', IMAGE], { encoding: 'utf8' })
    expect(inspect.status).toBe(0)
    const image = (JSON.parse(inspect.stdout) as InspectedImage[])[0]!
    expect(inspectProblems(image, process.env.NEXGILE_IMAGE_REVISION ? { expectedRevision: process.env.NEXGILE_IMAGE_REVISION } : {})).toEqual([])
    const version = spawnSync('docker', ['run', '--rm', IMAGE, 'pg_dump', '--version'], { encoding: 'utf8' })
    expect(version.stdout).toMatch(/^pg_dump \(PostgreSQL\) 16\./)
    const usage = spawnSync('docker', ['run', '--rm', IMAGE, 'bun', '/app/dump-job.js', '--bogus'], { encoding: 'utf8' })
    expect(usage.status).toBe(2)
    const settings = spawnSync('docker', ['run', '--rm', '-e', 'NEXGILE_ENV=staging', IMAGE], { encoding: 'utf8' })
    expect(settings.status).toBe(2)
    expect(settings.stderr).toContain('DATABASE_BACKUP_URL')
    const health = spawnSync('docker', ['run', '--rm', IMAGE, 'bun', '/app/dump-job.js', '--health'], { encoding: 'utf8' })
    expect(health.status).toBe(1)
    // The drill's check: a wrong setting is refused with exit 2, and the release's migrations and tables list are there
    const drill = spawnSync('docker', ['run', '--rm', '-e', 'NEXGILE_ENV=staging', IMAGE, 'bun', '/app/drill.js'], { encoding: 'utf8' })
    expect(drill.status).toBe(2)
    expect(drill.stderr + drill.stdout).toContain('DATABASE_BACKUP_URL')
    const files = spawnSync('docker', ['run', '--rm', IMAGE, 'sh', '-c', 'ls /app/packages/db/migrations | wc -l; test -s /app/tables.json && echo tables'], { encoding: 'utf8' })
    expect(Number(files.stdout.split('\n')[0])).toBeGreaterThan(80)
    expect(files.stdout).toContain('tables')
    const gosu = spawnSync('docker', ['run', '--rm', IMAGE, 'sh', '-c', 'test ! -e /usr/local/bin/gosu'], { encoding: 'utf8' })
    expect(gosu.status).toBe(0)
  }, 120_000)
})
