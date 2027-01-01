/**
 * OPS-03 step 2: the release rules of every image in infra/images.json (infra/image-rules.ts).
 *
 * The Dockerfile rules always run. The built-image rules need Docker and the images, so they run only with
 * NEXGILE_IMAGE_TESTS=1 (the `images` job of cloud-ci.yml sets it) and are skipped with the reason printed
 * otherwise. They test the images named by each entry's variable (NEXGILE_IMAGE_API, NEXGILE_IMAGE_RUNNER; defaults
 * nexgile/platform-api:dev and nexgile/cloud-runner:dev); NEXGILE_IMAGE_ONLY=<name> limits them to one image (one
 * image per CI job), and NEXGILE_IMAGE_REVISION is the commit the labels must name.
 *
 *   docker build -f infra/Dockerfile.api --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/platform-api:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=platform-api bun test ./infra/tests/image-rules.test.ts
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspaceManifests } from '../dockerfile-rules.ts'
import { checkBudget, dockerfileProblems, entryFolders, importsLeftOut, inspectProblems, labelPairs, leftOutBy, pageSourceProblems, platformOf, readImageList, ROOT, sourceCopyProblems, SOURCE_URL, workspaceFoldersLoadedBy, type InspectedImage } from '../image-rules.ts'
import { sumLayerSizes } from '../runner/check-image-size.ts'

const images = readImageList()
const manifests = workspaceManifests(ROOT)
const SHA = '0123456789abcdef0123456789abcdef01234567'
const DIGEST = `@sha256:${'c'.repeat(64)}`

describe('infra/images.json', () => {
  test('lists the API, extract, runner, backup and agent Runtime images, the sealed boxes for programs and with a browser, the Runtime with LibreOffice, and the four workbenches, each with a Dockerfile, a variable and a budget', () => {
    expect(images.map((i) => [i.name, i.dockerfile, i.imageEnv, i.defaultImage])).toEqual([
      ['platform-api', 'infra/Dockerfile.api', 'NEXGILE_IMAGE_API', 'nexgile/platform-api:dev'],
      ['knowledge-extract', 'infra/Dockerfile.api', 'NEXGILE_IMAGE_EXTRACT', 'nexgile/knowledge-extract:dev'],
      ['cloud-runner', 'infra/Dockerfile.runner', 'NEXGILE_IMAGE_RUNNER', 'nexgile/cloud-runner:dev'],
      ['backup', 'infra/Dockerfile.backup', 'NEXGILE_IMAGE_BACKUP', 'nexgile/backup:dev'],
      ['agent-runtime', 'infra/Dockerfile.agent-runtime', 'NEXGILE_IMAGE_AGENT_RUNTIME', 'nexgile/agent-runtime:dev'],
      ['agent-box', 'infra/agent-runtime/box/Dockerfile', 'NEXGILE_IMAGE_AGENT_BOX', 'nexgile/agent-box:dev'],
      ['agent-browser', 'infra/agent-runtime/browser/Dockerfile', 'NEXGILE_IMAGE_AGENT_BROWSER', 'nexgile/agent-browser:dev'],
      ['agent-office', 'infra/Dockerfile.agent-runtime', 'NEXGILE_IMAGE_AGENT_OFFICE', 'nexgile/agent-office:dev'],
      ['agent-workbench-general', 'infra/agent-runtime/workbench/Dockerfile', 'NEXGILE_IMAGE_AGENT_WORKBENCH_GENERAL', 'nexgile/agent-workbench-general:dev'],
      ['agent-workbench-python', 'infra/agent-runtime/workbench/Dockerfile', 'NEXGILE_IMAGE_AGENT_WORKBENCH_PYTHON', 'nexgile/agent-workbench-python:dev'],
      ['agent-workbench-node', 'infra/agent-runtime/workbench/Dockerfile', 'NEXGILE_IMAGE_AGENT_WORKBENCH_NODE', 'nexgile/agent-workbench-node:dev'],
      ['agent-workbench-java', 'infra/agent-runtime/workbench/Dockerfile', 'NEXGILE_IMAGE_AGENT_WORKBENCH_JAVA', 'nexgile/agent-workbench-java:dev'],
    ])
  })

  test('refuses a bad list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-images-'))
    try {
      const write = (images: unknown) => {
        writeFileSync(join(dir, 'images.json'), JSON.stringify({ images }))
        return () => readImageList(join(dir, 'images.json'))
      }
      const ok = { name: 'x', dockerfile: 'infra/Dockerfile.api', imageEnv: 'NEXGILE_IMAGE_X', defaultImage: 'x:dev', maxBytes: 1 }
      expect(write([])).toThrow('non-empty "images" array')
      expect(write([ok, ok])).toThrow('listed twice')
      expect(write([{ ...ok, dockerfile: 'infra/Dockerfile.nope' }])).toThrow('does not exist')
      expect(write([{ ...ok, imageEnv: 'IMAGE_X' }])).toThrow('NEXGILE_IMAGE_<NAME>')
      expect(write([{ ...ok, sizeRecord: 'infra/runner/image-size.json' }])).toThrow('exactly one of')
      expect(write([{ ...ok, maxBytes: undefined }])).toThrow('exactly one of')
      expect(write([{ ...ok, maxBytes: -5 }])).toThrow('positive whole number')
      expect(write([{ ...ok, name: 'Platform API' }])).toThrow('lower case')
      expect(write([{ ...ok, workspace: true }])).toThrow('"workspace" can only be false')
      for (const buildArgs of [{ office: 'x' }, { OFFICE: 1 }, { OFFICE: '' }]) expect(write([{ ...ok, buildArgs }])).toThrow('"buildArgs" must be')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the Dockerfile of each image', () => {
  for (const image of images) {
    test(`${image.dockerfile}: manifests, digests, non-root numeric USER, HEALTHCHECK, OCI labels`, () => {
      expect(dockerfileProblems(readFileSync(join(ROOT, image.dockerfile), 'utf8'), image.workspace === false ? null : manifests)).toEqual([])
    })
  }

  test('the API image copies the sources of every workspace package platform-api loads', () => {
    const api = readFileSync(join(ROOT, 'infra/Dockerfile.api'), 'utf8')
    expect(sourceCopyProblems(api, 'apps/platform-api')).toEqual([])
    // What broke on main: platform-api imports @nexgile/server-core, whose sources were not in the image.
    const before = api.replace('COPY packages/server-core/src packages/server-core/src\n', '')
    expect(sourceCopyProblems(before, 'apps/platform-api')).toEqual(['apps/platform-api loads packages/server-core, but the final stage does not copy packages/server-core/src'])
    expect(workspaceFoldersLoadedBy('apps/platform-api')).toContain('packages/server-core')
    expect(entryFolders('packages/agent-resources')).toEqual(['resources', 'src'])
    // DSK-14: packages/curry replaces the npm curry through the root overrides, and bash-parser loads it at run time.
    expect(workspaceFoldersLoadedBy('apps/platform-api')).toContain('packages/curry')
    expect(sourceCopyProblems(api.replace('COPY packages/curry/src packages/curry/src\n', ''), 'apps/platform-api')).toEqual(['apps/platform-api loads packages/curry, but the final stage does not copy packages/curry/src'])
    // BTN-3: of the released buttons the service reads the list alone, so the file is enough, and it has to be there.
    const LIST = 'packages/feedback-button/released/versions.json'
    expect(api).not.toContain('COPY packages/feedback-button/released packages/')
    expect(sourceCopyProblems(api.replace(`COPY ${LIST} ${LIST}\n`, ''), 'apps/platform-api')).toEqual(['apps/platform-api loads packages/feedback-button, but the final stage does not copy packages/feedback-button/released'])
    // A COPY in an earlier stage does not reach the final image.
    expect(sourceCopyProblems(`FROM x AS a\nCOPY packages/db/src packages/db/src\nFROM y\n`, 'packages/db')).toContain('packages/db loads packages/db, but the final stage does not copy packages/db/src')
  })

  test('.dockerignore leaves out tests only, and no file that a program of an image imports', () => {
    const ignore = readFileSync(join(ROOT, '.dockerignore'), 'utf8')
    const programs = ['apps/platform-api', 'apps/cloud-runner', 'packages/agent-runtime']
    const folders = [...new Set(programs.flatMap((p) => [p, ...workspaceFoldersLoadedBy(p)]))]
    expect(importsLeftOut(folders, ignore)).toEqual([])
    const isOut = leftOutBy(ignore)
    expect(['apps/platform-api/src/studio/tests/routes.ts', 'apps/platform-api/src/http/__tests__/app.test.ts', 'apps/platform-api/src/config.test.ts', 'apps/platform-api/test/helpers/db.ts', 'infra/tests/image-rules.test.ts', 'docs/agents/runtime.md', 'docs/agents/expressions.md', 'node_modules/x/index.js', 'CLAUDE.md', 'packages/shared/CLAUDE.md'].map(isOut)).toEqual([false, true, true, true, true, true, false, true, true, true])
    // What broke the image on main: Studio keeps its saved tests in a folder called tests, and the service stopped at its first import.
    expect(importsLeftOut(['apps/platform-api'], ignore.replace('!**/src/**/tests/\n', ''))).toContain('apps/platform-api/src/handlers.ts imports apps/platform-api/src/studio/tests/routes.ts, which .dockerignore leaves out')
    // It reads the sources of every package that a program loads: 7 seconds on GitHub's machine, right after the images were built.
  }, 60_000)

  test('.dockerignore lets in everything that an image copies from this repository', () => {
    const ignore = readFileSync(join(ROOT, '.dockerignore'), 'utf8')
    const copied = (dockerfile: string): string[] =>
      [...readFileSync(join(ROOT, dockerfile), 'utf8').replaceAll('\\\n', ' ').matchAll(/^COPY (?!--from)(.+)$/gm)].flatMap(([, line]) => line!.split(/\s+/).filter((part) => part !== '' && !part.startsWith('--')).slice(0, -1))
    const leftOut = (given: string): string[] => {
      const isOut = leftOutBy(given)
      // an image with a list of its own beside its Dockerfile has a test of its own
      const ofRoot = [...new Set(images.map(({ dockerfile }) => dockerfile))].filter((one) => !existsSync(join(ROOT, `${one}.dockerignore`)))
      return ofRoot.flatMap((one) => copied(one).filter((path) => existsSync(join(ROOT, path)) && statSync(join(ROOT, path)).isFile() && isOut(path)).map((path) => `${one} copies ${path}`))
    }
    expect(leftOut(ignore)).toEqual([])
    // What broke the image on main: the Runtime got a second program of the box, and the list named only the first
    expect(leftOut(ignore.replace('!infra/agent-runtime/box/outside.py\n', ''))).toEqual(['infra/Dockerfile.agent-runtime copies infra/agent-runtime/box/outside.py'])
  })

  test('SHP-1: the image of the agent Runtime copies the sources of every workspace package that the program loads', () => {
    // The three that it does not load: the bench of the ontology is a script, curry replaces an npm package that the Runtime does not have, and the made-up rows of data-across are for tests.
    expect(sourceCopyProblems(readFileSync(join(ROOT, 'infra/Dockerfile.agent-runtime'), 'utf8'), 'apps/agent-runtime').map((p) => p.split('copy ')[1])).toEqual(['packages/agent-ontology/bench', 'packages/curry/src', 'packages/data-across/bench'])
  })

  test('the image of the agent Runtime has every source that the pages of the Console are built from', () => {
    const text = readFileSync(join(ROOT, 'infra/Dockerfile.agent-runtime'), 'utf8')
    expect(pageSourceProblems(text, 'console', 'apps/agent-console/src/main.tsx')).toEqual([])
    // What broke the image on main: the tours of the Console lie in the package of the parts that it shares with Studio.
    expect(pageSourceProblems(text.replace('COPY packages/ui/src packages/ui/src\n', 'COPY packages/ui/src/styles packages/ui/src/styles\n'), 'console', 'apps/agent-console/src/main.tsx')).toContain('packages/ui/src/components/tour/index.ts')
  })

  test('DRD-11, DRD-14: the build arguments of an image are arguments of its Dockerfile; only the extract image has the speech models, and LibreOffice is in that one and in agent-office', () => {
    for (const image of images) for (const name of Object.keys(image.buildArgs ?? {})) expect(readFileSync(join(ROOT, image.dockerfile), 'utf8')).toMatch(new RegExp(`^ARG ${name}=`, 'm'))
    for (const [name, those] of [['OFFICE', ['knowledge-extract', 'agent-office']], ['SPEECH', ['knowledge-extract']]] as const) {
      expect(images.filter((i) => i.buildArgs?.[name]).map((i) => i.name)).toEqual([...those])
      expect(readFileSync(join(ROOT, 'infra/Dockerfile.api'), 'utf8')).toContain(`ARG ${name}=none\n`)
    }
  })

  test('both images use the same Bun base image digest (one Dependabot update moves both)', () => {
    const bun = (file: string) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/g)].map((m) => m[0])
    const all = new Set([...bun('infra/Dockerfile.api'), ...bun('infra/Dockerfile.runner')])
    expect(all.size).toBe(1)
  })
})

