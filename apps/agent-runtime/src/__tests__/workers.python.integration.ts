/**
 * The worker of the kit for Python (sdks/python, ADK-5) at the real Runtime, with the tests that every worker has to pass. Against the played
 * one, each version of Python has them too, and `async` functions: scripts/__tests__/python-worker.test.ts.
 */
import { join, resolve } from 'node:path'
import { started, workerTests } from '@nexgile/adk/worker/__tests__'
import { RealRuntime } from './real-runtime.ts'

const SDK = resolve(import.meta.dir, '../../../../sdks/python')

/** A Python that the kit runs on: 3.11 or later. The kit needs nothing installed. */
const python = ['python3', 'python'].map((name) => Bun.which(name)).find((found) => found && Bun.spawnSync([found, '-c', 'import sys; sys.exit(sys.version_info < (3, 11))']).exitCode === 0)
if (!python) console.warn('workers.python.integration.ts: no Python 3.11 or later is installed, so its worker was not tried at the real Runtime.')
else {
  const env = { PYTHONPATH: join(SDK, 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }
  workerTests('Python, with the real Runtime', (more) => started([python, join(SDK, 'tests/probe_worker.py')], { ...env, ...more }), { runtime: (times) => RealRuntime.start(times) })
}
