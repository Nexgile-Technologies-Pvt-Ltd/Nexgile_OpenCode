/** MCH-7: whose programs computer use works on, in the desktop app and in a cloud workspace with and without a screen. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToStaticMarkup } from 'react-dom/server'
import { workspaceScreenAtom } from '../../atoms/workspace-screen'
import { installAppHost, resetAppHostForTests } from '../../host'
import { useComputerUse } from '../useComputerUse'

function placeOf({ computerUse, offered, hasScreen }: { computerUse: boolean; offered: boolean; hasScreen: boolean }) {
  resetAppHostForTests()
  installAppHost({ capabilities: { computerUse, isMethodAvailable: () => offered } } as unknown as Parameters<typeof installAppHost>[0])
  const store = createStore()
  if (hasScreen) store.set(workspaceScreenAtom, { status: 'off', size: { width: 1440, height: 900 }, programs: [] } as never)
  let place: ReturnType<typeof useComputerUse> | undefined
  const Read = () => { place = useComputerUse(); return null }
  renderToStaticMarkup(<Provider store={store}><Read /></Provider>)
  return place
}

describe('useComputerUse', () => {
  afterEach(() => resetAppHostForTests())

  test("is the person's computer in the desktop app, the workspace's screen where there is one, and nothing elsewhere", () => {
    expect(placeOf({ computerUse: true, offered: true, hasScreen: false })).toBe('computer')
    expect(placeOf({ computerUse: false, offered: true, hasScreen: true })).toBe('workspace')
    // the switch off, or a workspace that is too small: no screen
    expect(placeOf({ computerUse: false, offered: true, hasScreen: false })).toBeNull()
    // a runner from before the screen, which does not know the channels
    expect(placeOf({ computerUse: false, offered: false, hasScreen: true })).toBeNull()
  })
})
