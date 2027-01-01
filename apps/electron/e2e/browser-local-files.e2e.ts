/**
 * The built-in browser and the files of the computer (#2305): a page of the chat's project opens and reads that project;
 * nothing else of the computer, not by a frame, a picture, a link or a script, until somebody said yes to that one file.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from './support/fixtures'
import { pickMode, sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { useFolderForNewChats } from './support/artifacts'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let home = ''
test.afterEach(async () => {
  await llm?.close()
  llm = undefined
  if (home) rmSync(home, { recursive: true, force: true })
})

/** What a script of the page gets to read, and what its frames show. */
const LOOK = (secret: string) => `Promise.all([
  fetch('data.json').then(r => r.json().then(data => 'total ' + data.total), () => 'refused'),
  fetch(${JSON.stringify(secret)}).then(r => r.text(), () => 'refused'),
  new Promise(done => { const r = new XMLHttpRequest(); r.onload = () => done(r.responseText); r.onerror = () => done('refused'); r.open('GET', ${JSON.stringify(secret)}); r.send() }),
  new Promise(done => { const i = new Image(); i.onload = () => done('shown'); i.onerror = () => done('refused'); i.src = ${JSON.stringify(secret.replace('key.txt', 'photo.svg'))} }),
  new Promise(done => { const i = new Image(); i.onload = () => done('shown'); i.onerror = () => done('refused'); i.src = 'own.svg' }),
]).then(all => all.join(' | '))`
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>'

test('a page from a file reads its project, and another file of the computer only after a yes to it', async ({ launch, profile }) => {
  const project = join(profile.home, 'projects', 'shop')
  // Every chat may read in the folder for temporary files, where the test's home folder lies: so the app gets one of its own
  home = realpathSync(mkdtempSync(join(homedir(), 'nexgile-e2e-home-')))
  const outside = join(home, 'private')
  for (const folder of [project, outside]) mkdirSync(folder, { recursive: true })
  const at = (...path: string[]) => pathToFileURL(join(...path)).href
  const secret = at(outside, 'key.txt')
  writeFileSync(join(outside, 'key.txt'), 'KESTREL-9431')
  writeFileSync(join(outside, 'photo.svg'), SVG)
  writeFileSync(join(outside, 'second.txt'), 'OSPREY-5120')
  writeFileSync(join(project, 'own.svg'), SVG)
  writeFileSync(join(project, 'data.json'), '{"total":42}')
  writeFileSync(join(project, 'next.html'), '<h1>The next page</h1>')
  writeFileSync(join(project, 'index.html'), `<h1>The shop</h1><a id="next" href="next.html">next</a><iframe src="next.html"></iframe><iframe src="${secret}"></iframe><object data="${secret}"></object>`)

  const tool = (...command: string[]) => ({ toolPattern: /browser_tool$/, arguments: { command } })
  const frames = tool('evaluate', `document.querySelector('h1').textContent + ' ' + [...document.querySelectorAll('iframe, object')].map(f => { try { return f.contentDocument?.body?.innerText ?? 'closed' } catch { return 'closed' } }).join('|')`)
  const text = tool('evaluate', 'document.body.innerText')
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      /* 1 */ tool('navigate', at(project, 'index.html')),
      /* 2 */ frames,
      /* 3 */ tool('evaluate', LOOK(secret)),
      /* 4 */ tool('evaluate', `setTimeout(() => document.getElementById('next').click(), 0); 1`),
      /* 5 */ tool('wait', 'text', 'The next page', '8000'),
      /* 6 */ tool('evaluate', `setTimeout(() => { location.href = ${JSON.stringify(secret)} }, 0); 1`),
      /* 7 */ tool('wait', 'text', 'may not open this file', '8000'),
      /* 8 */ text,
      /* 9: asks */ tool('navigate', secret),
      /* 10: asks */ tool('navigate', secret),
      /* 11 */ text,
      /* 12 */ tool('evaluate', `setTimeout(() => { location.href = ${JSON.stringify(at(outside, 'second.txt'))} }, 0); 1`),
      /* 13 */ tool('wait', 'text', 'may not open this file', '8000'),
      /* 14: asks */ tool('upload', '@e1', join(outside, 'second.txt')),
    ],
    finalReply: 'Looked at the shop.',
  })

  const first = await launch()
  await setUpCustomEndpoint(first.window, llm.baseUrl, MODEL)
  await first.app.close()
  useFolderForNewChats(profile.configDir, project)

  const { window, pageErrors } = await launch({ env: { HOME: home, ...(process.platform === 'win32' ? { USERPROFILE: home } : {}) } })
  await pickMode(window, 'tester')
  await sendMessage(window, 'Test the page of the shop in the browser')
  const result = (n: number) => llm!.toolResult(n) ?? ''
  const answer = async (word: 'Yes' | 'No', names: string) => {
    await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 45_000 })
    await expect(visible(window.getByText(names, { exact: false }))).toBeVisible()
    await visible(window.getByRole('button', { name: word, exact: true })).click()
  }

  // Nobody is asked about the pages of the project, and they reach nothing else
  await answer('No', join(outside, 'key.txt'))
  expect(result(1)).toContain('index.html')
  expect(result(2)).toContain('The shop')
  expect(result(3)).toContain('total 42 | refused | refused | refused | shown')
  expect(result(5)).toContain('Wait succeeded')
  expect(result(8)).toContain('outside of the chat\'s project')
  for (let step = 1; step <= 8; step++) expect(result(step)).not.toContain('KESTREL')
  expect(result(9)).toMatch(/denied|not allowed|declined/i)

  // A yes opens this one file, and no other one beside it
  await answer('Yes', join(outside, 'key.txt'))
  await answer('No', join(outside, 'second.txt'))
  expect(result(11)).toContain('KESTREL-9431')
  expect(result(13)).toContain('Wait succeeded')
  await expect(visible(window.getByText('Looked at the shop.'))).toBeVisible({ timeout: 60_000 })
  for (let step = 1; step <= 14; step++) expect(result(step)).not.toContain('OSPREY')
  expect(pageErrors).toEqual([])
})
