/**
 * Edge cases of app artifacts in the viewer (ART-67, -68, -70, -73): apps that misbehave or have
 * nothing to show, as the person meets them.
 *
 * - An app that loops forever as it loads: the app window stays responsive (the frame runs out of
 *   process) and the person can leave the artifact. The next app opens at once, on every OS: it is
 *   never put in the looping app's process (#555).
 * - An app that calls alert/confirm/prompt: no dialog reaches the screen, the app keeps running.
 * - An app whose default export is not a component, and one that throws later (in a timer): the
 *   runtime error state with Ask to fix, never a blank frame.
 * - An error with a very long message: the state shows it cut, and the app stays usable.
 * - A version whose built page is gone and cannot be built again: the "no page" state with the
 *   reason and the source.
 * - A rows app with no rows yet asks nothing on load; Don't allow at the first write leaves it
 *   read-only and says so (useCapabilityError), with no error state.
 */
import { readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { currentWorkspace, openArtifactPage, seedArtifact } from './support/artifacts'
import { enterWithoutConnection } from './support/setup'

const app = (name: string, content: string) => ({ type: 'app' as const, name, description: 'An edge-case app.', icon: 'app', file: 'app.tsx', content })

const LOOPS_ON_LOAD = `export default function App() {
  const started = Date.now()
  while (Date.now() - started < 1e12) { /* never ends */ }
  return <p>never</p>
}
`
const DIALOGS = `import { useEffect, useState } from 'react'
export default function App() {
  const [said, setSaid] = useState('waiting')
  useEffect(() => {
    try { alert('hello'); confirm('sure?'); prompt('name?') } catch (error) {}
    setSaid('ran past the dialogs')
  }, [])
  return <main><h1>Dialogs</h1><p id="said">{said}</p></main>
}
`
const NOT_A_COMPONENT = `export default 42 as unknown as () => null
`
const THROWS_LATER = `import { useEffect, useState } from 'react'
export default function App() {
  const [n, setN] = useState(0)
  useEffect(() => { const t = setTimeout(() => { throw new Error('Timer failed after load') }, 200); return () => clearTimeout(t) }, [])
  return <main><h1>Throws later</h1><button onClick={() => setN(n + 1)}>Count {n}</button></main>
}
`
const LONG_ERROR = `export default function App() {
  throw new Error('Long failure: ' + 'x'.repeat(100000))
}
`
const NO_ROWS_YET = `import { useRows, useCapabilityError } from '@nexgile/artifact'
export default function App() {
  const { rows, add, loading, readOnly } = useRows<{ title: string }>('tasks')
  const refused = useCapabilityError()
  return (
    <main className="ui-container">
      <h1 className="ui-h1">Tasks</h1>
      <p id="state">{loading ? 'loading' : rows.length === 0 ? 'No tasks yet' : rows.map(r => r.data.title).join(', ')}</p>
      <p id="readonly">{readOnly ? 'read-only' : 'can save'}</p>
      <p id="refused">{refused.code ?? 'none'}</p>
      <button className="ui-btn" onClick={() => add({ title: 'First' })}>Add task</button>
    </main>
  )
}
`

async function responsive(window: Page): Promise<number> {
  const started = Date.now()
  await window.evaluate(() => 1 + 1)
  return Date.now() - started
}

test('app edge cases in the viewer: hangs, dialogs, bad exports, late and long errors, no page, no rows and Don\'t allow', async ({ launch }) => {
  test.setTimeout(420_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const shot = (name: string) => window.screenshot({ path: test.info().outputPath(`${name}.png`) })
  const frameOf = (view: ReturnType<Page['getByTestId']>) => view.frameLocator('[data-artifact-app] iframe[name^="nexgile-artifact-"]')

  // 1. An app that never stops looping: the window answers, and the person can go elsewhere
  {
    const { config } = await seedArtifact(window, ws, app('Loops on load', LOOPS_ON_LOAD))
    await openArtifactPage(window, config.id)
    await window.waitForTimeout(2_000)
    const ms = await responsive(window)
    console.log(`[app-edges] window answered in ${ms} ms while the app loops`)
    expect(ms).toBeLessThan(2_000)
    await shot('1-loops')
    await window.getByRole('button', { name: /^Search/ }).first().click({ timeout: 10_000 })
    await expect(window.getByRole('dialog')).toBeVisible()
    await window.keyboard.press('Escape')
    await expect(window.getByRole('dialog')).toHaveCount(0)
  }

  // 2. Dialogs: nothing on screen, the app runs past them. It is the app opened after the looping one:
  // on macOS and Windows it was put in the looping app's process and stayed blank (#555)
  {
    const { config } = await seedArtifact(window, ws, app('Calls dialogs', DIALOGS))
    const opened = Date.now()
    const view = await openArtifactPage(window, config.id)
    await expect(frameOf(view).locator('#said')).toHaveText('ran past the dialogs', { timeout: 30_000 })
    console.log(`[app-edges] the app after the looping one ran in ${Date.now() - opened} ms`)
    await shot('2-dialogs')
  }

  // 3. A default export that is not a component: the error state, with Ask to fix
  {
    const { config } = await seedArtifact(window, ws, app('Bad default export', NOT_A_COMPONENT))
    const view = await openArtifactPage(window, config.id)
    const error = view.getByTestId('artifact-app-error')
    await expect(error).toBeVisible({ timeout: 30_000 })
    console.log('[app-edges] not a component:', await error.getByTestId('artifact-app-error-message').innerText())
    await shot('3-not-a-component')
  }

  // 4. An error thrown in a timer after load
  {
    const { config } = await seedArtifact(window, ws, app('Throws after load', THROWS_LATER))
    const view = await openArtifactPage(window, config.id)
    const error = view.getByTestId('artifact-app-error')
    await expect(error).toBeVisible({ timeout: 30_000 })
    await expect(error.getByTestId('artifact-app-error-message')).toContainText('Timer failed after load')
    await shot('4-throws-later')
  }

  // 5. A 100,000-character message is cut, and the state stays a sensible size
  {
    const { config } = await seedArtifact(window, ws, app('Very long error', LONG_ERROR))
    const view = await openArtifactPage(window, config.id)
    const message = view.getByTestId('artifact-app-error-message')
    await expect(message).toBeVisible({ timeout: 30_000 })
    const text = await message.innerText()
    console.log(`[app-edges] long error shown as ${text.length} characters`)
    expect(text.length).toBeLessThanOrEqual(4_100)
    const box = await view.getByTestId('artifact-app-error').boundingBox()
    expect(box!.height).toBeLessThan(300)
    await shot('5-long-error')
  }

  // 6. No built page and none can be built: the "no page" state with the reason and the source
  {
    const { config } = await seedArtifact(window, ws, app('Cannot build now', `export default function App() { return <p id="ok">fine</p> }\n`))
    const folder = join(ws.rootPath, 'artifacts', config.id)
    rmSync(join(folder, 'built', 'v1.html'))
    const versionDir = join(folder, 'versions', readdirSync(join(folder, 'versions'))[0]!)
    writeFileSync(join(versionDir, 'content'), "import pad from 'left-pad'\nexport default function App() { return <p>{pad('x', 3)}</p> }\n")
    const view = await openArtifactPage(window, config.id)
    await expect(view.getByText(/left-pad/).first()).toBeVisible({ timeout: 30_000 })
    console.log('[app-edges] no page state:', (await view.innerText()).slice(0, 600).replace(/\n+/g, ' | '))
    await shot('6-no-page')
  }

  // 7. No rows yet: nothing asked on load; Don't allow at the first write leaves it read-only
  {
    const { config } = await seedArtifact(window, ws, app('Empty task list', NO_ROWS_YET))
    const view = await openArtifactPage(window, config.id)
    const frame = frameOf(view)
    await expect(frame.locator('#state')).toHaveText('No tasks yet', { timeout: 30_000 })
    await expect(frame.locator('#readonly')).toHaveText('can save')
    const question = window.getByTestId('artifact-capability-question')
    await expect(question).toHaveCount(0)
    await frame.getByRole('button', { name: 'Add task' }).click()
    await expect(question).toHaveAttribute('data-capability', 'db', { timeout: 15_000 })
    await shot('7-question')
    await question.getByTestId('artifact-capability-deny').click()
    await expect(frame.locator('#refused')).toHaveText('not_granted', { timeout: 15_000 })
    await expect(frame.locator('#readonly')).toHaveText('read-only')
    await expect(frame.locator('#state')).toHaveText('No tasks yet')
    await expect(view.getByTestId('artifact-app-error')).toHaveCount(0)
    await shot('7-denied')
  }

  // The apps' own errors above are what they were made to throw; the app window itself has none
  const expected = /Minified React error #130|React component|Timer failed after load|Long failure/
  expect(pageErrors.filter(error => !expected.test(String(error)))).toEqual([])
})
