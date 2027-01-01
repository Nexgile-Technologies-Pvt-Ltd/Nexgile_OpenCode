/**
 * OPS-14 (#475): LICENSE, NOTICE, TRADEMARK.md and THIRD_PARTY_LICENSES.txt in /usr/share/doc/nexgile of every image,
 * and the four OCI labels (infra/image-notices.ts).
 *
 * The Dockerfile rules and infra/notices/debian-packages.sh (on this machine's own Debian packages, where it has
 * dpkg) always run. The built-image checks need Docker and the images, so they run only with NEXGILE_IMAGE_TESTS=1
 * (the `images` job of cloud-ci.yml sets it) and are skipped with the reason printed otherwise; they test the images
 * named by NEXGILE_IMAGE_API and NEXGILE_IMAGE_RUNNER (defaults nexgile/platform-api:dev and nexgile/cloud-runner:dev),
 * one of them with NEXGILE_IMAGE_ONLY=<name>, as image-rules.test.ts does.
 *
 *   docker build -f infra/Dockerfile.api -t nexgile/platform-api:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=platform-api bun test ./infra/tests/image-notices.test.ts
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseThirdPartyList, renderThirdPartyList } from '../../scripts/licenses/collect.ts'
import { builtNoticeProblems, COLLECTOR_FILES, DEBIAN_SCRIPT, IMAGE_APPS, NOTICE_DIR, NOTICE_FILES, noticeDockerfileProblems, ownNoticeDockerfileProblems, VENDOR } from '../image-notices.ts'
import { readImageList, ROOT, SOURCE_URL } from '../image-rules.ts'

const images = readImageList()
const repository = Object.fromEntries(['LICENSE', 'NOTICE', 'TRADEMARK.md'].map(file => [file, readFileSync(join(ROOT, file), 'utf8')]))
const LABELS = {
  'org.opencontainers.image.licenses': 'Apache-2.0',
  'org.opencontainers.image.vendor': VENDOR,
  'org.opencontainers.image.source': SOURCE_URL,
  'org.opencontainers.image.title': 'Nexgile cloud runner',
  'org.opencontainers.image.url': SOURCE_URL,
  'org.opencontainers.image.description': 'Nexgile cloud runner, the sandbox in which a Nexgile Cloud workspace runs its agents',
}

describe('the Dockerfile of each image', () => {
  test('every image of infra/images.json has an app to list', () => {
    expect(images.filter(image => image.workspace !== false).map(image => image.name).sort()).toEqual(Object.keys(IMAGE_APPS).sort())
  })

  for (const image of images) {
    test(`${image.dockerfile}: the collector's stage, ${NOTICE_DIR}, the Debian packages last, the four OCI labels`, () => {
      const text = readFileSync(join(ROOT, image.dockerfile), 'utf8')
      expect(image.workspace === false ? ownNoticeDockerfileProblems(text) : noticeDockerfileProblems(text, IMAGE_APPS[image.name]!)).toEqual([])
    })
  }

  test('.dockerignore keeps the notices, the collector and the Debian listing in the build context', () => {
    const ignore = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'))
    for (const file of COLLECTOR_FILES) {
      expect({ file, ignored: ignore.some(pattern => pattern === file || pattern === `/${file}` || file.startsWith(pattern.replace(/^\//, '').replace(/\/$/, '') + '/')) }).toEqual({ file, ignored: false })
    }
    // infra/ is ignored as a whole; the listing is let back in
    expect(ignore).toContain('infra/')
    expect(ignore).toContain(`!${DEBIAN_SCRIPT}`)
  })
})

describe('the Dockerfile rules on fixtures', () => {
  const good = (overrides: { files?: string; collect?: string; copy?: string; listing?: string; after?: string; labels?: string } = {}) => [
    'FROM oven/bun:1.3.10-slim@sha256:' + 'a'.repeat(64) + ' AS deps',
    'RUN bun install --production',
    'FROM deps AS notices',
    'COPY LICENSE NOTICE TRADEMARK.md /app/',
    overrides.files ?? 'COPY scripts/licenses/collect.ts scripts/licenses/python-kit.ts scripts/licenses/spdx.ts scripts/licenses/policy.json scripts/licenses/binaries.json /app/scripts/licenses/',
    'COPY scripts/licenses/texts/ /app/scripts/licenses/texts/',
    overrides.collect ?? 'RUN bun /app/scripts/licenses/collect.ts --entry apps/platform-api --check --out /licenses',
    'FROM oven/bun:1.3.10-slim@sha256:' + 'a'.repeat(64),
    'RUN apt-get update && apt-get upgrade -y',
    overrides.copy ?? `COPY --from=notices /licenses/ ${NOTICE_DIR}/`,
    overrides.listing ?? `RUN --mount=type=bind,source=${DEBIAN_SCRIPT},target=/tmp/d.sh \\\n    sh /tmp/d.sh ${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt`,
    overrides.after ?? 'USER 1000:1000',
    overrides.labels ?? `LABEL org.opencontainers.image.source="${SOURCE_URL}" org.opencontainers.image.licenses="Apache-2.0" org.opencontainers.image.vendor="${VENDOR}" org.opencontainers.image.title="Nexgile platform API" org.opencontainers.image.url="${SOURCE_URL}" org.opencontainers.image.description="Nexgile platform API, for Nexgile Cloud and Specs"`,
  ].join('\n')

  test('a complete Dockerfile passes', () => {
    expect(noticeDockerfileProblems(good(), 'apps/platform-api')).toEqual([])
  })

  test('the collector: the wrong app, no --check, no /licenses', () => {
    expect(noticeDockerfileProblems(good(), 'apps/cloud-runner')).toEqual(['line 7: the collector does not list apps/cloud-runner (--entry apps/cloud-runner)'])
    expect(noticeDockerfileProblems(good({ collect: 'RUN bun /app/scripts/licenses/collect.ts --entry apps/platform-api --out /tmp/x' }), 'apps/platform-api')).toEqual([
      'line 7: the collector runs without --check, so a denied licence would not fail the build',
      'line 7: the collector does not write to /licenses (--out /licenses)',
    ])
    expect(noticeDockerfileProblems(good({ collect: 'RUN true' }), 'apps/platform-api')).toEqual(['no stage runs scripts/licenses/collect.ts', `the final stage does not copy /licenses from the collector's stage to ${NOTICE_DIR}/`])
  })

  test('the files of the collector: each one that it loads', () => {
    expect(COLLECTOR_FILES).toContain('scripts/licenses/python-kit.ts')
    expect(noticeDockerfileProblems(good({ files: 'COPY scripts/licenses/collect.ts scripts/licenses/spdx.ts scripts/licenses/policy.json scripts/licenses/binaries.json /app/scripts/licenses/' }), 'apps/platform-api')).toEqual(['the notices stage does not copy scripts/licenses/python-kit.ts'])
  })

  test('the copy, the Debian listing and a package installed after it', () => {
    expect(noticeDockerfileProblems(good({ copy: 'COPY LICENSE /usr/share/doc/nexgile-runner/' }), 'apps/platform-api')).toEqual([`the final stage does not copy /licenses from the collector's stage to ${NOTICE_DIR}/`])
    expect(noticeDockerfileProblems(good({ listing: 'RUN true' }), 'apps/platform-api')).toEqual([`the final stage does not run ${DEBIAN_SCRIPT}`])
    expect(noticeDockerfileProblems(good({ after: 'RUN apt-get update && apt-get install -y curl' }), 'apps/platform-api')).toEqual(['line 13 installs Debian packages after the listing (line 11), so they would be missing from it'])
    expect(noticeDockerfileProblems(good({ after: 'RUN node cli.js install --with-deps chromium' }), 'apps/platform-api')).toHaveLength(1)
  })

  test('the OCI labels: the four of the issue, and our own url and description', () => {
    expect(noticeDockerfileProblems(good({ labels: `LABEL org.opencontainers.image.source="https://example.com" org.opencontainers.image.licenses="MIT"` }), 'apps/platform-api')).toEqual([
      'label org.opencontainers.image.licenses is "MIT", not "Apache-2.0"',
      `label org.opencontainers.image.vendor is null, not "${VENDOR}"`,
      `label org.opencontainers.image.source is "https://example.com", not ${SOURCE_URL}`,
      'label org.opencontainers.image.title is missing',
      `label org.opencontainers.image.url is null, not ${SOURCE_URL}`,
      'label org.opencontainers.image.description is null, not one that names Nexgile',
    ])
  })
})

describe('the Dockerfile rules of an image without a package of this repository', () => {
  const box = readFileSync(join(ROOT, 'infra/agent-runtime/box/Dockerfile'), 'utf8')
  test('our three texts, its own list, and the labels', () => {
    expect(ownNoticeDockerfileProblems(box)).toEqual([])
    expect(ownNoticeDockerfileProblems(box.replace('COPY LICENSE NOTICE TRADEMARK.md /licenses/', 'COPY LICENSE /licenses/'))).toEqual(['the python stage does not copy LICENSE, NOTICE and TRADEMARK.md to /licenses'])
    expect(ownNoticeDockerfileProblems(box.replace(`/licenses/ ${NOTICE_DIR}/`, '/licenses/ /tmp/'))).toEqual([`the final stage does not copy /licenses to ${NOTICE_DIR}/`])
    expect(ownNoticeDockerfileProblems(box.replace(VENDOR, 'Someone'))).toHaveLength(1)
  })
})

describe('the built-image rules on fixtures', () => {
  const list = renderThirdPartyList([{ name: '@anthropic-ai/claude-agent-sdk', version: '0.3.354', licence: 'SEE LICENSE IN README.md', source: 'resource', texts: [{ file: 'README.md', text: 'Terms' }] }], { intro: ['Intro'] })
    + '\n' + '='.repeat(80) + '\nDebian packages: 2\n' + '='.repeat(80) + '\n\nbase-files 13.8: /usr/share/doc/base-files/copyright\ntini 0.19.0-3: /usr/share/doc/tini/copyright\n'
  const files = { ...repository, 'THIRD_PARTY_LICENSES.txt': list }

  test('a complete image passes', () => {
    expect(builtNoticeProblems({ files, labels: LABELS }, repository, ['@anthropic-ai/claude-agent-sdk'])).toEqual([])
  })

  test('a missing or different file, a list without the SDK or the Debian packages, a missing label', () => {
    const problems = builtNoticeProblems({
      files: { ...files, NOTICE: null, 'TRADEMARK.md': 'changed', 'THIRD_PARTY_LICENSES.txt': list.replace(/Debian packages: 2/, 'Debian packages: 0') },
      labels: { ...LABELS, 'org.opencontainers.image.vendor': 'Someone' },
    }, repository, ['@anthropic-ai/claude-agent-sdk', 'missing-pkg'])
    expect(problems).toEqual([
      `${NOTICE_DIR}/NOTICE is missing`,
      `${NOTICE_DIR}/TRADEMARK.md differs from the repository's TRADEMARK.md`,
      `${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not list missing-pkg`,
      `${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not list the Debian packages (${DEBIAN_SCRIPT})`,
      `label org.opencontainers.image.vendor is "Someone", not "${VENDOR}"`,
    ])
  })

  test('an image with none of our packages names what it holds beside the programs of Debian', () => {
    const debian = `${'='.repeat(80)}\nDebian packages: 2\n${'='.repeat(80)}\n\ngit 1:2.47.3: /usr/share/doc/git/copyright\n`
    const problems = (text: string, beside: string[]) => builtNoticeProblems({ files: { ...repository, 'THIRD_PARTY_LICENSES.txt': text }, labels: LABELS }, repository, { beside })
    const node = 'Node.js v22.24.0, with the notices of everything in it: /usr/share/doc/nexgile/nodejs/LICENSE\nnpm 10.9.9 and its packages: /usr/local/lib/node_modules/npm\n\n'
    expect(problems(debian, [])).toEqual([])
    expect(problems(node + debian, ['Node.js', 'npm'])).toEqual([])
    const missing = (name: string) => `${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not name ${name} with its version and the place of its licence`
    expect(problems(debian, ['Node.js', 'npm'])).toEqual([missing('Node.js'), missing('npm')])
    expect(problems(node.replace('10.9.9', '') + debian, ['Node.js', 'npm'])).toEqual([missing('npm')])
    expect(problems(node, ['Node.js', 'npm'])).toEqual([`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt does not list the Debian packages (${DEBIAN_SCRIPT})`])
    // every other image still has to list its npm packages
    expect(builtNoticeProblems({ files: { ...repository, 'THIRD_PARTY_LICENSES.txt': node + debian }, labels: LABELS }, repository)).toEqual([`${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt lists no npm package`])
  })

  test("the base image's own url and description, kept because the Dockerfile set none, fail", () => {
    const bun = { 'org.opencontainers.image.url': 'https://github.com/oven-sh/bun', 'org.opencontainers.image.description': 'Incredibly fast JavaScript runtime, bundler, test runner, and package manager – all in one' }
    expect(builtNoticeProblems({ files, labels: { ...LABELS, ...bun } }, repository)).toEqual([
      `label org.opencontainers.image.url is "https://github.com/oven-sh/bun", not ${SOURCE_URL}`,
      'label org.opencontainers.image.description is "Incredibly fast JavaScript runtime, bundler, test runner, and package manager – all in one", not one that names Nexgile',
    ])
  })
})

const hasDpkg = spawnSync('dpkg-query', ['--version']).status === 0
if (!hasDpkg) console.log(`[image-notices] ${DEBIAN_SCRIPT} cases skipped: this machine has no dpkg-query (the images and CI's Ubuntu runners do)`)

describe.skipIf(!hasDpkg)(`${DEBIAN_SCRIPT} (on this machine's packages)`, () => {
  const script = join(ROOT, DEBIAN_SCRIPT)
  const run = (file: string, env: Record<string, string> = {}) => spawnSync('sh', [script, file], { encoding: 'utf8', env: { ...process.env, ...env } })

  test('appends every installed package with its copyright file, after the npm list, which still parses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-debian-'))
    try {
      const file = join(dir, 'THIRD_PARTY_LICENSES.txt')
      const npm = renderThirdPartyList([{ name: 'plain-pkg', version: '1.0.0', licence: 'MIT', source: 'resource', texts: [{ file: 'LICENSE', text: 'MIT' }] }], { intro: ['Intro'] })
      writeFileSync(file, npm)
      const result = run(file)
      expect(result.status).toBe(0)
      const text = readFileSync(file, 'utf8')
      expect(text.startsWith(npm)).toBe(true)
      expect(parseThirdPartyList(text)).toEqual([{ name: 'plain-pkg', version: '1.0.0', licence: 'MIT' }])
      const count = Number(/^Debian packages: (\d+)$/m.exec(text)![1])
      const installed = spawnSync('sh', ['-c', "dpkg-query -W -f '${db:Status-Abbrev} ${Package}\\n' | awk '$1 == \"ii\"' | sort -u | wc -l"], { encoding: 'utf8' }).stdout.trim()
      expect(count).toBe(Number(installed))
      const lines = text.slice(text.indexOf('in this image.\n\n') + 'in this image.\n\n'.length).trimEnd().split('\n')
      expect(lines).toHaveLength(count)
      for (const line of lines) expect(line).toMatch(/^\S+ \S+: (\/usr\/share\/doc\/\S+\/copyright|no copyright file in this image)$/)
      expect(lines.some(line => /^dpkg \S+: \/usr\/share\/doc\/dpkg\/copyright$/.test(line))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('says when a package has no copyright file, and stops without the npm list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-debian-'))
    try {
      const file = join(dir, 'list.txt')
      writeFileSync(file, 'npm list\n')
      mkdirSync(join(dir, 'doc'))
      expect(run(file, { NEXGILE_DEBIAN_DOC_ROOT: join(dir, 'doc') }).status).toBe(0)
      expect(readFileSync(file, 'utf8')).toMatch(/^dpkg \S+: no copyright file in this image$/m)
      const missing = run(join(dir, 'none.txt'))
      expect(missing.status).toBe(1)
      expect(missing.stderr).toContain('is missing or empty (scripts/licenses/collect.ts writes it first)')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1'
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const selected = images.filter(image => !ONLY || image.name === ONLY)
if (!ENABLED) console.log('[image-notices] built-image tests skipped: set NEXGILE_IMAGE_TESTS=1 with Docker and the built images (docs/cloud/deploy.md, "Image release rules")')

function docker(args: string[]): { code: number; stdout: string; stderr: string } {
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw new Error(`docker could not run (${r.error.message}); NEXGILE_IMAGE_TESTS=1 needs Docker`)
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
}

/** The workbenches hold none of the npm packages that we install: programs of Debian, and these beside them (infra/agent-runtime/workbench/Dockerfile). */
const BESIDE_DEBIAN: Record<string, string[] | undefined> = {
  'agent-workbench-general': [],
  'agent-workbench-python': ['Python', 'pip'],
  'agent-workbench-node': ['Node.js', 'npm'],
  'agent-workbench-java': [],
}