describe('the Dockerfile rules on fixtures', () => {
  const good = (body: string) =>
    `FROM debian:13${DIGEST}\nUSER 1000:1000\n${body}\nARG GIT_SHA=unknown\nLABEL org.opencontainers.image.source="${SOURCE_URL}" \\\n  org.opencontainers.image.revision="\${GIT_SHA}" \\\n  org.opencontainers.image.licenses="Apache-2.0"\n`
  const rules = (text: string) => dockerfileProblems(text, []).filter((p) => !p.includes('deps stage') && p !== 'no stage named deps')

  test('a complete final stage passes', () => {
    expect(rules(good('HEALTHCHECK CMD ["true"]'))).toEqual([])
  })

  test('no HEALTHCHECK, or HEALTHCHECK NONE, fails', () => {
    expect(rules(good(''))).toEqual(['the final stage has no HEALTHCHECK'])
    expect(rules(good('HEALTHCHECK NONE'))).toEqual(['line 3: HEALTHCHECK NONE turns the health check off'])
  })

  test('a RUN whose first command can fail without ending the build', () => {
    const run = (script: string) => rules(good(`HEALTHCHECK CMD ["true"]\nRUN --mount=type=secret,id=extra_ca \\\n  ${script}`)).map((problem) => problem.split(':')[0])
    const ca = 'if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi;'
    for (const script of [`${ca} bun install; rm -rf x`, 'apt-get update; true']) expect([script, run(script)]).toEqual([script, ['line 4']])
    for (const script of [`${ca} bun install`, `set -eu; ${ca} bun install; rm -rf x`, 'bun install && rm -rf x', '["sh", "-c", "a; b"]']) expect([script, run(script)]).toEqual([script, []])
  })

  test('a HEALTHCHECK or labels only in an earlier stage do not count', () => {
    const text = `FROM debian:13${DIGEST} AS build\nHEALTHCHECK CMD ["true"]\nLABEL org.opencontainers.image.licenses="MIT"\nFROM debian:13${DIGEST}\nUSER 1000\n`
    expect(rules(text)).toEqual([
      'the final stage has no HEALTHCHECK',
      'the final stage has no org.opencontainers.image.source label',
      'the final stage has no org.opencontainers.image.revision label',
      'the final stage has no org.opencontainers.image.licenses label',
    ])
  })

  test('a fixed revision, a revision from an undeclared ARG, and a wrong source fail', () => {
    expect(rules(good('HEALTHCHECK CMD ["true"]').replace('"${GIT_SHA}"', '"main"'))).toEqual([
      'org.opencontainers.image.revision is "main", not "${GIT_SHA}" (the build argument CI sets to the commit)',
    ])
    expect(rules(good('HEALTHCHECK CMD ["true"]').replace('ARG GIT_SHA=unknown\n', ''))).toEqual([
      'the final stage uses ${GIT_SHA} but has no ARG GIT_SHA after its FROM, so the label would be empty',
    ])
    expect(rules(good('HEALTHCHECK CMD ["true"]').replace(SOURCE_URL, 'https://github.com/someone/fork'))).toEqual([
      `org.opencontainers.image.source is https://github.com/someone/fork, not ${SOURCE_URL}`,
    ])
  })

  test('the shared rules apply to the API image too: the bug that broke its build on main', () => {
    const api = readFileSync(join(ROOT, 'infra/Dockerfile.api'), 'utf8')
    const before = api.replace('COPY packages/agent-resources/package.json packages/agent-resources/\n', '')
    expect(dockerfileProblems(before, manifests)).toEqual(['packages/agent-resources/package.json exists but the deps stage does not copy it'])
    const unpinned = api.replaceAll(/(oven\/bun:[0-9.]+-slim)@sha256:[0-9a-f]{64}/g, '$1')
    expect(dockerfileProblems(unpinned, manifests).filter((p) => p.includes('not pinned by digest'))).toHaveLength(4)
    expect(dockerfileProblems(api.replace('USER 1000:1000', 'USER bun'), manifests)[0]).toContain('USER bun is not a numeric uid')
    expect(dockerfileProblems(api.replace('USER 1000:1000', 'USER 0'), manifests)[0]).toContain('USER 0 is root')
  })

  test('labelPairs reads quoted and bare values', () => {
    expect([...labelPairs('a="x y" b=z c="q\\"r"')]).toEqual([
      ['a', 'x y'],
      ['b', 'z'],
      ['c', 'q\\"r'],
    ])
  })
})

