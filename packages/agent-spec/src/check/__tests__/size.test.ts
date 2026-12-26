/**
 * How much memory the check of a large package takes (#1661). To find the line of a mistake takes fifty times the size of a file, so only one
 * file is in memory in that form. With all 30 of this package it was a gigabyte.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

/**
 * Starts the child and says how much memory it took. It is a small process of its own, and not the test run, that starts the child: on Linux
 * a process reports at least the memory of the one that started it, and a test run with every test of this package holds more than the limit.
 */
const STARTER = `
  const { stdout, resourceUsage } = Bun.spawnSync([process.execPath, process.argv.at(-1)])
  console.log(JSON.stringify({ said: JSON.parse(stdout.toString()), megabytes: resourceUsage.maxRSS / 1024 / 1024 }))`

test('a package of 4 MB with a mistake in each large file is checked in less than 700 MB', () => {
  const { stdout } = Bun.spawnSync([process.execPath, '-e', STARTER, join(import.meta.dir, 'size-child.ts')])
  const { said, megabytes } = JSON.parse(stdout.toString()) as { said: unknown; megabytes: number }
  expect(said).toEqual({ errors: 30, lines: 30 })
  expect(megabytes).toBeLessThan(700)
  // the number is the child's own: the starter alone is far below this
  expect(megabytes).toBeGreaterThan(150)
}, 60_000)
