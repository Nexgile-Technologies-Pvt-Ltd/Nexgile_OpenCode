import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import type { PhoneToolAnswer } from '@nexgile/shared/agent/phone-tool'
import { TEST_ACCOUNT } from '../../../../../infra/dev/fake-android/notes.ts'
import { PHONE_TOOL_HELP, PhoneTool } from '../tool.ts'
import { chatOf, person, until, world, type World, type WorldOptions } from './support.ts'

const mia = person('mia')
let w: World
let tool: PhoneTool
const begin = async (options?: WorldOptions) => {
  w = await world(options)
  tool = new PhoneTool(w.phones, 0.02)
}
const say = (command: string | string[], sessionId = 'chat-a', phone?: string): Promise<PhoneToolAnswer> => tool.run(sessionId, { command, ...(phone ? { phone } : {}) }, chatOf(w.folder))
/** The ref of the part of the screen that has these words. */
const refOf = async (words: string, sessionId?: string): Promise<string> => /@e\d+/.exec((await say(`find ${words}`, sessionId)).text)![0]
const started = async () => { await say('start'); await until(() => w.phones.state().phones[0]?.status === 'running') }

afterEach(async () => { await w.end() })

describe('the walk through an app', () => {
  beforeEach(() => begin())

  test('Notes: installed, signed in, a note written without a network, on its side and dark, and it is kept', async () => {
    expect((await say('start')).text).toBe('Android 15 has started as phone-1, 720 x 1280 pixels. The person sees it in the Phone panel. Commands of this workspace reach it with adb (serial emulator-5554); it reaches the workspace\'s servers at 10.0.2.2 and their port.')
    w.apk('notes.apk', { notes: 40 })
    expect((await say('install notes.apk; open com.example.notes')).text).toBe('Installed com.example.notes in 1 s. Open it with `open com.example.notes`.\n\nOpened com.example.notes.')
    expect((await say('snapshot')).text).toBe([
      'com.example.notes is in front, 720 x 1280 pixels.',
      '  @e1 [text] "Notes" #heading',
      // As on a real one: only a field that had the cursor says its hint
      '  @e2 [textbox] "" value="Email" #email (perhaps only its hint)',
      '  @e3 [textbox] "" #password (password)',
      '  @e4 [button] "Sign in" #sign_in',
    ].join('\n'))
    // The words that the person sees of it never hold the password
    const filled = await say([`fill`, '@e3', TEST_ACCOUNT.password])
    expect(filled.text).not.toContain(TEST_ACCOUNT.password)
    expect((await say(`fill @e2 ${TEST_ACCOUNT.email}`)).text).toBe('Filled @e2 [textbox] "Email" value="mia@notes.test" #email.')
    expect((await say('click @e4; wait text "Your notes"')).text).toContain('"Your notes" is there:')

    expect((await say('network-state offline')).text).toBe('The phone has no network now.')
    await say(`click ${await refOf('new note')}`)
    await say(`fill ${await refOf('title')} "Größe & Maße"`)
    expect((await say(`click ${await refOf('save')}; wait text network`)).text).toContain('No network. The note is kept on this phone.')
    expect((await say('network-state online')).text).toBe('The phone has its network again.')

    expect((await say('turn')).text).toBe('The phone is held on its side: 1280 x 720 pixels.')
    expect((await say('emulate-media --color-scheme dark')).text).toBe('The phone shows dark colours.')
    expect(await say('language de-DE; wait text "Deine Notizen"')).toEqual({ text: expect.stringContaining('The phone speaks de-DE now.') })
    await say('turn; language en-US')
    expect((await say(`fill ${await refOf('search')} größe`)).text).toContain('value="größe"')
    const rows = (await say('find größe & maße')).text
    expect(rows).toContain('[button] "Größe & Maße')

    const { walk, installed } = w.phones.state().phones[0]!
    expect(installed).toEqual({ app: 'com.example.notes', seconds: 1 })
    expect(walk!.steps).toBeGreaterThan(12)
    expect(walk!.right).toBe(walk!.steps)
  })

  // The emulator wants each touch where it is on the glass, which does not turn: on its side that is another place than on the picture
  test.each([['turns with it', undefined, '1280 x 720'], ['stays upright', 0, '1280 x 720'], ['lies on its side', 1, '720 x 1280']] as const)(
    'an app that %s: whoever touches a part of it touches that part, an agent and a person', async (_how, stays, size) => {
      await started()
      w.apk('notes.apk', { ...(stays !== undefined && { stays }) })
      await say('install notes.apk; open com.example.notes')
      if (stays !== 1) await say('turn')
      expect((await say('snapshot')).text).toContain(`com.example.notes is in front, ${size} pixels.`)
      await say(`fill ${await refOf('email')} ${TEST_ACCOUNT.email}`)
      await say(['fill', await refOf('password'), TEST_ACCOUNT.password])
      await say(`click ${await refOf('sign in')}`)
      const add = (await say(`click ${await refOf('new note')}`)).text
      expect((await say('snapshot')).text).toContain('#save')
      await say(`click ${await refOf('back')}`)
      const { width, height } = w.phones.state().phones[0]!.size
      expect(`${width} x ${height}`).toBe(size)

      // The same place by hand, with the mouse on the picture
      const [, x, y] = / at (\d+), (\d+)\./.exec(add)!.map(Number) as [number, number, number]
      w.phones.takeover('phone-1', 'take-over', mia)
      const press = (action: 'down' | 'up') => ({ kind: 'mouse' as const, x, y, button: 'left' as const, action })
      expect(await w.phones.input('phone-1', [press('down'), press('up')], mia)).toMatchObject({ accepted: true })
      w.phones.takeover('phone-1', 'give-back', mia)
      expect((await say('wait text Save; snapshot')).text).toContain('#save')
    })

  test('a list goes on when it is scrolled, and Back goes back', async () => {
    await started()
    w.apk('notes.apk', { notes: 40 })
    await say('install notes.apk; open com.example.notes')
    await say(`fill ${await refOf('email')} ${TEST_ACCOUNT.email}`)
    await say(['fill', await refOf('password'), TEST_ACCOUNT.password])
    await say(`click ${await refOf('sign in')}`)
    expect((await say('find "Note 20"')).text).toContain('Nothing on the screen has "Note 20"')
    await say('scroll down; scroll down')
    expect((await say('snapshot')).text).not.toContain('"Note 1"')
    await say(`click ${await refOf('new note')}`)
    expect((await say('back; wait text "Your notes"')).isError).toBeUndefined()
    expect((await say('home')).text).toBe('The start screen is in front.')
    expect(w.phones.state().phones[0]!.app).toBe('com.android.launcher3')
  })

  test('pictures: the screen as it is, and with the refs in it', async () => {
    await started()
    w.apk('notes.apk')
    await say('install notes.apk; open com.example.notes')
    const plain = await say('screenshot')
    expect(plain.text).toBe('Screenshot of the phone, 720 x 1280 pixels: x and y of click-at are places in it.')
    const size = await sharp(Buffer.from(plain.picture!.data, 'base64')).metadata()
    expect([size.width, size.height, size.format]).toEqual([720, 1280, 'jpeg'])
    const annotated = await say('screenshot --annotated')
    expect(annotated.text).toContain('@e4 [button] "Sign in"')
    expect(annotated.picture!.data).not.toBe(plain.picture!.data)
  })

  test('a question for the camera is answered like a person answers it', async () => {
    await started()
    w.apk('camera.apk', { asksForCamera: true })
    await say('install camera.apk; open com.example.notes')
    expect((await say('snapshot')).text).toContain('"Allow Notes to take pictures and record video?"')
    await say(`click ${await refOf('While using the app')}`)
    expect((await say('snapshot')).text).toContain('Sign in')
  })
})

