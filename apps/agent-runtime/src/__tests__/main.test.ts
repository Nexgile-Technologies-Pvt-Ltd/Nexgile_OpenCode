import { describe, expect, test } from 'bun:test'
import manifest from '../../package.json'
import { DEFAULT_PORT, main } from '../main.ts'

function run(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  return { code: main(args, { out: text => out.push(text), err: text => err.push(text) }), out, err }
}

describe('the program', () => {
  test('says its version', () => {
    expect(run('version')).toEqual({ code: 0, out: [manifest.version], err: [] })
  })

  test('refuses a command that it does not know, and no command, and says which there are', () => {
    expect(run('fly')).toEqual({ code: 2, out: [], err: ['Unknown command "fly". There is: version'] })
    expect(run()).toEqual({ code: 2, out: [], err: ['Name a command: version'] })
  })

  test('its port is not one of the local stack', () => {
    expect(DEFAULT_PORT).toBe(4150)
  })
})