describe('the built-image rules on fixtures', () => {
  const image = (config: NonNullable<InspectedImage['Config']>): InspectedImage => ({ Os: 'linux', Architecture: 'amd64', Config: config })
  const labels = { 'org.opencontainers.image.source': SOURCE_URL, 'org.opencontainers.image.revision': SHA, 'org.opencontainers.image.licenses': 'Apache-2.0' }
  const health = { Test: ['CMD', 'true'] }

  test('a good image passes, and the expected revision is compared', () => {
    expect(inspectProblems(image({ User: '1000:1000', Healthcheck: health, Labels: labels }), { expectedRevision: SHA })).toEqual([])
    expect(inspectProblems(image({ User: '1000', Healthcheck: health, Labels: labels }), { expectedRevision: 'f'.repeat(40) })).toEqual([
      `label org.opencontainers.image.revision is ${SHA}, but this build is of ${'f'.repeat(40)}`,
    ])
  })

  test('root in each spelling fails; a user name is resolved to its uid', () => {
    for (const user of ['', 'root', '0', '0:0', 'root:root']) {
      expect(inspectProblems(image({ User: user, Healthcheck: health, Labels: labels }))[0]).toStartWith('runs as root')
    }
    expect(inspectProblems(image({ User: 'bun', Healthcheck: health, Labels: labels }), { uidOf: () => 1000 })).toEqual([])
    expect(inspectProblems(image({ User: 'admin', Healthcheck: health, Labels: labels }), { uidOf: () => 0 })).toEqual(['runs as "admin", which is uid 0 (root)'])
    expect(inspectProblems(image({ User: 'ghost', Healthcheck: health, Labels: labels }), { uidOf: () => undefined })).toEqual(['runs as "ghost", whose uid could not be read'])
  })

  test('no health check, HEALTHCHECK NONE, missing labels and a placeholder revision fail', () => {
    expect(inspectProblems(image({ User: '1000', Healthcheck: null, Labels: labels }))).toEqual(['has no HEALTHCHECK'])
    expect(inspectProblems(image({ User: '1000', Healthcheck: { Test: ['NONE'] }, Labels: labels }))).toEqual(['has no HEALTHCHECK'])
    expect(inspectProblems(image({ User: '1000', Healthcheck: health, Labels: null }))).toEqual([
      `label org.opencontainers.image.source is null, not ${SOURCE_URL}`,
      'label org.opencontainers.image.revision is "", not a full git sha (build with --build-arg GIT_SHA=$(git rev-parse HEAD))',
      'label org.opencontainers.image.licenses is missing',
    ])
    expect(inspectProblems(image({ User: '1000', Healthcheck: health, Labels: { ...labels, 'org.opencontainers.image.revision': 'unknown' } }))[0]).toContain('is "unknown", not a full git sha')
  })

  test('budgets: maxBytes, and the runner record with its growth budget', () => {
    const api = images.find((i) => i.name === 'platform-api')!
    expect(checkBudget(api, 'linux/amd64', api.maxBytes!).ok).toBe(true)
    const over = checkBudget(api, 'linux/amd64', api.maxBytes! + 1)
    expect(over.ok).toBe(false)
    expect(over.message).toContain('1 bytes over')
    const runner = images.find((i) => i.name === 'cloud-runner')!
    const record = JSON.parse(readFileSync(join(ROOT, runner.sizeRecord!), 'utf8')) as { budgetPercent: number; platforms: Record<string, { bytes: number }> }
    const recorded = record.platforms['linux/amd64']!.bytes
    expect(checkBudget(runner, 'linux/amd64', recorded).ok).toBe(true)
    expect(checkBudget(runner, 'linux/amd64', Math.floor(recorded * (1 + record.budgetPercent / 100)) + 1).ok).toBe(false)
    expect(checkBudget(runner, 'linux/riscv64', 1).ok).toBe(false)
    expect(platformOf({ Os: 'linux', Architecture: 'arm64', Variant: 'v8' })).toBe('linux/arm64/v8')
  })
})

