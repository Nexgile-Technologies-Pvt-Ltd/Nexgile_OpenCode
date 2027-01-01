/**
 * MCH-11: what is on the screen of a phone in Xcode's simulator, for ./macos.ts: the simulator gives the parts of the app in it to the accessibility service of
 * macOS, as it does for somebody who cannot see them. macOS lets a program ask for them once a person gave it the consent "Accessibility".
 */
import { dlopen } from 'bun:ffi'
import type { Address } from './smaller.ts'

const FRAMEWORKS = '/System/Library/Frameworks'
const access = dlopen(`${FRAMEWORKS}/ApplicationServices.framework/ApplicationServices`, {
  AXUIElementCreateApplication: { args: ['i32'], returns: 'ptr' },
  AXUIElementSetMessagingTimeout: { args: ['ptr', 'f32'], returns: 'i32' },
  AXUIElementCopyAttributeValue: { args: ['ptr', 'ptr', 'ptr'], returns: 'i32' },
  AXUIElementCopyMultipleAttributeValues: { args: ['ptr', 'ptr', 'u32', 'ptr'], returns: 'i32' },
  AXUIElementSetAttributeValue: { args: ['ptr', 'ptr', 'ptr'], returns: 'i32' },
  AXUIElementPerformAction: { args: ['ptr', 'ptr'], returns: 'i32' },
  AXValueGetValue: { args: ['ptr', 'u32', 'ptr'], returns: 'bool' },
  AXValueGetTypeID: { args: [], returns: 'u64' },
}).symbols
const core = dlopen(`${FRAMEWORKS}/CoreFoundation.framework/CoreFoundation`, {
  CFRelease: { args: ['ptr'], returns: 'void' },
  CFGetTypeID: { args: ['ptr'], returns: 'u64' },
  CFStringCreateWithCString: { args: ['ptr', 'ptr', 'u32'], returns: 'ptr' },
  CFStringGetTypeID: { args: [], returns: 'u64' },
  CFStringGetLength: { args: ['ptr'], returns: 'i64' },
  CFStringGetCString: { args: ['ptr', 'ptr', 'i64', 'u32'], returns: 'bool' },
  CFBooleanGetTypeID: { args: [], returns: 'u64' },
  CFBooleanGetValue: { args: ['ptr'], returns: 'bool' },
  CFNumberGetTypeID: { args: [], returns: 'u64' },
  CFNumberGetValue: { args: ['ptr', 'i64', 'ptr'], returns: 'bool' },
  CFArrayGetTypeID: { args: [], returns: 'u64' },
  CFArrayGetCount: { args: ['ptr'], returns: 'i64' },
  CFArrayGetValueAtIndex: { args: ['ptr', 'i64'], returns: 'ptr' },
  CFArrayCreate: { args: ['ptr', 'ptr', 'i64', 'ptr'], returns: 'ptr' },
}).symbols

const UTF8 = 0x08000100
const DOUBLE = 13
const [POINT, SIZE] = [1, 2]
const ANSWER_SECONDS = 5
/** A list of thousands of rows says only those that it shows, and some around them. */
const MOST_PARTS = 1_500
const DEEPEST = 60

export interface SaidPart {
  role: string
  subrole?: string
  title?: string
  label?: string
  value?: string
  hint?: string
  id?: string
  box: { x: number; y: number; width: number; height: number }
  isDisabled?: true
  isFocused?: true
  isSelected?: true
}

// they live as long as this program
const words = new Map<string, Address>()
const word = (text: string): Address => {
  const known = words.get(text)
  if (known) return known
  const made = core.CFStringCreateWithCString(null, Buffer.from(`${text}\0`), UTF8)!
  words.set(text, made)
  return made
}

const ASKED = ['AXRole', 'AXSubrole', 'AXTitle', 'AXDescription', 'AXValue', 'AXPlaceholderValue', 'AXIdentifier', 'AXPosition', 'AXSize', 'AXEnabled', 'AXFocused', 'AXSelected', 'AXChildren'] as const
type Asked = typeof ASKED[number]
let asked: Address | null = null
const askedList = (): Address => (asked ??= core.CFArrayCreate(null, new BigUint64Array(ASKED.map((name) => BigInt(word(name)))), ASKED.length, null)!)

const kinds = { text: core.CFStringGetTypeID(), yes: core.CFBooleanGetTypeID(), number: core.CFNumberGetTypeID(), list: core.CFArrayGetTypeID(), place: access.AXValueGetTypeID() }

