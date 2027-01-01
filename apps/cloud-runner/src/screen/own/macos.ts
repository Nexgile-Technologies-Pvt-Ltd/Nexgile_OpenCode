/**
 * MCH-11: the screen of a company's Mac for ./hands.ts, in a program of its own: a mistake in a call to the system ends this one and not the workspace. It speaks as
 * ./windows.cs does. Nothing is installed for it: the frameworks of macOS are called from here (`bun:ffi`), and the two consents that macOS asks a person for are this
 * program's (apps/own-machine/src/native/facts.ts asks for them in the same name).
 *
 * A point of the screen goes in as two numbers: on both kinds of processor a structure of two doubles travels in the registers that two doubles would take.
 */
import { dlopen, toArrayBuffer } from 'bun:ffi'
import { userInfo } from 'node:os'
import { createInterface } from 'node:readline'
import { LIST_WINDOWS_JXA } from '@nexgile/shared/computer-use/darwin-windows'
import { smaller, type Address } from './smaller.ts'

const FRAMEWORKS = '/System/Library/Frameworks'
const graphics = dlopen(`${FRAMEWORKS}/CoreGraphics.framework/CoreGraphics`, {
  CGMainDisplayID: { args: [], returns: 'u32' },
  CGDisplayPixelsWide: { args: ['u32'], returns: 'u64' },
  CGDisplayPixelsHigh: { args: ['u32'], returns: 'u64' },
  CGDisplayCreateImage: { args: ['u32'], returns: 'ptr' },
  CGImageGetWidth: { args: ['ptr'], returns: 'u64' },
  CGImageGetHeight: { args: ['ptr'], returns: 'u64' },
  CGImageGetBytesPerRow: { args: ['ptr'], returns: 'u64' },
  CGImageGetDataProvider: { args: ['ptr'], returns: 'ptr' },
  CGDataProviderCopyData: { args: ['ptr'], returns: 'ptr' },
  CGEventCreateMouseEvent: { args: ['ptr', 'u32', 'f64', 'f64', 'u32'], returns: 'ptr' },
  CGEventCreateKeyboardEvent: { args: ['ptr', 'u16', 'bool'], returns: 'ptr' },
  CGEventCreateScrollWheelEvent2: { args: ['ptr', 'u32', 'u32', 'i32', 'i32', 'i32'], returns: 'ptr' },
  CGEventKeyboardSetUnicodeString: { args: ['ptr', 'u64', 'ptr'], returns: 'void' },
  CGEventSetFlags: { args: ['ptr', 'u64'], returns: 'void' },
  CGEventSetIntegerValueField: { args: ['ptr', 'u32', 'i64'], returns: 'void' },
  CGEventPost: { args: ['u32', 'ptr'], returns: 'void' },
  CGPreflightScreenCaptureAccess: { args: [], returns: 'bool' },
  CGSessionCopyCurrentDictionary: { args: [], returns: 'ptr' },
}).symbols
const core = dlopen(`${FRAMEWORKS}/CoreFoundation.framework/CoreFoundation`, {
  CFRelease: { args: ['ptr'], returns: 'void' },
  CFDataGetLength: { args: ['ptr'], returns: 'i64' },
  CFDataGetBytePtr: { args: ['ptr'], returns: 'ptr' },
  CFStringCreateWithCString: { args: ['ptr', 'ptr', 'u32'], returns: 'ptr' },
  CFDictionaryGetValue: { args: ['ptr', 'ptr'], returns: 'ptr' },
  CFBooleanGetValue: { args: ['ptr'], returns: 'bool' },
}).symbols
const access = dlopen(`${FRAMEWORKS}/ApplicationServices.framework/ApplicationServices`, { AXIsProcessTrusted: { args: [], returns: 'bool' } }).symbols

const display = graphics.CGMainDisplayID()
const sizeNow = () => ({ width: Number(graphics.CGDisplayPixelsWide(display)), height: Number(graphics.CGDisplayPixelsHigh(display)) })

