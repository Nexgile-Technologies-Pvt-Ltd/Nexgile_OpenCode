/**
 * What a person hears who does not see the page when a press of theirs moves the focus: a question comes in the place of its button, a dialog opens, somebody goes back. Each is
 * told once and heard twice: in `heard.e2e.ts` as what the page gives to a screen reader, and in `by-ear/moves.e2e.ts` with a real one.
 */
import type { BrowserContext, Page } from '@playwright/test'
import type { Bench } from './bench.ts'
import { BUTTONS } from './buttons.ts'
import { settled } from './settled.ts'

export interface Step {
  press(): Promise<void>
  /** They hear all of it, in this order. The names of the parts of the page in between are up to the screen reader. */
  hears: RegExp[]
}
export type Move = (bench: Bench, context: BrowserContext) => Promise<{ page: Page; steps: Step[] }>

const unique = (start: string): string => `${start}-${crypto.randomUUID().slice(0, 8)}`

/** A button that asks once more: the question and the button on which the person is then, and after "Go back" the first button again. */
const asks =
  (button: string, first: RegExp, question: RegExp, sure: RegExp): Move =>
  async (bench, context) => {
    const { page, button: sureButton } = await BUTTONS[button]!.open(bench, context)
    const group = page.getByRole('group').filter({ has: sureButton() })
    await group.getByRole('button', { name: 'Go back' }).press('Enter')
    await settled(page)
    const enter = (): Promise<void> => page.keyboard.press('Enter')
    const back = async (): Promise<void> => {
      await page.keyboard.press('Tab')
      await enter()
    }
    return { page, steps: [{ press: enter, hears: [question, sure] }, { press: back, hears: [first] }, { press: enter, hears: [question, sure] }] }
  }

async function signedIn(bench: Bench, context: BrowserContext, area: string, path: string, roles: string[]): Promise<Page> {
  await bench.signInAs(context, unique('Pia'), { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await settled(page)
  return page
}
const pressed = (page: Page, name: string) => () => page.getByRole('main').getByRole('button', { name, exact: true }).press('Enter')

export const MOVES: Record<string, Move> = {
  'whether somebody has left': asks('somebody has left', /^Ludo-\w+ has left/, /^Ludo-\w+ loses every role in this area at once/, /^Take every role away/),
  'whether a key is taken back': asks('a key that is taken back', /^Take back “Export-\w+”/, /^The next request of this program is refused\. This cannot be undone/, /^Take the key back/),
  'whether an agent loses its access': asks('the end of the access of an agent', /^Take away the access of “Books refunds”/, /^From now on, each of its calls to a system is refused\./, /^Take the access away/),
  'whether an approval is withdrawn': asks('the approval of a document, withdrawn', /^Withdraw(?: push button)?\.?$/, /^From then on no agent decides with this document/, /^Withdraw the approval/),
  async 'the form for a new key'(bench, context) {
    const page = await signedIn(bench, context, 'echo', 'access', ['administrator'])
    return {
      page,
      steps: [
        { press: pressed(page, 'Make an access key'), hears: [/Make an access key$/, /^What is the program called\?/] },
        { press: pressed(page, 'Go back'), hears: [/^Make an access key/] },
      ],
    }
  },
  async 'a dialog that asks for a reason'(bench, context) {
    const page = await signedIn(bench, context, 'echo', 'agents', ['operator'])
    return {
      page,
      steps: [
        { press: pressed(page, 'Stop'), hears: [/^Why\? Everybody who sees the stop reads this\./, /^Stop everything in the area “Echo”\?/] },
        { press: () => page.keyboard.press('Escape'), hears: [/^Nothing was done\./] },
      ],
    }
  },
  async 'three requests with the same name in the inbox'(bench, context) {
    const role = unique('lead')
    const cases = [unique('INV'), unique('INV'), unique('INV')]
    for (const [index, caseKey] of cases.entries()) await bench.tell('ask', { role, hours: 20 + index, caseKey })
    const page = await signedIn(bench, context, 'finance', 'inbox', [role, 'approver'])
    const links = page.getByRole('main').getByRole('listitem').getByRole('link', { name: /^Book the refund: EUR/ })
    return { page, steps: cases.map((caseKey, index) => ({ press: () => links.nth(index).focus(), hears: [/^Book the refund: EUR 800\.00/, new RegExp(`${caseKey}.* Until `)] })) }
  },
}