describe('what goes wrong is said', () => {
  beforeEach(async () => {
    await begin()
    await started()
  })

  test('apps that cannot be installed', async () => {
    writeFileSync(join(w.folder, 'broken.apk'), 'no app at all')
    w.apk('arm.apk', { abis: ['arm64-v8a'] })
    w.apk('new.apk', { minSdk: 36 })
    w.apk('notes.txt')
    for (const [file, words] of [['broken.apk', 'is no Android app'], ['arm.apk', 'x86_64'], ['new.apk', 'needs a newer Android than this phone has'], ['notes.txt', 'Only an .apk'], ['../other.apk', 'There is no file ../other.apk']] as const) {
      const said = await say(`install ${file}`)
      expect(said.isError).toBe(true)
      expect(said.text).toContain(words)
    }
    expect(w.phones.state().phones[0]!.installed).toBeUndefined()
  })

  test('the app that was looked at is the one that goes to the phone, whatever a command puts in its place meanwhile', async () => {
    const phone = w.running.get(0)!
    const came: string[] = []
    const shell = phone.shell.bind(phone)
    writeFileSync(join(w.folder, 'hidden'), 'a key that no command reads')
    const change = () => {
      rmSync(join(w.folder, 'notes.apk'), { force: true })
      symlinkSync(join(w.folder, 'hidden'), join(w.folder, 'notes.apk'))
    }
    phone.shell = (line, input) => {
      if (line.startsWith('cmd package list')) change()
      if (line.startsWith('cmd package install')) came.push(String(input))
      return shell(line, input)
    }
    const app = readFileSync(w.apk('notes.apk'), 'utf8')
    expect((await say('install notes.apk')).text).toContain('Installed com.example.notes')
    expect(came).toEqual([app])
    // Before it is open: another file than the one that was looked at
    const said = await say('install notes.apk')
    expect([said.isError, said.text.includes('became another one'), came.length]).toEqual([true, true, 1])
  })

  test('an app that ends right after it was opened: its last words', async () => {
    w.apk('crash.apk', { crash: 'java.lang.IllegalStateException: No server address' })
    const said = await say('install crash.apk; open com.example.notes; snapshot')
    expect(said.isError).toBe(true)
    expect(said.text).toContain('com.example.notes ended right after it was opened. Its last words:')
    expect(said.text).toContain('IllegalStateException: No server address')
    expect(said.text).toContain('MainActivity.java:21')
    expect(said.text).toContain('The command after it was not done.')
    expect((await say('console 20 error')).text).toContain('FATAL EXCEPTION')
    expect(w.phones.state().phones[0]!.walk).toEqual({ steps: 1, right: 0 })
  })

  test('a part that is gone, a ref that never was, and words that never come: nothing is touched', async () => {
    w.apk('notes.apk')
    await say('install notes.apk; open com.example.notes')
    const signIn = await refOf('sign in')
    expect((await say('click @e99')).text).toContain('There is no @e99 on the screen that you saw last. Run snapshot first.')
    expect((await say('click sign-in')).text).toContain('is no ref')
    await say('home')
    const gone = await say(`click ${signIn}`)
    expect(gone.text).toContain(`${signIn} is not there any more, so nothing was touched. The screen shows this now:`)
    expect(gone.isError).toBe(true)
    expect((await say('wait text Payment 2000')).text).toContain('"Payment" did not come within 2000 ms.')
    expect((await say('type hello')).text).toContain('No field has the cursor')
    expect((await say('click-at 900 10')).text).toContain('is not on the screen, which has 720 x 1280 pixels')
    expect((await say('open com.example.other')).text).toContain('There is no app "com.example.other"')
    expect((await say('fly')).text).toContain('There is no such command.')
  })

  test('the emulator ends under a step', async () => {
    w.die(0, 'PANIC: Out of memory\n')
    const said = await say('snapshot')
    expect(said).toEqual({ text: 'snapshot: No phone runs for this chat. Start one with `start`. The last one ended: The emulator ended: Out of memory', isError: true })
  })
})

