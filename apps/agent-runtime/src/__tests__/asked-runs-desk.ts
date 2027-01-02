/**
 * The model that answers questions about runs in the browser tests (OBS-6): the scripted one of `bun run agents:dev` (infra/dev/asked-about-runs.ts), which chooses a tool by the words of the
 * question. Each area asks a model with its own name, so what goes wrong in one of them does not go wrong in the others. The same desk translates texts (infra/dev/translated-texts.ts).
 */
import { startStackFakeLlm } from '../../../../infra/dev/fake-llm.ts'
import { playMadeUpAgents } from '../../../../infra/dev/made-up-agents.ts'

/** For the panel as it is drawn, for people with fewer rights, for the buttons, for what goes wrong, for the settings, for a thousand runs, where no model is set up, and where the part is off. */
export const PLAIN_QUESTION_AREAS = ['augur', 'sibyl', 'oracle', 'omen', 'seer', 'pythia', 'hush', 'mute']
/** In `mute` nobody can ask. */
export const askedParts = (area: string): string[] => (area === 'mute' ? ['runs'] : ['runs', 'run_questions'])
/** What stands in the settings about each of them. The agents there have the model of `bookings`. In `hush` the settings name a role that the area has no model for. */
export const askedSettings = (area: string): { is?: string; roles: string } => ({
  ...(area !== 'mute' && { is: `    runQuestions: { model: ${area === 'hush' ? 'nobody' : 'quick'}, money: "2.00" }\n` }),
  roles: `{ main: { connection: own, model: made-up, prices: { input: '3.00', output: '15.00' } }, quick: { connection: asked-runs, model: ${area}, prices: { input: '1.00', output: '5.00' } } }`,
})


/** Where a model puts what waits for a yes or an answer into the language of its reader: for the page as it is drawn, for the setting, for what goes wrong, for the buttons, and where the part is off. */
export const TRANSLATED_AREAS = ['babel', 'rosetta', 'mumble', 'dragoman', 'monoglot']
/** In `monoglot` nobody can ask for it. */
export const translatedParts = (area: string): string[] => ['flows', 'runs', 'settings', 'models', 'usage', ...(area === 'monoglot' ? [] : ['translations'])]
export const translatedSettings = (area: string): { is?: string; roles: string } => ({
  ...(area !== 'monoglot' && { is: '    translations: { model: quick, money: "2.00" }\n' }),
  roles: `{ main: { connection: own, model: made-up, prices: { input: '3.00', output: '15.00' } }, quick: { connection: asked-runs, model: ${area}, prices: { input: '1.00', output: '5.00' } } }`,
})

export interface AskedTrouble {
  /** The vendor answers this and nothing else. */
  status?: number
  /** Each answer takes so long. */
  waitMs?: number
}

export class AskedRunsDesk {
  private readonly troubles = new Map<string, AskedTrouble>()
  private readonly server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: (request) => this.answer(request) })
  private constructor(private readonly model: Awaited<ReturnType<typeof startStackFakeLlm>>) {}

  static async open(): Promise<AskedRunsDesk> {
    return new AskedRunsDesk(await startStackFakeLlm({ port: 0, play: playMadeUpAgents }))
  }

  private async answer(request: Request): Promise<Response> {
    const body = await request.text()
    const area = String((JSON.parse(body || '{}') as { model?: string }).model ?? '')
    const { status, waitMs = 0 } = this.troubles.get(area) ?? {}
    if (status !== undefined) return Response.json({ error: { message: 'Not now' } }, { status })
    await Bun.sleep(waitMs)
    return fetch(new URL(new URL(request.url).pathname, this.model.baseUrl), { method: request.method, headers: { 'content-type': 'application/json' }, ...(body && { body }) })
  }

  get connection(): string {
    return `    asked-runs: { kind: openai-compatible, address: '${this.server.url.origin}/v1', key: none }\n`
  }
  /** From now on. Without anything, it answers again. */
  plan(area: string, trouble: AskedTrouble): void {
    this.troubles.set(area, trouble)
  }

  async stop(): Promise<void> {
    await this.server.stop(true)
    await this.model.close()
  }
}