/** A value as this language has it; of a list its pointers, which live as long as the list. */
function read(value: Address | null): string | number | boolean | [number, number] | Address[] | null {
  if (!value) return null
  const kind = core.CFGetTypeID(value)
  if (kind === kinds.text) {
    const buffer = Buffer.alloc(Number(core.CFStringGetLength(value)) * 3 + 1)
    return core.CFStringGetCString(value, buffer, buffer.length, UTF8) ? buffer.toString('utf8', 0, buffer.indexOf(0)) : null
  }
  if (kind === kinds.yes) return core.CFBooleanGetValue(value)
  if (kind === kinds.number) {
    const into = new Float64Array(1)
    return core.CFNumberGetValue(value, DOUBLE, into) ? into[0]! : null
  }
  if (kind === kinds.list) return Array.from({ length: Number(core.CFArrayGetCount(value)) }, (_, i) => core.CFArrayGetValueAtIndex(value, i)).filter((one) => one !== null)
  if (kind === kinds.place) {
    const into = new Float64Array(2)
    // what it could not say is such a value too, of another kind
    return access.AXValueGetValue(value, POINT, into) || access.AXValueGetValue(value, SIZE, into) ? [into[0]!, into[1]!] : null
  }
  return null
}

/** What the service says when a program did not answer in time. An element that went meanwhile has another number. */
const NO_ANSWER = -25204

/** Asks an element for everything at once, and calls `then` while the answer lives. Fails at once when the simulator is too busy to answer: each question would wait as long. */
function ask<T>(element: Address, then: (said: Partial<Record<Asked, ReturnType<typeof read>>>) => T): T | null {
  const into = new BigUint64Array(1)
  const code = access.AXUIElementCopyMultipleAttributeValues(element, askedList(), 0, into)
  if (code === NO_ANSWER) throw new Error('the simulator does not answer')
  if (code !== 0) return null
  const list = Number(into[0]) as Address
  if (!list) return null
  try {
    return then(Object.fromEntries(ASKED.map((name, i) => [name, read(core.CFArrayGetValueAtIndex(list, i))])))
  } finally {
    core.CFRelease(list)
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
const list = (value: unknown): Address[] => (Array.isArray(value) ? value as Address[] : [])
const boxOf = (said: Partial<Record<Asked, unknown>>): SaidPart['box'] | null => {
  const [at, size] = [said.AXPosition, said.AXSize]
  return Array.isArray(at) && Array.isArray(size) ? { x: at[0], y: at[1], width: size[0], height: size[1] } : null
}

/** The group in the simulator's window that is the phone's own screen. */
const PHONE_SCREEN = 'iOSContentGroup'

/** Brings the window of the phone with this name to the front, and says where its screen is, and with `isWhole` what is on it. */
export function phoneIn(pid: number, name: string, isWhole: boolean): { frame: SaidPart['box']; parts: SaidPart[] } {
  const app = access.AXUIElementCreateApplication(pid)
  if (!app) throw new Error('the simulator does not run')
  try {
    access.AXUIElementSetMessagingTimeout(app, ANSWER_SECONDS)
    const into = new BigUint64Array(1)
    const code = access.AXUIElementCopyAttributeValue(app, word('AXWindows'), into)
    const windows = Number(into[0]) as Address
    if (code !== 0 || !windows) throw new Error(`the simulator does not say its windows (${code})`)
    try {
      const window = list(read(windows)).find((one) => ask(one, (said) => text(said.AXTitle).startsWith(name)))
      if (!window) throw new Error('the simulator has no window for this phone')
      access.AXUIElementPerformAction(window, word('AXRaise'))
      const found = inside(window, 0, isWhole)
      if (!found) throw new Error('the simulator does not say where the screen of this phone is')
      return found
    } finally {
      core.CFRelease(windows)
    }
  } finally {
    core.CFRelease(app)
  }
}

function inside(element: Address, depth: number, isWhole: boolean): { frame: SaidPart['box']; parts: SaidPart[] } | null {
  if (depth > 8) return null
  return ask(element, (said) => {
    const frame = boxOf(said)
    if (said.AXSubrole === PHONE_SCREEN && frame) {
      const parts: SaidPart[] = []
      if (isWhole) for (const child of list(said.AXChildren)) collect(child, 0, parts)
      return { frame, parts }
    }
    for (const child of list(said.AXChildren)) {
      const found = inside(child, depth + 1, isWhole)
      if (found) return found
    }
    return null
  })
}

function collect(element: Address, depth: number, into: SaidPart[]): void {
  if (depth > DEEPEST || into.length >= MOST_PARTS) return
  ask(element, (said) => {
    const box = boxOf(said)
    if (box) {
      const part: SaidPart = { role: text(said.AXRole), box }
      const more = { subrole: text(said.AXSubrole), title: text(said.AXTitle), label: text(said.AXDescription), value: text(said.AXValue), hint: text(said.AXPlaceholderValue), id: text(said.AXIdentifier) }
      for (const [name, value] of Object.entries(more)) if (value !== '') Object.assign(part, { [name]: value.slice(0, 2_000) })
      if (said.AXEnabled === false) part.isDisabled = true
      if (said.AXFocused === true) part.isFocused = true
      if (said.AXSelected === true) part.isSelected = true
      into.push(part)
    }
    for (const child of list(said.AXChildren)) collect(child, depth + 1, into)
  })
}