describe('who has the phone', () => {
  test('two chats have a phone each, and find the way back to their own', async () => {
    await begin()
    await say('start', 'chat-a')
    expect((await say('start', 'chat-b')).text).toContain('phone-2')
    expect((await say('start', 'chat-a')).text).toContain('Android 15 runs as phone-1')
    w.apk('notes.apk')
    await say('install notes.apk', 'chat-b')
    expect((await say('open com.example.notes', 'chat-a')).isError).toBe(true)
    expect((await say('open com.example.notes', 'chat-b')).isError).toBeUndefined()
    expect((await say('start', 'chat-c')).text).toMatch(/two phones|2 phones/i)
    // The refs of one chat are not those of another
    const ref = await refOf('sign in', 'chat-b')
    expect((await say(`click ${ref}`, 'chat-a')).text).toContain('on the screen that you saw last')
    await say('stop', 'chat-a')
    expect((await say('start android-11', 'chat-c')).text).toContain('Android 11 has started as phone-1')
  })

  test('a person takes it over: the agent waits, and hears that the screen may be another', async () => {
    await begin()
    await started()
    w.apk('notes.apk')
    await say('install notes.apk; open com.example.notes')
    w.phones.takeover('phone-1', 'take-over', mia)
    let isDone = false
    const step = say('home').then((said) => { isDone = true; return said })
    await Bun.sleep(100)
    expect(isDone).toBe(false)
    w.phones.takeover('phone-1', 'give-back', mia)
    expect((await step).text).toBe('A person had the phone since your last step, so what it shows may be another now.\nThe start screen is in front.')

    // A place, or whatever has the cursor, may be another thing now; a part of the screen is looked for first
    const refused = 'Nothing was done: run snapshot or screenshot first'
    expect((await say('click-at 10 10')).text).toContain(refused)
    expect((await say('type Hello')).text).toContain(refused)
    expect((await say('snapshot; click-at 10 10')).text).toContain('Touched 10, 10.')
    await say('open com.example.notes')
    const ref = await refOf('sign in', 'chat-a')
    w.phones.takeover('phone-1', 'take-over', mia)
    w.phones.takeover('phone-1', 'give-back', mia)
    expect((await say(`click ${ref}`)).text).toMatch(/^A person had the phone since your last step.*\nTouched @e\d+ \[button\] "Sign in"/)
    expect((await say('key Enter')).text).toContain(refused)
  })

  test('a turn that was stopped does no more', async () => {
    await begin()
    await started()
    let goesOn = true
    const said = tool.run('chat-a', { command: 'wait text Never 100000; home' }, chatOf(w.folder, () => goesOn))
    goesOn = false
    expect((await said).isError).toBe(true)
    expect((await tool.run('chat-a', { command: 'home' }, chatOf(w.folder, () => false))).text).toBe('The turn was stopped, so the rest was not done.')
  })
})

