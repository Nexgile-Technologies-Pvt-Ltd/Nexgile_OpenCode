/**
 * How much memory the check of a large package takes (#1661). To find the line of a mistake takes fifty times the size of a file, so only one
 * file is in memory in that form. With all 30 of this package it was a gigabyte.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

test('a package of 4 MB with a mistake in each large file is checked in less than 700 MB', () => {
  const { stdout, resourceUsage } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'size-child.ts')])
  expect(JSON.parse(stdout.toString())).toEqual({ errors: 30, lines: 30 })
  expect(resourceUsage.maxRSS / 1024 / 1024).toBeLessThan(700)
}, 60_000)