/** Why nobody can use the screen here; "": somebody can. */
function why(): string {
  const session = graphics.CGSessionCopyCurrentDictionary()
  if (!session) return 'nobody'
  const says = (name: string): boolean => {
    const key = core.CFStringCreateWithCString(null, Buffer.from(`${name}\0`), 0x08000100)!
    const value = core.CFDictionaryGetValue(session, key)
    core.CFRelease(key)
    return value !== null && core.CFBooleanGetValue(value)
  }
  try {
    if (!says('kCGSSessionOnConsoleKey')) return 'away'
    if (says('CGSSessionScreenIsLocked')) return 'locked'
  } finally {
    core.CFRelease(session)
  }
  if (!graphics.CGPreflightScreenCaptureAccess()) return 'consent-screen'
  return access.AXIsProcessTrusted() ? '' : 'consent-control'
}

let before: Buffer = Buffer.alloc(0)
/** The screen in the points that the mouse moves in, blue, green, red and one more byte for each; null: as before. */
function picture(onlyChanged: boolean): Buffer | null {
  const { width, height } = sizeNow()
  const image = graphics.CGDisplayCreateImage(display)
  if (!image) throw new Error('macOS gives no picture of the screen')
  let data: Address | null = null
  try {
    const [across, down, row] = [Number(graphics.CGImageGetWidth(image)), Number(graphics.CGImageGetHeight(image)), Number(graphics.CGImageGetBytesPerRow(image))]
    data = graphics.CGDataProviderCopyData(graphics.CGImageGetDataProvider(image))
    if (!data) throw new Error('macOS gives no pixels of the screen')
    const from = new Uint8Array(toArrayBuffer(core.CFDataGetBytePtr(data)!, 0, Number(core.CFDataGetLength(data))))
    const now = smaller(from, { across, down, row }, width, height)
    if (onlyChanged && now.equals(before)) return null
    before = now
    return now
  } finally {
    if (data) core.CFRelease(data)
    core.CFRelease(image)
  }
}

const HID = 0
const BUTTONS = { left: { down: 1, up: 2, drag: 6, number: 0 }, right: { down: 3, up: 4, drag: 7, number: 1 }, middle: { down: 25, up: 26, drag: 27, number: 2 } }
type Button = keyof typeof BUTTONS
/** By the key's number (./keys.ts): what it adds to every event while it is held. */
const FLAGS: Record<number, bigint> = { 56: 0x20000n, 59: 0x40000n, 58: 0x80000n, 55: 0x100000n }
/** The arrows, Home, End and the keys with an F say that they are such. */
const MORE_FLAGS = (key: number): bigint => (key >= 123 && key <= 126 ? 0xa00000n : key >= 96 && key <= 122 ? 0x800000n : 0n)
const DOUBLE_CLICK_MS = 500

const at = { x: 0, y: 0 }
const held = new Set<Button>()
let flags = 0n
let last = { button: '', x: 0, y: 0, time: 0, count: 0 }

function post(event: Address | null, more = 0n): void {
  if (!event) throw new Error('macOS made no event')
  graphics.CGEventSetFlags(event, flags | more)
  graphics.CGEventPost(HID, event)
  core.CFRelease(event)
}
function move(x: number, y: number): void {
  Object.assign(at, { x, y })
  const [button] = held
  post(graphics.CGEventCreateMouseEvent(null, button ? BUTTONS[button].drag : 5, x, y, button ? BUTTONS[button].number : 0))
}
function press(button: Button, isDown: boolean): void {
  if (isDown) {
    held.add(button)
    const isNext = last.button === button && Math.abs(last.x - at.x) < 4 && Math.abs(last.y - at.y) < 4 && performance.now() - last.time < DOUBLE_CLICK_MS
    last = { button, ...at, time: performance.now(), count: isNext ? last.count + 1 : 1 }
  } else held.delete(button)
  const event = graphics.CGEventCreateMouseEvent(null, BUTTONS[button][isDown ? 'down' : 'up'], at.x, at.y, BUTTONS[button].number)
  if (event) graphics.CGEventSetIntegerValueField(event, 1, BigInt(Math.max(1, last.count)))
  post(event)
}
function key(code: number, isDown: boolean): void {
  if (FLAGS[code]) flags = isDown ? flags | FLAGS[code] : flags & ~FLAGS[code]
  post(graphics.CGEventCreateKeyboardEvent(null, code, isDown), MORE_FLAGS(code))
}
/** Whatever the keyboard of this Mac has: a key event may bring its text with it, some letters at a time. */
async function type(text: string): Promise<void> {
  for (const part of text.split(/(\r?\n|\t)/)) {
    if (part === '\t' || part.endsWith('\n')) {
      const code = part === '\t' ? 48 : 36
      key(code, true)
      key(code, false)
      continue
    }
    for (const few of part.match(/[\s\S]{1,8}/gu) ?? []) {
      const letters = new Uint16Array([...few].join('').length)
      for (let i = 0; i < letters.length; i++) letters[i] = few.charCodeAt(i)
      for (const isDown of [true, false]) {
        const event = graphics.CGEventCreateKeyboardEvent(null, 0, isDown)
        if (event) graphics.CGEventKeyboardSetUnicodeString(event, letters.length, letters)
        post(event)
      }
      await Bun.sleep(8)
    }
  }
}