const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1'
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const selected = images.filter((i) => !ONLY || i.name === ONLY)
if (!ENABLED) {
  console.log('[image-rules] built-image tests skipped: set NEXGILE_IMAGE_TESTS=1 with Docker and the built images (docs/cloud/deploy.md, "Image release rules")')
}

function docker(args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw new Error(`docker could not run (${r.error.message}); NEXGILE_IMAGE_TESTS=1 needs Docker`)
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
}

describe.skipIf(!ENABLED)('the built images (NEXGILE_IMAGE_TESTS=1)', () => {
  test('NEXGILE_IMAGE_ONLY names an image of the list', () => {
    expect(selected.length).toBeGreaterThan(0)
  })

  for (const entry of selected) {
    const ref = process.env[entry.imageEnv] || entry.defaultImage
    test(`${entry.name} (${ref}): not root, HEALTHCHECK, OCI labels, within its budget`, () => {
      const inspected = docker(['image', 'inspect', ref])
      if (inspected.code !== 0) throw new Error(`${ref} is not in the local image store; build it first: docker build -f ${entry.dockerfile} --build-arg GIT_SHA=$(git rev-parse HEAD) -t ${ref} .`)
      const [config] = JSON.parse(inspected.stdout) as InspectedImage[]
      const problems = inspectProblems(config!, {
        ...(process.env.NEXGILE_IMAGE_REVISION ? { expectedRevision: process.env.NEXGILE_IMAGE_REVISION } : {}),
        uidOf: (user) => {
          const r = docker(['run', '--rm', '--network', 'none', '--entrypoint', 'id', '--user', user, ref, '-u'])
          return r.code === 0 && /^\d+$/.test(r.stdout.trim()) ? Number(r.stdout.trim()) : undefined
        },
      })
      const history = docker(['history', '--human=false', '--format', '{{.Size}}', ref])
      if (history.code !== 0) throw new Error(`docker history ${ref} failed: ${history.stderr.trim()}`)
      const budget = checkBudget(entry, platformOf(config!), sumLayerSizes(history.stdout))
      console.log(`[image-rules] ${budget.message}`)
      if (!budget.ok) problems.push(budget.message)
      expect(problems).toEqual([])
    }, 120_000)
  }
})
