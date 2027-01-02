import { expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { endGroup } from '../end-group.ts'

test('a program goes with what it started, which would hold its output open', async () => {
  // the one below it is told nothing and sleeps on
  const below = `require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }); console.log('started'); setTimeout(() => {}, 60000)`
  const child = spawn(process.execPath, ['-e', below], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  await new Promise((resolve) => child.stdout.once('data', resolve))
  const began = performance.now()
  endGroup(child.pid)
  await new Promise((resolve) => child.once('close', resolve))
  expect(performance.now() - began).toBeLessThan(10_000)
  // it is over already, or never was
  endGroup(child.pid)
  endGroup(undefined)
}, 20_000)
