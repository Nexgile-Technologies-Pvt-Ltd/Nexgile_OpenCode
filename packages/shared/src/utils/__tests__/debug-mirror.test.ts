/** Where the debug lines go (../debug.ts): the desktop app's main process also writes them into its main.log. */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { createLogger, debug, disableDebug, enableDebug, isDebugEnabled, mirrorDebugTo } from '../debug'

const wasEnabled = isDebugEnabled()
const ofElectron = process as { type?: string }

function said(type: string | undefined, say: () => void): string[] {
  const lines: string[] = []
  const stderr = spyOn(process.stderr, 'write').mockReturnValue(true)
  const console_ = spyOn(console, 'log').mockReturnValue(undefined)
  mirrorDebugTo((line) => lines.push(line))
  if (type) ofElectron.type = type
  try {
    say()
  } finally {
    delete ofElectron.type
    stderr.mockRestore()
    console_.mockRestore()
  }
  return lines
}

afterEach(() => {
  mirrorDebugTo(null)
  if (wasEnabled) enableDebug()
  else disableDebug()
})

describe('mirrorDebugTo', () => {
  test('gets each debug line of the main process, with its scope and without the end of the line', () => {
    enableDebug()
    const lines = said('browser', () => {
      debug('Processing', { id: 123 })
      createLogger('agent').warn('Slow')
    })
    expect(lines).toEqual([expect.stringMatching(/^\S+Z Processing \{"id":123\}$/), expect.stringMatching(/^\S+Z \[agent\] WARN {2}Slow$/)])
  })

  test('gets nothing from a window or a command, and nothing while debug lines are off', () => {
    enableDebug()
    expect(said('renderer', () => debug('in a window'))).toEqual([])
    expect(said(undefined, () => debug('in a command'))).toEqual([])
    disableDebug()
    expect(said('browser', () => debug('off'))).toEqual([])
  })
})
