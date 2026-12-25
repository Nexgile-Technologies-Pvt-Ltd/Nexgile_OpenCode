/** All tests of this folder a second time in Node.js, on a built copy: a release that is signed in one of them is checked in the other. */
import { expect, test } from 'bun:test'
import { testInNode } from '../../../scripts/test-in-node.ts'

const version = Bun.which('node') ? Bun.spawnSync(['node', '--version']).stdout.toString().trim() : 'none'

test.skipIf(!(Number.parseInt(version.slice(1)) >= 22))(`the tests of this folder pass in Node.js (needs 22 or later, here is ${version})`, async () => {
  const { passed, failed, output } = await testInNode('src/release', [import.meta.path])
  if (failed !== 0) console.error(output)
  expect(failed).toBe(0)
  // A folder without tests would pass too
  expect(passed).toBeGreaterThan(100)
}, 120_000)
