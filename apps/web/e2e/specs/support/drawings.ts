/**
 * Clickable designs and slides for the browser tests (KNW-5): a made-up shop whose two baskets are put together at sign-in, the page that
 * draws it, and the ways to a drawing without its screens.
 */
import type { FrameLocator, Page } from '@playwright/test'
import type { CreateDrawingBody, DrawingDetail } from '@nexgile/platform-client'
import { finishWith } from './chat-turns.ts'
import { clientOf, expect, type SpecsPerson, type SpecsTeam } from './specs-fixtures.ts'
import { askedChat, callTool, turnClient, turnToken, type ToolAnswer } from './turn-tools.ts'

/** Four criteria: the page shows three of them, one on its second screen. */
export const BASKET = `# Requirements: Basket merge

## Requirement 1: Put two baskets together

**User Story:** As a shopper, I want one basket after I sign in, so that nothing I chose is lost.

### Acceptance Criteria

1. WHEN a shopper signs in THE SYSTEM SHALL add the items of the basket of this phone to the basket of the account
2. WHEN an item is in both baskets THE SYSTEM SHALL keep the higher number
3. IF an item is no longer sold THEN THE SYSTEM SHALL show it greyed out

## Requirement 2: Tell what changed

**User Story:** As a shopper, I want to know what is different, so that I am not surprised when I pay.

### Acceptance Criteria

1. WHEN a price changed since the item was chosen THE SYSTEM SHALL tell it before the payment
`

/** The page of the basket: the basket, and the payment behind its button. `more` goes to the end of its body, `head` into its head. */
export function basketPage({ lamp = 'This item is no longer sold by our shop', more = '', head = '' }: { lamp?: string; more?: string; head?: string } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Your basket</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; font: 16px/1.4 system-ui, sans-serif; color: #1f2937; background: #fff; }
  .screen { display: none; min-height: 100vh; flex-direction: column; padding: 24px 20px; } .screen.on { display: flex; }
  h1 { margin: 0 0 2px; font-size: 22px; } p { margin: 0; } .second { color: #4b5563; font-size: 14px; }
  ul { margin: 20px 0; padding: 0; list-style: none; } li { display: flex; align-items: center; gap: 12px; padding: 12px 4px; }
  li i { width: 44px; height: 44px; border-radius: 8px; background: #e5e7eb; } li b { margin-left: auto; text-align: right; }
  .gone { color: #6b7280; } .all { display: flex; justify-content: space-between; margin-top: auto; padding: 16px 0; }
  button { width: 100%; min-height: 48px; border: 0; border-radius: 8px; font: inherit; font-weight: 600; color: #fff; background: #0f766e; }
  button.plain { margin-top: 12px; color: #0f766e; background: #fff; border: 1px solid #0f766e; }
</style>
${head}</head>
<body>
<main>
  <section class="screen on" id="basket" aria-label="Basket">
    <h1>Your basket</h1><p class="second">We put two baskets together</p>
    <ul>
      <li><i></i><span>Rain jacket</span><b>79.00</b></li>
      <li id="socks" data-criterion="1.2"><i></i><span>Walking socks, 2</span><b>24.00</b></li>
      <li id="lamp" class="gone" data-criterion="1.3"><i></i><span>Lamp</span><b>${lamp}</b></li>
    </ul>
    <p class="all"><span>Together</span><b>103.00</b></p>
    <button type="button" id="pay">Pay 103.00</button>
  </section>
  <section class="screen" id="payment" aria-label="Payment">
    <h1>Payment</h1>
    <p id="price" data-criterion="2.1" role="status">The jacket costs 4.00 more than last week.</p>
    <p class="all"><span>To pay</span><b>103.00</b></p>
    <button type="button" id="back" class="plain">Back to the basket</button>
  </section>
</main>
<script>
  function open(id) { document.querySelectorAll('.screen').forEach(function (s) { s.classList.toggle('on', s.id === id); }); }
  document.getElementById('pay').addEventListener('click', function () { open('payment'); });
  document.getElementById('back').addEventListener('click', function () { open('basket'); });
  document.addEventListener('drawing-show', function (event) {
    var part = document.querySelector('[data-criterion~="' + event.detail.criterion + '"]');
    if (part) open(part.closest('.screen').id);
  });
</script>
${more}</body>
</html>
`
}

/** Slides about the same. `count` of them; each says its number. */
export const slidesPage = (count: number, more = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Board of 16 January</title><style>section { padding: 80px; font: 32px/1.4 system-ui, sans-serif; color: #1f2937; } h1 { font-size: 64px; }</style></head><body>${Array.from({ length: count }, (_, i) => `<section data-slide><h1>Slide ${i + 1}</h1><p>${i === 0 ? 'One basket after the sign-in' : `Step ${i} of the plan`}</p></section>`).join('')}${more}</body></html>`

export const drawingsPath = (team: SpecsTeam, key: string, id = '') => `/o/${team.orgSlug}/specs/${key}/knowledge/drawings${id ? `/${id}` : ''}`

/** A drawing that a person uploaded, without the page of the upload. */
export const uploadedDrawing = (team: SpecsTeam, projectId: string, body: CreateDrawingBody, as?: SpecsPerson): Promise<DrawingDetail> =>
  clientOf(team, as).call('specs.drawings.create', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: crypto.randomUUID() })

/** The page inside the frame. */
export const drawnPage = (page: Page): FrameLocator => page.frameLocator('iframe[data-drawing-frame]')
/** The drawing is there and answers. */
export const drawnFrame = (page: Page) => page.locator('iframe[data-drawing-frame="ready"]')

type Act<T> = (tool: (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>) => Promise<T>

/** What the agent of `email`'s chat does with its tools for one question. */
export async function asAgent<T>(team: SpecsTeam, email: string, userId: string, projectId: string, question: string, act: Act<T>): Promise<T> {
  const turn = await askedChat(team, email, projectId, question)
  const result = await withTools(team, userId, projectId, turn, act)
  await finishWith(turn.chatId, 'Done.', {})
  return result
}

/** The same for the question that `email` just sent in the panel of their page; then the answer ends with `text`, and the page hears of it. */
export async function asAgentInPanel<T>(team: SpecsTeam, email: string, userId: string, projectId: string, text: string, act: Act<T>): Promise<T> {
  const client = clientOf(team, team.people[email]!)
  let turn: { chatId: string; messageId: string } | null = null
  await expect.poll(async () => {
    const { items } = await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId } })
    for (const chat of items) {
      const { messages } = await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })
      const answer = messages.find((m) => m.role === 'agent' && m.status === 'streaming')
      if (answer) turn = { chatId: chat.id, messageId: answer.id }
      if (turn) break
    }
    return turn !== null
  }, { timeout: 20_000 }).toBe(true)
  const result = await withTools(team, userId, projectId, turn!, act)
  await finishWith(turn!.chatId, text, {})
  return result
}

async function withTools<T>(team: SpecsTeam, userId: string, projectId: string, turn: { chatId: string; messageId: string }, act: Act<T>): Promise<T> {
  const client = await turnClient(await turnToken({ userId, orgId: team.orgId, projectId, ...turn }))
  try {
    return await act((name, args) => callTool(client, name, args))
  } finally {
    await client.close()
  }
}
