// CI-only diagnostic (never on main): why the second app stays blank on Windows in artifacts-app-edges.e2e.ts
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { currentWorkspace, openArtifactPage, seedArtifact } from './support/artifacts'
import { enterWithoutConnection } from './support/setup'

const app = (name: string, content: string) => ({ type: 'app' as const, name, description: 'An edge-case app.', icon: 'app', file: 'app.tsx', content })
const PLAIN = `export default function App() { return <main><p id="said">plain</p></main> }\n`
const LOOPS = `export default function App() {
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

async function frames(electronApp: ElectronApplication): Promise<string> {
  return JSON.stringify(await electronApp.evaluate(({ webContents, app }) => ({
    frames: webContents.getAllWebContents().flatMap(wc => wc.mainFrame.framesInSubtree.filter(f => f !== wc.mainFrame).map(f => ({ wc: wc.id, pid: f.osProcessId, name: f.name.slice(0, 30), url: f.url.slice(0, 60) }))),
    procs: app.getAppMetrics().map(m => ({ pid: m.pid, type: m.type, cpu: Math.round(m.cpu.percentCPUUsage) })),
  })))
}

test('CI diag: plain, dialogs, a hung app, then dialogs and plain again', async ({ launch }) => {
  test.setTimeout(400_000)
  const { app: electronApp, window } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const frameOf = (view: ReturnType<typeof window.getByTestId>) => view.frameLocator('[data-artifact-app] iframe[name^="nexgile-artifact-"]')
  const step = async (label: string, content: string, expected: string | null) => {
    const { config } = await seedArtifact(window, ws, app(label, content))
    const view = await openArtifactPage(window, config.id)
    const t = Date.now()
    let said = 'none'
    for (let i = 0; i < 8; i++) {
      said = await frameOf(view).locator('#said').textContent({ timeout: 2_500 }).catch(() => 'none') ?? 'null'
      if (expected && said === expected) break
      if (!expected && i >= 1) break
    }
    console.log(`CI-DIAG app-edges ${process.platform} ${label}: said=${said} after ${Date.now() - t} ms ${await frames(electronApp)}`)
  }
  await step('Plain app one', PLAIN, 'plain')
  await step('Dialogs app one', DIALOGS, 'ran past the dialogs')
  await step('Loops forever app', LOOPS, null)
  await step('Dialogs app two', DIALOGS, 'ran past the dialogs')
  await step('Plain app two', PLAIN, 'plain')
  expect(true).toBe(true)
})