describe.skipIf(!ENABLED)('the built images (NEXGILE_IMAGE_TESTS=1)', () => {
  for (const entry of selected) {
    const ref = process.env[entry.imageEnv] || entry.defaultImage
    test(`${entry.name} (${ref}): ${NOTICE_FILES.join(', ')} in ${NOTICE_DIR}, and the four OCI labels`, () => {
      const inspected = docker(['image', 'inspect', ref])
      if (inspected.code !== 0) throw new Error(`${ref} is not in the local image store; build it first: docker build -f ${entry.dockerfile} -t ${ref} .`)
      const [config] = JSON.parse(inspected.stdout) as Array<{ Config?: { Labels?: Record<string, string> | null } }>
      const files: Record<string, string | null> = {}
      for (const file of NOTICE_FILES) {
        // the sealed box has no `cat`
        const cat = entry.workspace === false ? ['/usr/local/bin/python3', ref, '-c', 'import sys; sys.stdout.write(open(sys.argv[1]).read())'] : ['cat', ref]
        const read = docker(['run', '--rm', '--network', 'none', '--entrypoint', ...cat, `${NOTICE_DIR}/${file}`])
        files[file] = read.code === 0 ? read.stdout : null
        if (read.code === 0) console.log(`[image-notices] ${entry.name}: ${NOTICE_DIR}/${file} (${read.stdout.length} bytes)`)
      }
      const list = files['THIRD_PARTY_LICENSES.txt']
      if (list) console.log(`[image-notices] ${entry.name}: ${parseThirdPartyList(list).length} packages, ${/^Debian packages: (\d+)$/m.exec(list)?.[1] ?? 0} Debian packages`)
      const beside = BESIDE_DEBIAN[entry.name]
      const packages = beside ? { beside } : entry.name === 'cloud-runner' ? ['@anthropic-ai/claude-agent-sdk'] : []
      expect(builtNoticeProblems({ files, labels: config?.Config?.Labels ?? {} }, repository, packages)).toEqual([])
    }, 120_000)
  }
})
