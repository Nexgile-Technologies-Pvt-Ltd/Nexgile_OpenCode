/**
 * Made-up exports of the three tools, in the layouts that their makers' pages describe (the addresses are in `../columns.ts`).
 * No export of a real project was available for them.
 */
import { bytesOf, csv, xlsx } from '../../../specs/config-tables/__tests__/made-up-tables.ts'

type Rows = ReadonlyArray<readonly unknown[]>

/** qTest: the module, the key and the name stand in cells made of all rows of the case, and texts are HTML. A second sheet per module. */
export const qTest = () =>
  xlsx(
    {
      Checkout: [
        ['Shop: test cases of 1 March'],
        ['Module', 'Name', 'Id', 'Status', 'Type', 'Description', 'Precondition', 'Test Step #', 'Test Step Description', 'Test Step Expected Result', 'Requirement Ids'],
        ['MD-1 Checkout', 'Pay by card', 'TC-101', 'Approved', 'Manual', '<p>Card payments of <b>new</b> customers</p>', 'A cart with <i>two</i> items', 1, '<p>Open the checkout<br/>and wait</p>', 'It shows the total', 'RQ-7, RQ-9'],
        ['', '', '', '', '', '', '', 2, 'Enter <card number> & press Pay', 'The order is placed', ''],
        ['MD-1 Checkout', 'Refuse an old card', 'TC-102', 'New', 'Manual', '', '', 1, 'Pay with a card of last year', 'It says that the card is too old', 'RQ-7'],
      ],
      Returns: [
        ['Module', 'Name', 'Id', 'Status', 'Type', 'Description', 'Precondition', 'Test Step #', 'Test Step Description', 'Test Step Expected Result', 'Requirement Ids'],
        ['MD-2 Returns', 'Return within 30 days', 'TC-201', 'New', 'Manual', '', '', 1, 'Return an item of last week', 'The money is paid back', ''],
      ],
      Legend: [['Colour', 'Meaning'], ['red', 'broken']],
    },
    { Checkout: ['A3:A4', 'B3:B4', 'C3:C4'] },
  )

/** ALM: one row per design step, the test's name and folder on each of them, no id, and `Description` twice. */
export const ALM_ROWS: Rows = [
  ['Subject', 'Test Name', 'Description', 'Status', 'Step Name', 'Description', 'Expected Result'],
  ['Subject\\Shop\\Login', 'Valid user', 'A person with a password', 'Ready', 'Step 1', 'Open the sign-in page', 'It asks for a name'],
  ['Subject\\Shop\\Login', 'Valid user', 'A person with a password', 'Ready', 'Step 2', 'Enter name and password', 'The start page opens'],
  ['Subject\\Shop\\Admin', 'Valid user', 'The same name in another folder', 'Ready', 'Step 1', 'Open the admin page', 'It opens'],
]
export const alm = () => xlsx({ Sheet1: ALM_ROWS })

/** Zephyr Scale: the case on its first row only. */
export const ZEPHYR_ROWS: Rows = [
  ['Key', 'Name', 'Status', 'Precondition', 'Objective', 'Folder', 'Priority', 'Coverage (Issues)', 'Test Script (Step-by-Step) - Step', 'Test Script (Step-by-Step) - Test Data', 'Test Script (Step-by-Step) - Expected Result'],
  ['SHOP-T1', 'Voucher of a new customer', 'Draft', 'A new customer', 'Vouchers are for first orders', '/Vouchers', 'High', 'SHOP-12, SHOP-13', 'Enter the voucher', 'WELCOME10', 'The price is 10 % lower'],
  ['', '', '', '', '', '', '', '', 'Order', '', 'The voucher is used up'],
  ['SHOP-T2', 'Voucher of an old customer', 'Draft', '', '', '/Vouchers', 'Low', '', 'Enter the voucher', 'WELCOME10', 'It is refused'],
]
export const zephyr = () => bytesOf(csv(ZEPHYR_ROWS, ','))

/** `count` cases of three steps, each step in a row of its own, as Zephyr writes them. `over`: another title for some. */
export function manyCases(count: number, over: Readonly<Record<number, string>> = {}): Uint8Array {
  const rows: unknown[][] = [[...ZEPHYR_ROWS[0]!]]
  for (let n = 1; n <= count; n++) {
    rows.push([`SHOP-T${n}`, over[n] ?? `Order number ${n}`, 'Draft', 'A cart', `What happens with order ${n}`, `/Orders/${n % 20}`, 'High', `SHOP-${n}`, 'Open the cart', '', 'It lists the items'])
    rows.push(['', '', '', '', '', '', '', '', 'Order', `item ${n}`, 'The order is placed'])
    rows.push(['', '', '', '', '', '', '', '', 'Open the list of orders', '', `Order ${n} is in it`])
  }
  return bytesOf(csv(rows, ','))
}