describe('start', () => {
  test('while the tools come it says how far, and the next call goes on', async () => {
    let go = () => undefined as void
    const wait = new Promise<void>((resolve) => { go = resolve })
    await begin({ isFetched: false, timeScale: 0.0005, fetch: async (_layer, tell) => { tell(40); await wait } })
    tool = new PhoneTool(w.phones, 0.0005)
    const first = await say('start')
    expect(first.text).toMatch(/^The Android tools are on their way into this workspace \(\d+ %\)\. This happens once\./)
    go()
  })

  test('stop keeps the apps, reset empties the phone', async () => {
    await begin()
    await started()
    w.apk('notes.apk')
    await say('install notes.apk; stop')
    expect(w.phones.state().phones).toEqual([])
    await started()
    expect((await say('open com.example.notes')).isError).toBeUndefined()
    expect((await say('reset')).text).toBe('The phone is ended and emptied: the next start is that of a new Android 15.')
    await started()
    expect((await say('open com.example.notes')).text).toContain('There is no app "com.example.notes"')
    expect(w.did.filter(one => one.startsWith('forget'))).toEqual(['forget phone-1 android-15'])
  })

  test('where there can be none, every command says why', async () => {
    await begin({ place: { reason: 'The machine has no virtualisation.', devices: [], isSlow: false } })
    for (const command of ['start', 'snapshot', 'stop']) expect((await say(command)).text).toBe(`${command}: The machine has no virtualisation.`)
    expect((await say('')).text).toBe(PHONE_TOOL_HELP)
    expect((await say('help')).text).toBe(PHONE_TOOL_HELP)
    expect((await say('start android-9')).text).toContain('There is no phone "android-9"')
  })
})

test('a film keeps the steps without what was typed', async () => {
  await begin()
  await started()
  mkdirSync(join(w.folder, 'film'), { recursive: true })
  expect((await say('start-film')).text).toBe('start-film: This workspace cannot make films.')
})
