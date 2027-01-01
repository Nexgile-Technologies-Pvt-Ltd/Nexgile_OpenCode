/**
 * What the tests of the phones share (MCH-8): a workspace that has one, with a small app in its repository, and the ways to open the panel, touch what the phone
 * shows and read what is on it.
 *
 * The local stack has made-up phones (`infra/dev/fake-android`): the emulator and `adb` of the workspace are two small programs that speak the protocols of the
 * real ones, and an `.apk` for them is a few lines of JSON, so a test writes, breaks and repairs an app without an Android build. A test reads the screen of
 * the phone as a developer does, with `adb` in the chat's terminal; that, not the picture, is what the tests hold on to.
 */
import type { Page } from '@playwright/test'
import { ANDROID_LICENCE } from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import { expect, test, type TestOrg } from './fixtures.ts'
import { routeRunnerSockets } from './runner-sockets.ts'
import { newChat, togglePanel, WIDE, type Point, type Target } from './screen.ts'
import { en } from './session-checks.ts'
import { asOwner, createReadyWorkspace } from './workspace.ts'

export const FLAG = 'cloud.phone_emulator'
export const APP = 'test.notes'
/** The size of a phone that stands upright (`PHONE_SCREEN` in apps/cloud-runner/src/phone/program.ts). */
export const UPRIGHT = { width: 720, height: 1280 }

/** The app, with a wrong word on its button, and what builds it. */
export const FILES = {
  'app/notes.json': `${JSON.stringify({ package: APP, label: 'Notes', version: 1, signIn: 'Sign inn' }, null, 2)}\n`,
  'build.sh': 'mkdir -p build && cp app/notes.json build/notes.apk && echo BUILD SUCCESSFUL\n',
}

export interface PhoneLog {
  requests: Array<{ at: number; channel: string; args: unknown[] }>
  frames: number[]
  sockets: Awaited<ReturnType<typeof routeRunnerSockets>>
}

/** What the page asks the runner of the phones, and the pictures that it gets. */
export async function recordPhone(page: Page): Promise<PhoneLog> {
  const requests: PhoneLog['requests'] = []
  const frames: number[] = []
  const sockets = await routeRunnerSockets(page, (text) => {
    if (text.includes('"phone:frame"')) frames.push(Date.now())
    return text
  }, (text) => {
    if (!text.includes('"phone:')) return
    const envelope = JSON.parse(text) as { type?: string; channel?: string; args?: unknown[] }
    if (envelope.type === 'request' && envelope.channel?.startsWith('phone:')) requests.push({ at: Date.now(), channel: envelope.channel, args: envelope.args ?? [] })
  })
  return { requests, frames, sockets }
}

export const sent = (log: PhoneLog, channel: string) => log.requests.filter(request => request.channel === channel).length

export const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
export const panel = (page: Page) => page.locator('[data-phone-panel]')
export const picture = (page: Page) => panel(page).locator('[data-browser-live-view]')
export const message = (page: Page) => panel(page).locator('[data-phone-message]')
export const button = (page: Page, key: string, values?: Record<string, string | number>) => panel(page).getByRole('button', { name: en(key, values), exact: true })
export const start = (page: Page, system: string) => button(page, 'cloud.phone.start', { system })
export const isLive = (page: Page) => expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })

/** The panel beside the chat, turned to the phones. */
export async function openPhones(page: Page): Promise<void> {
  if (await page.locator('[data-dock-views]').count() === 0) await togglePanel(page).click()
  await page.locator('[data-dock-views]').getByRole('radio', { name: en('cloud.phone.name') }).click()
  await expect(panel(page)).toBeVisible()
}

/** The switch on for the test's organisation; its runner reads it with its next heartbeat, and so the licence. */
export const turnOn = (org: TestOrg) => setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
export const turnOff = (org: TestOrg) => setFlag(FLAG, '--remove-allow-org', org.slug)
export const setLicence = (org: TestOrg, isAccepted: boolean) => asOwner(org, client => client.call('orgs.phones.setLicence', { params: { orgId: org.id }, body: { isAccepted, licence: ANDROID_LICENCE.date } }))

export type Deps = Parameters<typeof createReadyWorkspace>[2]
export async function phoneWorkspace(page: Page, org: TestOrg, deps: Deps, { resourceClass = 'large', files = FILES }: { resourceClass?: 'small' | 'medium' | 'large'; files?: Record<string, string> } = {}) {
  await page.setViewportSize(WIDE)
  const log = await recordPhone(page)
  const { workspace, route: home } = await createReadyWorkspace(page, org, deps, { files, resourceClass })
  const target: Target = { orgId: org.id, workspaceId: workspace.id }
  const sessionId = await newChat(page)
  const folder = await page.evaluate(async (id) => {
    const session = await (window as unknown as { electronAPI: { getSessionMessages(id: string): Promise<{ workingDirectory?: string } | null> } }).electronAPI.getSessionMessages(id)
    return session?.workingDirectory ?? ''
  }, sessionId)
  expect(folder, 'the chat works in the repository').not.toBe('')
  const route = new URL(page.url()).searchParams.get('route')!
  return { log, target, sessionId, folder, route, home }
}

export const readFile = (page: Page, path: string) => page.evaluate(at => (window as unknown as { electronAPI: { readFile(path: string): Promise<string> } }).electronAPI.readFile(at).catch(() => ''), path)

/** A part of the phone's screen as `uiautomator` names it. */
export interface Part { id: string; text: string; hint: string; description: string; middle: Point }

/** The parts of a screen that `watchPhone` wrote. */
export function partsOf(xml: string): Part[] {
  const attribute = (node: string, name: string) => (new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&')
  return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
    const [left = 0, top = 0, right = 0, bottom = 0] = [...attribute(node, 'bounds').matchAll(/\d+/g)].map(Number)
    return { id: attribute(node, 'resource-id').split('/').at(-1) ?? '', text: attribute(node, 'text'), hint: attribute(node, 'hint'), description: attribute(node, 'content-desc'), middle: { x: (left + right) / 2, y: (top + bottom) / 2 } }
  })
}

/** For the terminal: writes the phone's screen to a file, twice a second, for as long as the terminal is there. */
export const WATCH = 'while true; do adb shell "uiautomator dump /data/local/tmp/seen.xml > /dev/null; cat /data/local/tmp/seen.xml" > screen.tmp 2> adb.txt && mv screen.tmp screen.xml; sleep 0.5; done > /dev/null 2>&1 &'

export const screenOf = async (page: Page, folder: string) => partsOf(await readFile(page, `${folder}/screen.xml`))
/** The part with this id, once it is there. */
export async function part(page: Page, folder: string, id: string): Promise<Part> {
  let found: Part | undefined
  await expect.poll(async () => (found = (await screenOf(page, folder)).find(one => one.id === id)) !== undefined, { message: `the phone shows "${id}"`, timeout: 20_000 }).toBe(true)
  return found!
}

/** Touches a point of the phone where the panel draws it. */
export async function touch(page: Page, at: Point, size = UPRIGHT): Promise<void> {
  const box = (await picture(page).boundingBox())!
  const scale = Math.min(box.width / size.width, box.height / size.height)
  await page.mouse.click(box.x + (box.width - size.width * scale) / 2 + at.x * scale, box.y + (box.height - size.height * scale) / 2 + at.y * scale)
}
