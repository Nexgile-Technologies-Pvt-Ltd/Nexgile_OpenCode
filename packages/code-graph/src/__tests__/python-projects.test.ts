/**
 * Python projects side by side in one repository, put together by a Makefile and not by their manifests: code of one
 * that uses a module of another is in the graph. A module that several projects have stays nobody's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ask, build, hasNode, host } from './helpers.ts'

const { moduleOfProject } = createRequire(import.meta.url)(join(dirname(host), 'python-projects.cjs')) as {
  moduleOfProject(name: string, context: { getAllFiles(): string[]; fileExists(file: string): boolean }): string | null
}

describe('where a module of another project is', () => {
  const context = (files: string[]) => ({ getAllFiles: () => files, fileExists: (file: string) => files.includes(file) })
  const found = (name: string, ...files: string[]) => moduleOfProject(name, context(files))
  const COMMON = ['common/setup.py', 'common/opscommon/__init__.py', 'common/opscommon/util/__init__.py', 'common/opscommon/util/clock.py']

  it('is in the project that has it: a module, a package, below src too', () => {
    expect(found('opscommon.util.clock', ...COMMON)).toBe('common/opscommon/util/clock.py')
    expect(found('opscommon.util', ...COMMON)).toBe('common/opscommon/util/__init__.py')
    expect(found('opsrules.match', 'rules/pyproject.toml', 'rules/src/opsrules/match.py')).toBe('rules/src/opsrules/match.py')
  })
  it('is nowhere without a project around it, further down in one, or when two have it', () => {
    expect(found('opscommon.util.clock', 'common/opscommon/util/clock.py')).toBeNull()
    expect(found('util.clock', ...COMMON)).toBeNull()
    expect(found('clock', ...COMMON)).toBeNull()
    expect(found('tests.base', 'a/setup.py', 'a/tests/base.py', 'b/setup.py', 'b/tests/base.py')).toBeNull()
    expect(found('tests.base', 'a/setup.py', 'a/tests/base.py', 'b/setup.py', 'b/tests/base/__init__.py')).toBeNull()
    expect(found('.clock', ...COMMON)).toBeNull()
  })
})

/** `now` is a name that a list of three packages has, so only the import says which one is meant. */
const FILES: Record<string, string> = {
  Makefile: 'test:\n\tPYTHONPATH=common:reactor:api pytest\n',
  'common/setup.py': "from setuptools import setup\nsetup(name='opscommon', packages=['opscommon'])\n",
  'common/opscommon/__init__.py': '',
  'common/opscommon/util/__init__.py': '',
  'common/opscommon/util/clock.py': 'import datetime\n\n\ndef now():\n    return datetime.datetime.utcnow()\n',
  'common/opscommon/trace.py': 'from opscommon.util import clock\n\n\ndef stamp():\n    return clock.now()\n',
  'common/tests/base.py': 'def prepare():\n    return 1\n',
  'reactor/setup.py': "from setuptools import setup\nsetup(name='opsreactor', packages=['opsreactor'], install_requires=['kombu'])\n",
  'reactor/opsreactor/__init__.py': '',
  'reactor/opsreactor/timer.py': 'from opscommon.util import clock as clock_util\n\n\ndef tick():\n    return clock_util.now()\n',
  'reactor/opsreactor/worker.py': 'from opscommon.util.clock import now\n\n\ndef work():\n    return now()\n',
  'reactor/tests/base.py': 'def prepare():\n    return 2\n',
  'api/setup.py': "from setuptools import setup\nsetup(name='opsapi', packages=['opsapi'])\n",
  'api/opsapi/__init__.py': '',
  'api/opsapi/clock.py': 'def now():\n    return 0\n',
  'api/opsapi/check.py': 'from tests.base import prepare\n\n\ndef check():\n    return prepare()\n',
}

describe.skipIf(!hasNode)('who uses a module of another project', () => {
  let dir: string
  let root: string

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-python-')))
    root = join(dir, 'ops')
    for (const [file, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    spawnSync('git', ['init', '-q'], { cwd: root })
    spawnSync('git', ['add', '.'], { cwd: root })
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('is in the graph, also when no manifest names the other project', async () => {
    const store = join(dir, 'store')
    expect(build({ root, store }).last).toMatchObject({ type: 'done' })
    const [clock, other, prepare] = await ask(store, root, [
      ['nxgraph_callers', { symbol: 'now', file: 'common/opscommon/util/clock.py' }],
      ['nxgraph_callers', { symbol: 'now', file: 'api/opsapi/clock.py' }],
      ['nxgraph_callers', { symbol: 'prepare' }],
    ])
    expect(clock).toContain('stamp (function) - common/opscommon/trace.py')
    expect(clock).toContain('tick (function) - reactor/opsreactor/timer.py')
    expect(clock).toContain('work (function) - reactor/opsreactor/worker.py')
    expect(other).not.toContain('reactor/')
    expect(prepare).not.toContain('check (function) - api/opsapi/check.py')
  }, 60_000)
})
