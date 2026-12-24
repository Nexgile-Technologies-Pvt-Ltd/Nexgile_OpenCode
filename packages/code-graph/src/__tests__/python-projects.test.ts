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

interface Context { getAllFiles(): string[]; fileExists(file: string): boolean }
const { moduleNearby, moduleOfProject } = createRequire(import.meta.url)(join(dirname(host), 'python-projects.cjs')) as {
  moduleNearby(name: string, from: string, context: Context): string | null
  moduleOfProject(name: string, context: Context): string | null
}
const context = (files: string[]): Context => ({ getAllFiles: () => files, fileExists: (file: string) => files.includes(file) })

describe('where a module is that a program puts on the path when it starts', () => {
  const found = (name: string, from: string, ...files: string[]) => moduleNearby(name, from, context([from, ...files]))

  it('is in the lib folder of a plugin, also when that is a package', () => {
    expect(found('environ', 'packs/examples/actions/python/isprime.py', 'packs/examples/lib/environ.py', 'packs/examples/lib/__init__.py')).toBe('packs/examples/lib/environ.py')
    expect(found('environ', 'actions/isprime.py', 'lib/environ.py')).toBe('lib/environ.py')
  })
  it('is in the folder that the tests of a plugin try, or in the one that holds the package', () => {
    expect(found('dig', 'packs/linux/tests/test_dig.py', 'packs/linux/actions/dig.py')).toBe('packs/linux/actions/dig.py')
    expect(found('mgmt.unload', 'packs/packs/tests/test_unload.py', 'packs/packs/actions/mgmt/unload.py', 'packs/packs/actions/mgmt/__init__.py')).toBe('packs/packs/actions/mgmt/unload.py')
    expect(found('release.rules', 'plugins/release/register.py', 'plugins/release/rules.py', 'plugins/release/__init__.py')).toBe('plugins/release/rules.py')
  })
  it('is in the nearest one, and nowhere when that has two', () => {
    expect(found('helper', 'packs/a/tests/test_a.py', 'packs/a/actions/helper.py', 'packs/lib/helper.py')).toBe('packs/a/actions/helper.py')
    expect(found('helper', 'packs/a/tests/test_a.py', 'packs/a/actions/helper.py', 'packs/a/sensors/helper.py', 'packs/lib/helper.py')).toBeNull()
    expect(found('helper', 'packs/a/tests/test_a.py', 'packs/b/actions/helper.py')).toBeNull()
  })
  it('is no module inside a package, whose own name stands before it, and none of a folder at the top', () => {
    const PACKAGE = ['common/opscommon/__init__.py', 'common/opscommon/transport/__init__.py', 'common/opscommon/transport/kombu.py']
    expect(found('kombu', 'common/opscommon/debugging.py', ...PACKAGE)).toBeNull()
    expect(found('kombu', 'common/tests/test_transport.py', ...PACKAGE)).toBeNull()
    expect(found('jwt', 'app/auth.py', 'scripts/jwt.py')).toBeNull()
    expect(found('.environ', 'actions/isprime.py', 'lib/environ.py')).toBeNull()
    expect(found('isprime', 'actions/isprime.py')).toBeNull()
  })
})

describe('where a module of another project is', () => {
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
  'packs/examples/lib/__init__.py': '',
  'packs/examples/lib/environ.py': 'import os\n\n\ndef get_environ(name):\n    return os.environ.get(name)\n',
  'packs/examples/actions/isprime.py': 'from environ import get_environ\n\n\ndef run():\n    return get_environ("LIMIT")\n',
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
    const [clock, other, prepare, environ] = await ask(store, root, [
      ['nxgraph_callers', { symbol: 'now', file: 'common/opscommon/util/clock.py' }],
      ['nxgraph_callers', { symbol: 'now', file: 'api/opsapi/clock.py' }],
      ['nxgraph_callers', { symbol: 'prepare' }],
      ['nxgraph_callers', { symbol: 'get_environ' }],
    ])
    expect(clock).toContain('stamp (function) - common/opscommon/trace.py')
    expect(clock).toContain('tick (function) - reactor/opsreactor/timer.py')
    expect(clock).toContain('work (function) - reactor/opsreactor/worker.py')
    expect(other).not.toContain('reactor/')
    expect(prepare).not.toContain('check (function) - api/opsapi/check.py')
    expect(environ).toContain('run (function) - packs/examples/actions/isprime.py')
  }, 60_000)
})
