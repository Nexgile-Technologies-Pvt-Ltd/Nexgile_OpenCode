/**
 * Commands that the agent of a chat runs in a real workspace container, as it runs them for a person: the person writes a line, a scripted model answers
 * with its shell tool, and what the command printed is what the model gets back. So a test sees what an agent sees, sandbox and all.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expect, type StartScriptedModel } from './fixtures.ts'
import { askedBy, hasTools } from './scripted.ts'

export interface Ran {
  /** What it printed, and how it ended when that was not well. */
  text: string
  /** From the call of the tool until its answer, in milliseconds. */
  ms: number
}

export class AgentShell {
  model!: Awaited<ReturnType<StartScriptedModel>>
  private readonly commands = new Map<string, { command: string; startedAt: number; done(ran: Ran): void }>()
  private count = 0

  /** `also` is asked first: what a thread in the same workspace does, for one. */
  async start(scriptedModel: StartScriptedModel, also?: (body: unknown) => FakeTurn | undefined): Promise<void> {
    this.model = await scriptedModel(
      (body) => {
        const other = also?.(body)
        if (other) return other
        const who = askedBy(body)
        if (who === 'reviewer') return { content: autoModeVerdict('allow') }
        if (who === 'coordinator') return { content: 'NO_REPLY' }
        const cue = /RUN-\d+/.exec(lastUserText(body))?.[0]
        const asked = cue ? this.commands.get(cue) : undefined
        if (who !== 'chat' || !hasTools(body) || !cue || !asked) return undefined
        if (lastMessageRole(body) === 'user') {
          asked.startedAt = Date.now()
          return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: asked.command } }] }
        }
        asked.done({ text: toolResultTexts(body).at(-1) ?? '', ms: Date.now() - asked.startedAt })
        return { content: `${cue} is over.` }
      },
      { reply: 'OK.' },
    )
  }

  /** Runs one command in the chat that is open on the page. */
  async run(page: Page, command: string, options: { timeout?: number } = {}): Promise<Ran> {
    const cue = `RUN-${++this.count}`
    const ran = new Promise<Ran>((done) => this.commands.set(cue, { command, startedAt: 0, done }))
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(cue)
    await page.keyboard.press('Enter')
    await expect(page.getByText(`${cue} is over.`)).toBeVisible({ timeout: options.timeout ?? 60_000 })
    return ran
  }
}