async function ran(argv: string[]): Promise<string> {
  const child = Bun.spawn(argv, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 15_000 })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.trim().slice(0, 300) || `${argv[0]} ended with ${code}`)
  return out
}
const jxa = (script: string) => ran(['/usr/bin/osascript', '-l', 'JavaScript', '-e', script])
interface Found { id: string; pid: number; title: string; bounds: { width: number; height: number } }
const windows = async (): Promise<Found[]> => (JSON.parse((await jxa(LIST_WINDOWS_JXA)).trim() || '[]') as Found[]).filter(({ bounds }) => bounds.width >= 20 && bounds.height >= 20)

/** The program to the front, and of its windows the one that has this name. */
async function activate(id: string): Promise<void> {
  const window = (await windows()).find((one) => one.id === id)
  if (!window) return
  await jxa(`ObjC.import('AppKit'); var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(window.pid)}); if (app) app.activateWithOptions(2);
var found = Application('System Events').processes.whose({ unixId: ${Number(window.pid)} })[0].windows.whose({ name: ${JSON.stringify(window.title)} });
try { if (found.length > 0) found[0].actions.byName('AXRaise').perform(); } catch (e) {}`)
  await Bun.sleep(100)
}

async function answer([, op, a = '', b = '', c = '']: string[]): Promise<{ said?: object; bytes?: Buffer | null }> {
  switch (op) {
    case 'why': return { said: { why: why(), ...sizeNow() } }
    case 'picture': return { bytes: picture(a === 'changed'), said: sizeNow() }
    case 'windows': return { said: { windows: await windows() } }
    case 'activate': return await activate(a), {}
    case 'pointer': return { said: { pointer: at } }
    case 'move': return move(Number(a), Number(b)), {}
    case 'button': return press(a as Button, b === 'down'), {}
    // the wheel of a mouse turns by lines, a line has ten points, and up is more than nothing
    case 'wheel': return post(graphics.CGEventCreateScrollWheelEvent2(null, 0, 2, -Math.round(Number(b) / 3), -Math.round(Number(a) / 3), 0)), {}
    case 'key': return key(Number(a), b === 'down'), {}
    case 'text': return await type(Buffer.from(a, 'base64').toString('utf8')), {}
    // a phone in Xcode's simulator (../../phone/ios): where its screen is, and with 'all' what is on it
    case 'phone': return { said: (await import('./parts.ts')).phoneIn(Number(a), Buffer.from(b, 'base64').toString('utf8'), c === 'all') }
    case 'copied': return { said: { text: Buffer.from(await ran(['/usr/bin/pbpaste', '-Prefer', 'txt'])).toString('base64') } }
    default: throw new Error('unknown')
  }
}

if (import.meta.main) {
  const size = sizeNow()
  Object.assign(at, { x: Math.round(size.width / 2), y: Math.round(size.height / 2) })
  for await (const line of createInterface({ input: process.stdin })) {
    const words = line.split('\t')
    const { said, bytes } = await answer(words).catch((error: unknown) => ({ said: { error: error instanceof Error ? error.message : `${String(error)} (${userInfo().username})` }, bytes: null }))
    await Bun.write(Bun.stdout, Buffer.concat([Buffer.from(`${JSON.stringify({ id: Number(words[0]), ...said, ...(words[1] === 'picture' && { bytes: bytes?.length ?? 0 }) })}\n`), bytes ?? Buffer.alloc(0)]))
  }
}
