/**
 * Whoever presses a button and goes on to another page before the answer comes stays on that page. So what leads on after an answer goes through `wayFromHere`, taken at the
 * press, or `useWayFromHere` in a page, and not through `navigateShell`. This reads the whole app for a `navigateShell` that runs later than its press.
 */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join } from 'node:path'
import { lateMoves as lateIn } from '@nexgile/ui/late-moves'

const SRC = join(import.meta.dir, '../..')

/** Where it is right that `navigateShell` runs later, how often, and why. What asks whether the person is still there in the statement of the move itself needs no line here: see `GUARDS`. */
const RIGHT: Record<string, readonly [count: number, why: string]> = {
  'settings/components/LeaveOrgDialog.tsx': [1, 'no page of an organisation is there for somebody who left it'],
  'settings/pages/GeneralPage.tsx': [2, 'no page of a deleted organisation is there; with a new address of the organisation, each page has a new one'],
  // pages before the product, with nothing beside them to go on to
  'guest/GuestInvitePage.tsx': [4, 'an invitation'],
  'pages/EmailSignIn.tsx': [1, 'nobody is signed in yet'],
  'pages/InvitePage.tsx': [3, 'an invitation'],
  'pages/WelcomePage.tsx': [1, 'the first page of somebody without an organisation'],
  'pages/first-run/CompanyCard.tsx': [1, 'the first page of somebody without an organisation'],
  'pages/first-run/FirstRunPage.tsx': [2, 'the first page of somebody without an organisation'],
  'pages/WayBackPage.tsx': [1, 'the way back from the sign-in of a company'],
  'privacy/RestoreOrgPage.tsx': [1, 'an organisation that is deleted has no other page'],
  'oauth/ConsentPage.tsx': [1, 'a program asks for access'],
  'oauth/DevicePage.tsx': [1, 'a program asks for access'],
  'setup-step/FinishStep.tsx': [1, 'somebody from outside who does one step sees nothing else'],
  'setup-step/SetupStepPage.tsx': [2, 'somebody from outside who does one step sees nothing else'],
  // they ask before, in a statement of its own
  'cloud/agents/CoworkPage.tsx': [1, 'the page that looks for the workspace stops when it is left'],
  'cloud/agents/direct-home.ts': [1, 'compares the address of the press'],
  'cloud/published/OnePublished.tsx': [1, 'the page stops reading when it is left'],
  'shell/ProductNav.tsx': [1, 'compares the address of the press'],
  'specs/components/CopyProjectDialog.tsx': [1, 'a dialog that was closed keeps nothing'],
  'specs/items/RunInCloudDialog.tsx': [1, 'a dialog that was closed keeps nothing'],
  'specs/plan/BuildCard.tsx': [1, 'says instead that nothing was started'],
  'specs/start/SpecStartPage.tsx': [2, 'keeps the words instead'],
  'studio/as-file/TakeInDialog.tsx': [1, 'a dialog that was closed stays closed'],
  'studio/start/StudioStartPage.tsx': [1, 'keeps the words instead'],
}

/** Asked right before the move: whether the person is still where they pressed. */
const GUARDS = /\b(isThere|isStillThere|isActive)\(\)|\b(here|live|wanted|open|alive)\.current\b|\blive\b/

const lateMoves = (code: string): string[] => lateIn(new Bun.Transpiler({ loader: 'tsx', target: 'browser' }).transformSync(code), 'navigateShell', GUARDS)

describe('what leads on after an answer', () => {
  test('is found wherever it stands', () => {
    expect(lateMoves("async function a() { navigateShell('/o'); await b(); navigateShell('/p') }")).toHaveLength(1)
    expect(lateMoves("const a = async () => { try { await b() } catch { return } if (c) { navigateShell('/p') } }")).toHaveLength(1)
    expect(lateMoves("const a = <B onDone={async (x) => { await c(`${x}}`); navigateShell('/p') }} />")).toHaveLength(1)
    expect(lateMoves("b().then(() => { navigateShell('/p') }); b().then(() => navigateShell('/p'))")).toHaveLength(2)
    expect(lateMoves("const a = <B onDeleted={() => navigateShell('/p')} />; const c = <B onMade={(x) => { d(); if (x) { navigateShell('/p') } }} />; useB({ onSaved: ({ x }) => navigateShell('/p') })")).toHaveLength(3)
    expect(lateMoves("const open = (id) => navigateShell(id); function show(id) { c(); navigateShell(id) } const a = <B onMade={(x) => { open(x) }} />; async function d() { await b(); show('/p'); e.open() } open('/p')")).toHaveLength(2)
    expect(lateMoves("const a = <B onDeleted={() => leadOn('/p')} onPick={(x) => navigateShell('/p')} onClose={() => { navigateShell('/p') }} />")).toHaveLength(0)
    expect(lateMoves("async function a() { await b(); c = () => navigateShell('/p'); return () => { navigateShell('/p') } }")).toHaveLength(0)
    expect(lateMoves("async function a() { const go = wayFromHere(); await b(); go('/p') }")).toHaveLength(0)
  })

  test('does not take the person away from another page', async () => {
    const found: string[] = []
    for await (const file of new Glob('**/*.{ts,tsx}').scan(SRC)) {
      const name = file.replaceAll('\\', '/')
      if (name.includes('__tests__')) continue
      const code = await Bun.file(join(SRC, file)).text()
      if (!code.includes('navigateShell(')) continue
      const late = lateMoves(code)
      if (late.length > 0) found.push(`${name}: ${late.length}`)
    }
    expect(found.sort()).toEqual(Object.entries(RIGHT).map(([name, [count]]) => `${name}: ${count}`).sort())
    // it reads the whole app, which takes a busy computer with Windows more than the usual five seconds
  }, 60_000)
})
