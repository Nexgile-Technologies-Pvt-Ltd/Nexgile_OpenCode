/**
 * n8n, on a server of the company or in the cloud. https://docs.n8n.io/connect/n8n-api
 *
 * Its interface can switch workflows on and off and read their runs, and it cannot start one. A workflow is started at the address of its Webhook node
 * (https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook), which knows nothing of the key of the interface: `signs` of the
 * description signs that request. n8n answers it without the number of the run. So the request carries a mark of ours in a header, and the run that has
 * it is ours: n8n keeps the headers with the first step of each run.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone, NotYet, StillAtWork, TookLonger } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type Asks, each, got, sent } from './asking.ts'
import { filled, inAnswer, isNotThere, isText, mostOf, textOrNull } from './common.ts'
import type { AppFunction, AppFunctions, ChoiceReader, FunctionParts, PrepareParts } from './index.ts'
import { type AppShows, beforeItGoes } from './shown.ts'

const MARK = 'x-nexgile-call'
/** As many as the interface gives with one call. */
const PAGE = 250
const USUAL = 100
/** A workflow can answer when it is over. For so long that answer is waited for, and after it the run is looked for. */
const ANSWERS_WITHIN_MS = 15_000
/** n8n has the run at once, and with many workers a moment later. */
const LOOKS_MS = [0, 1_000, 2_000, 4_000]
/** So many of the newest runs are looked at for our mark. */
const MOST_LOOKED_AT = 40
/** n8n switches the triggers on in the background: https://docs.n8n.io/connect/n8n-api/build-and-run/workflows#retrieve-the-publication-status-of-a-workflow */
const IS_ON_MS = [0, 500, 1_000, 2_000, 4_000, 8_000]
/** A result that is longer is cut. An agent reads no more of it. */
const LONGEST_RESULT = 200_000

interface Node {
  id?: string
  name: string
  type: string
  disabled?: boolean
  webhookId?: string
  parameters?: JsonObject
}
interface Workflow {
  id: string
  name: string
  description?: string | null
  active?: boolean
  activeVersionId?: string | null
  versionId?: string
  isArchived?: boolean
  updatedAt: string
  tags?: Array<{ name: string }>
  nodes: Node[]
  activeVersion?: { nodes?: Node[] } | null
  settings?: { saveDataSuccessExecution?: string } | null
}
interface Run {
  id: string | number
  workflowId?: string | number | null
  status?: string
  finished?: boolean
  mode?: string
  retryOf?: string | number | null
  startedAt?: string | null
  stoppedAt?: string | null
  waitTill?: string | null
  data?: JsonObject | null
  dataTooLargeToDisplay?: boolean
}

const half = () => new TypeError('This n8n gave half an answer.')
const siteOf = ({ settings }: Pick<FunctionParts, 'settings'>): string => `https://${settings.host}`

const STATES: Readonly<Record<string, string>> = { new: 'waits_for_a_place', running: 'at_work', waiting: 'waits', success: 'done', error: 'failed', crashed: 'failed', canceled: 'stopped' }
const GOES_ON: ReadonlySet<string> = new Set(['waits_for_a_place', 'at_work', 'waits'])
/** What stands for each state over there. "failed" is two of them, and the interface takes one at a time. */
const THEIR_STATES: Readonly<Record<string, readonly string[]>> = { waits_for_a_place: ['new'], at_work: ['running'], waits: ['waiting'], done: ['success'], failed: ['error', 'crashed'], stopped: ['canceled'] }
const STARTED_BY: Readonly<Record<string, string>> = { webhook: 'address', trigger: 'trigger', manual: 'hand', retry: 'repeat', integrated: 'workflow', error: 'error', chat: 'chat', agent: 'agent' }

/** An older n8n says only whether it is on. */
const isOn = ({ activeVersionId, active }: Workflow): boolean => (activeVersionId === undefined ? active === true : activeVersionId !== null)
const pageOf = (parts: Pick<FunctionParts, 'settings'>, { id }: Workflow): string | null => filled`${siteOf(parts)}/workflow/${id}`

/** A page of a list, one after the other, until `isEnough`. */
async function* pagesOf<One>(asks: Asks, path: string, query: Record<string, string | number | undefined>): AsyncGenerator<One[]> {
  let cursor: string | undefined
  do {
    const page = await got(asks, path, { query: { ...query, limit: PAGE, cursor } })
    if (!isObject(page) || !Array.isArray(page.data)) throw half()
    yield page.data as unknown as One[]
    cursor = isText(page.nextCursor) ? page.nextCursor : undefined
  } while (cursor !== undefined)
}
async function workflowsBy(asks: Asks, isWanted: (one: Workflow) => boolean, most: number): Promise<{ all: Workflow[]; more: boolean }> {
  const all: Workflow[] = []
  // what somebody has pinned for a try can be long, and nobody needs it here
  for await (const page of pagesOf<Workflow>(asks, '/workflows', { excludePinnedData: 'true' })) {
    all.push(...page.filter((one) => one.isArchived !== true && isWanted(one)))
    if (all.length > most) return { all: all.slice(0, most), more: true }
  }
  return { all, more: false }
}

async function workflowBy(asks: Asks, id: string): Promise<Workflow | null> {
  const { status, value } = await asks.ask({ method: 'GET', path: '/workflows/{id}', query: { excludePinnedData: true } }, { id }, { takes: [404] })
  if (status === 404) return null
  if (!isObject(value) || typeof value.name !== 'string' || !Array.isArray(value.nodes)) throw half()
  return { ...value, id: value.id ?? id } as unknown as Workflow
}
const same = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase()
/** The one that the input names: by its page, by its number, or by its name. */
async function workflowIn(asks: Asks, input: JsonObject): Promise<Workflow> {
  const named = String(input.workflow).trim()
  const linked = /^https?:\/\/\S+\/workflow\/([A-Za-z0-9_-]{1,64})(?:[/?#]\S*)?$/.exec(named)?.[1]
  const id = linked ?? (/^[A-Za-z0-9_-]{1,64}$/.test(named) ? named : null)
  const found = id === null ? null : await workflowBy(asks, id)
  if (found) return found
  if (linked !== undefined) throw new BadInput(`This n8n has no workflow with the number "${linked}", or its key may not see it.`)
  const { all } = await workflowsBy(asks, ({ name }) => same(name, named), 5)
  if (all.length === 0) throw new BadInput(`This n8n has no workflow with the name or the number "${startOf(named, 200)}", or its key may not see it. "list-workflows" shows those that there are.`)
  if (all.length > 1) throw new BadInput(`${all.length} workflows have this name. Take the number of one: ${all.map((one) => one.id).filter(isText).join(', ')}.`)
  // a list can leave out parts of a workflow
  return (await workflowBy(asks, inAnswer(all[0]!.id, 'the number of the workflow'))) ?? all[0]!
}

interface Way {
  webhook: string
  address: string
  takes: string[]
  /** Null: an agent can start it like this. */
  why: string | null
}
const BY: Readonly<Record<string, string>> = { basicAuth: 'a name and a password', headerAuth: 'a header with a secret', n8nUserAuth: 'somebody who is signed in to n8n' }
const WITH_A_BODY = ['POST', 'PUT', 'PATCH']
/** The Webhook nodes of the version that runs, or of the newest one while none does. */
function waysOf(workflow: Workflow): Way[] {
  const nodes = (isOn(workflow) ? workflow.activeVersion?.nodes : undefined) ?? workflow.nodes
  return nodes.filter(({ type, disabled }) => type === 'n8n-nodes-base.webhook' && disabled !== true).map(({ name, parameters = {}, webhookId }) => {
    const { httpMethod: method = 'GET', path, authentication = 'none' } = parameters
    const takes = (Array.isArray(method) ? method : [method]).map(String)
    // the path of an older node can be empty, and then it is its number
    const address = (isText(path) ? path : (webhookId ?? '')).replace(/^\/+|\/+$/g, '')
    const why = !isOn(workflow) ? 'The workflow is off.'
      : !takes.some((one) => WITH_A_BODY.includes(one)) ? 'The Webhook node takes only GET. In n8n, its "HTTP Method" has to be POST.'
      : address === '' || address.split('/').some((part) => part.startsWith(':')) ? 'The address of the Webhook node has a place for a value in it.'
      : authentication === 'none' ? 'The Webhook node checks nobody, so everybody who knows its address can start it. In n8n, its "Authentication" has to be "JWT Auth", with the passphrase of this connection.'
      : authentication !== 'jwtAuth' ? `The Webhook node wants ${BY[String(authentication)] ?? `"${String(authentication)}"`}. In n8n, its "Authentication" has to be "JWT Auth", with the passphrase of this connection.`
      : null
    return { webhook: name, address, takes, why }
  })
}
/** The Webhook node with which the input starts it. */
function wayIn(workflow: Workflow, input: JsonObject): Way {
  const all = waysOf(workflow)
  if (!isOn(workflow)) throw new BadInput(`"${workflow.name}" is off. "turn-on" switches it on.`)
  if (all.length === 0) throw new BadInput(`"${workflow.name}" has no Webhook node, so nobody but n8n itself can start it.`)
  const named = isText(input.webhook) ? all.filter(({ webhook }) => same(webhook, String(input.webhook))) : all.length === 1 ? all : all.filter(({ why }) => why === null)
  if (named.length > 1) throw new BadInput(`"${workflow.name}" has more than one Webhook node. Say with "webhook" which one: ${named.map(({ webhook }) => `"${webhook}"`).join(', ')}.`)
  const [way] = named
  if (!way) throw new BadInput(isText(input.webhook) ? `"${workflow.name}" has no Webhook node "${input.webhook}". It has ${all.map(({ webhook }) => `"${webhook}"`).join(', ')}.` : all.map(({ webhook, why }) => `"${webhook}": ${why}`).join(' '))
  if (way.why !== null) throw new BadInput(way.why)
  return way
}

/** What the workflow gets. */
function bodyIn({ values, json }: JsonObject): Json {
  const isWritten = isText(json)
  if (isWritten && Array.isArray(values) && values.length > 0) throw new BadInput('Give either "values" or "json", and not both.')
  if (isWritten) {
    try {
      return JSON.parse(json) as Json
    } catch {
      throw new BadInput('What stands in "json" is no JSON.')
    }
  }
  const all = (Array.isArray(values) ? values : []) as Array<{ name: string; value: string }>
  const twice = all.find(({ name }, index) => all.findIndex((one) => one.name === name) !== index)
  if (twice) throw new BadInput(`"values" has "${twice.name}" twice.`)
  return Object.fromEntries(all.map(({ name, value }) => [name, value]))
}

const itemsIn = (output: Json | undefined): JsonObject[] => (Array.isArray(output) ? output.flatMap((one) => (Array.isArray(one) ? one : [])).filter(isObject) : [])
/** The headers with which a run began. n8n has them with the first step, or, while that one is at work, with what it is about to do. */
function headersIn({ data }: Run): JsonObject[] {
  if (!isObject(data)) return []
  const { resultData, executionData } = data as { resultData?: { runData?: Record<string, Array<{ data?: { main?: Json } }>> }; executionData?: { nodeExecutionStack?: Array<{ data?: { main?: Json } }> } | null }
  const steps = [...Object.values(resultData?.runData ?? {}).flatMap((one) => one?.slice(0, 1) ?? []), ...(executionData?.nodeExecutionStack ?? [])]
  return steps.flatMap(({ data: of }) => itemsIn(of?.main).slice(0, 1)).flatMap(({ json }) => (isObject(json) && isObject(json.headers) ? [json.headers] : []))
}
/** n8n shows what a run has seen to those who may see it, and leaves out what is too long. */
const isHidden = (one: Run): boolean => headersIn(one).length === 0

/** Old programs number their runs, and newer ones may say a text. */
const hasNumber = ({ id }: { id?: Json }): boolean => typeof id === 'number' || isText(id)
const runBy = async (asks: Asks, id: string, isWhole = false): Promise<Run> => {
  const value = await got(asks, '/executions/{id}', { values: { id }, query: { includeData: 'true', ...(isWhole && { ignoreDataSizeLimit: 'true' }) } })
  if (!isObject(value) || !hasNumber(value)) throw half()
  return value as unknown as Run
}
/** The newest runs of a workflow, without what they have done. */
async function newestOf(asks: Asks, workflow: string, limit: number, query: Record<string, string> = {}): Promise<Run[]> {
  const page = await got(asks, '/executions', { query: { workflowId: workflow, limit, ...query } })
  if (!isObject(page) || !Array.isArray(page.data) || !page.data.every((one) => isObject(one) && hasNumber(one))) throw half()
  return page.data as unknown as Run[]
}

interface Began {
  workflow: string
  mark: string
  /** The newest run before ours. */
  after: string | null
}
/** `one`: the run with our mark. `isUnsure`: there are new ones that say nothing of how they began. */
async function runOf(asks: Asks, { workflow, mark, after }: Began): Promise<{ one: Run | null; isUnsure: boolean }> {
  const newest = await newestOf(asks, workflow, MOST_LOOKED_AT)
  const seen = newest.findIndex(({ id }) => String(id) === after || (after !== null && Number(id) < Number(after)))
  const since = (seen === -1 ? newest : newest.slice(0, seen)).filter(({ mode }) => mode === undefined || mode === 'webhook')
  // n8n can take one away at its end, a moment after it was in the list
  const read = (await each(since, ({ id }) => runBy(asks, String(inAnswer(id, 'the number of a run'))).catch((error: unknown) => { if (isNotThere(error)) return null; throw error }))).flatMap((one) => (one ? [one] : []))
  const one = read.find((each) => headersIn(each).some((headers) => headers[MARK] === mark))
  if (one) return { one, isUnsure: false }
  const hidden = read.filter(isHidden)
  // only this one can be ours
  if (hidden.length === 1 && read.length === 1 && newest.length < MOST_LOOKED_AT) return { one: hidden[0]!, isUnsure: false }
  return { one: null, isUnsure: hidden.length > 0 || since.length === MOST_LOOKED_AT }
}

const stateOf = ({ status, finished, stoppedAt }: Run): string => (status === undefined ? (finished ? 'done' : stoppedAt ? 'failed' : 'at_work') : (STATES[status] ?? 'not_known'))
const linkOf = (parts: Pick<FunctionParts, 'settings'>, workflow: string, run: string | number): string | null => filled`${siteOf(parts)}/workflow/${workflow}/executions/${run}`
function runFrom(parts: Pick<FunctionParts, 'settings'>, one: Run): JsonObject {
  if (!hasNumber(one)) throw half()
  const workflow = String(one.workflowId ?? '')
  const state = stateOf(one)
  const isOver = !GOES_ON.has(state)
  return {
    run: textOrNull(one.id), workflow, state, startedBy: STARTED_BY[one.mode ?? ''] ?? 'other',
    ...(isText(one.startedAt) && { startedAt: one.startedAt }),
    ...(isOver && isText(one.stoppedAt) && { endedAt: one.stoppedAt, ...(isText(one.startedAt) && { seconds: Math.max(0, Math.round((Date.parse(one.stoppedAt) - Date.parse(one.startedAt)) / 1_000)) }) }),
    link: linkOf(parts, workflow, one.id),
  }
}
const startedFrom = (parts: Pick<FunctionParts, 'settings'>, workflow: string, one: Run, answer?: string): JsonObject => ({ run: textOrNull(one.id), state: stateOf(one), ...(answer !== undefined && { answer }), link: linkOf(parts, workflow, one.id) })

const textIn = (value: Json | undefined): string => (value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value))
/** A workflow with nothing behind its Webhook node gives back what it got, with what somebody signed in with. */
function withoutSignIn(json: Json | undefined): Json {
  if (!isObject(json) || !isObject(json.headers)) return json ?? null
  const { authorization, cookie, ...headers } = json.headers
  return { ...json, headers } as JsonObject
}
function endOf({ data }: Run, note: (words: string) => void): JsonObject {
  if (!isObject(data)) return {}
  const { resultData } = data as { resultData?: { lastNodeExecuted?: string; error?: { message?: Json; description?: Json; node?: { name?: string } }; runData?: Record<string, Array<{ data?: { main?: Json } }>> } }
  const { lastNodeExecuted: last, error, runData = {} } = resultData ?? {}
  if (error) {
    const words = [error.message, error.description].filter(isText).join(' ')
    const step = error.node?.name ?? last
    return { problem: words === '' ? 'The run does not say what.' : startOf(words, 4_000), ...(step !== undefined && { problemIn: step }) }
  }
  const items = last === undefined ? [] : itemsIn(runData[last]?.at(-1)?.data?.main)
  if (items.length === 0) return {}
  const files = items.reduce((all, { binary }) => all + (isObject(binary) ? Object.keys(binary).length : 0), 0)
  if (files > 0) note(`The run has made ${files === 1 ? 'a file' : `${files} files`} too. n8n gives no files of a run to anybody but people.`)
  const found = items.flatMap(({ json }) => (isObject(json) ? [withoutSignIn(json)] : []))
  if (found.length === 0) return {}
  const text = JSON.stringify(found.length === 1 ? found[0] : found)
  if (text.length > LONGEST_RESULT) note(`The result has ${text.length} signs, and only the first ${LONGEST_RESULT} stand here.`)
  const [first] = found
  return { result: startOf(text, LONGEST_RESULT), values: isObject(first) ? Object.entries(first).slice(0, 200).map(([name, value]) => ({ name, value: startOf(textIn(value), 20_000) })) : [] }
}

const runIn = ({ run }: JsonObject): string => {
  const named = String(run).trim()
  const id = /^https?:\/\/\S+\/executions?\/([A-Za-z0-9-]{1,64})(?:[/?#]\S*)?$/.exec(named)?.[1] ?? /^[A-Za-z0-9-]{1,64}$/.exec(named)?.[0]
  if (id === undefined) throw new BadInput('A run is named by its number, such as 1204, or by the address of its page.')
  return id
}

const wordsIn = (value: Json | undefined): string[] => (isText(value) ? value.toLowerCase().split(/\s+/).filter((one) => one !== '') : [])
const tagsOf = ({ tags }: Workflow): string[] => (tags ?? []).map(({ name }) => name)

/** What a Webhook node answers when nobody has told it another thing. */
const ONLY_STARTED = 'Workflow was started'
const answerIn = (bytes: Uint8Array | undefined): string | undefined => {
  const text = new TextDecoder().decode(bytes ?? new Uint8Array())
  try {
    const value = JSON.parse(text) as Json
    if (isObject(value) && value.message === ONLY_STARTED && Object.keys(value).length === 1) return undefined
  } catch {
    // it is a text of its own
  }
  return text.trim() === '' ? undefined : startOf(text, LONGEST_RESULT)
}
const saidIn = (value: Json | undefined): string => startOf(isObject(value) && isText(value.message) ? value.message : isText(value) ? value : '', 500)

const beganFrom = ({ workflow, mark, after }: JsonObject): Began => ({ workflow: String(workflow), mark: String(mark), after: isText(after) ? after : null })
const start: AppFunction = async (parts) => {
  const { input, settings, run, known, writeDown, note, wait, ask } = parts
  const workflow = await workflowIn(parts, input)
  const way = wayIn(workflow, input)
  const body = bodyIn(input)
  // the try before this one may have come through after all
  const isAgain = known?.workflow === workflow.id
  if (isAgain) {
    const { one } = await runOf(parts, beganFrom(known))
    if (one) return startedFrom(parts, workflow.id, one)
  }
  const [before] = isAgain ? [] : await newestOf(parts, workflow.id, 1)
  const began: Began = isAgain ? beganFrom(known) : { workflow: workflow.id, mark: String(run.attempt), after: before ? String(inAnswer(before.id, 'the number of the run before')) : null }
  const keeps = workflow.settings?.saveDataSuccessExecution !== 'none'
  await writeDown({ ...began, keeps })
  const method = WITH_A_BODY.find((one) => way.takes.includes(one)) as 'POST' | 'PUT' | 'PATCH'
  const pieces = way.address.split('/')
  let said: { status: number; value: Json | undefined; bytes?: Uint8Array } | null = null
  try {
    const { status, value, file } = await ask(
      { method, at: isText(settings.webhooks) ? 'other-hooks' : 'hooks', path: pieces.map((_, index) => `/{part_${index}}`).join(''), headers: { [MARK]: '${input.mark}' }, body: '${input.body}' },
      { ...Object.fromEntries(pieces.map((part, index) => [`part_${index}`, part])), mark: began.mark, body },
      { asFile: 5_000_000, takes: [400, 401, 403, 404, 405, 406, 409, 410, 415, 422, 500], within: ANSWERS_WITHIN_MS },
    )
    said = { status, value, ...(file && { bytes: file.bytes }) }
  } catch (error) {
    // it waits for the end of a long workflow: the run is there, and says more
    if (!(error instanceof TookLonger)) throw error
  }
  const words = saidIn(said?.value)
  // what n8n says before it has started anything: https://github.com/n8n-io/n8n/blob/master/packages/cli/src/errors/response-errors/webhook-not-found.error.ts
  if (said?.status === 404 && /is not registered/i.test(words)) throw new NotDone(`This n8n does not know the address of "${way.webhook}", so nothing was started. ${settings.webhooks ? 'Does the other address of this connection lead to this n8n?' : 'When this n8n takes such calls at another address, an administrator writes it into the connection.'}`)
  let isUnsure = false
  // a run that nobody keeps is gone a moment after its end
  for (const ms of keeps || said === null || said.status >= 400 ? LOOKS_MS : LOOKS_MS.slice(0, 1)) {
    if (ms > 0) await wait(ms)
    const found = await runOf(parts, began)
    if (found.one) return startedFrom(parts, workflow.id, found.one, said && said.status < 400 ? answerIn(said.bytes) : undefined)
    isUnsure = found.isUnsure
    if (said !== null && said.status >= 400 && said.status < 500 && !isUnsure) break
  }
  if (said === null || said.status === 500) throw new NotYet(`This n8n ${said === null ? 'has not answered' : `answered with ${said.status}`}, and no run says that it began.`)
  if (said.status === 401 || said.status === 403) throw new NotDone(`This n8n does not take the signature, so nothing was started. The passphrase of this connection and the one in n8n, in the JWT credential of "${way.webhook}", have to be the same, with the algorithm HS256.${words === '' ? '' : ` n8n says: ${words}`}`)
  if (said.status >= 400) throw new NotDone(`This n8n has not started it.${words === '' ? '' : ` It says: ${words}`}`)
  note(isUnsure ? 'The workflow was started. n8n hides what its runs have seen, so nobody can say which one of the new ones this is.' : 'The workflow was started, and n8n shows no run of it. It may keep none.')
  const answer = answerIn(said.bytes)
  return { run: null, state: 'not_known', ...(answer !== undefined && { answer }), link: pageOf(parts, workflow) }
}
const started: AppFunction = async (parts) => {
  const { known } = parts
  if (!isText(known?.workflow) || !isText(known.mark)) return { found: [] }
  const began = beganFrom(known)
  const { one, isUnsure } = await runOf(parts, began)
  if (one) return { found: [startedFrom(parts, began.workflow, one)] }
  // "not found" says that nothing was started only where n8n keeps every run and shows how it began
  const keeps = known.keeps !== false && (began.after !== null || (await newestOf(parts, began.workflow, 1, { status: 'success' })).length > 0)
  if (isUnsure || !keeps) throw new NotDone('Whether the workflow was started, only n8n itself can say: it keeps no runs of it, or does not show how they began.')
  return { found: [] }
}

const readRun: AppFunction = async (parts) => {
  const { input, note } = parts
  const id = runIn(input)
  const one = await runBy(parts, id)
  const state = stateOf(one)
  const [begun, most] = [Date.parse(one.startedAt ?? ''), input.mostMinutes as number | undefined]
  const isEnough = most !== undefined && begun + most * 60_000 <= parts.now().getTime()
  if (input.untilItIsOver === true && GOES_ON.has(state) && !isEnough) throw new StillAtWork(`Run ${id} is not over yet${isText(one.waitTill) && state === 'waits' && Date.parse(one.waitTill) < Date.parse('2999-01-01') ? `. It goes on at ${new Date(one.waitTill).toISOString()}` : ''}.`)
  const whole = one.dataTooLargeToDisplay === true ? await runBy(parts, id, true) : one
  const end = GOES_ON.has(state) ? {} : endOf(whole, note)
  const redaction = isObject(whole.data) && isObject(whole.data.redactionInfo) && whole.data.redactionInfo.isRedacted === true
  if (redaction) note('This n8n hides what its runs have seen and made, so the result is not all there.')
  return {
    ...runFrom(parts, one),
    // it waits for somebody and for no time: n8n writes the year 3000 then
    ...(state === 'waits' && isText(one.waitTill) && Date.parse(one.waitTill) < Date.parse('2999-01-01') && { goesOnAt: one.waitTill }),
    ...(one.retryOf !== undefined && one.retryOf !== null && { repeats: textOrNull(one.retryOf) }),
    ...(redaction && !('problem' in end) ? {} : end),
  }
}

const listRuns: AppFunction = async (parts) => {
  const { input } = parts
  const most = mostOf(parts, USUAL)
  const workflow = isText(input.workflow) ? (await workflowIn(parts, input)).id : undefined
  const [since, until] = [isText(input.since) ? input.since : undefined, isText(input.until) ? input.until : undefined]
  const found = await Promise.all((isText(input.state) ? THEIR_STATES[input.state]! : [undefined]).map(async (status) => {
    const all: Run[] = []
    for await (const page of pagesOf<Run>(parts, '/executions', { workflowId: workflow, status, startedAfter: since, startedBefore: until })) {
      all.push(...page)
      if (all.length > most) break
    }
    return all
  }))
  // two lists become one
  const all = found.length === 1 ? found[0]! : found.flat().sort((one, other) => (one.startedAt ?? '9') < (other.startedAt ?? '9') ? 1 : -1)
  return { found: all.slice(0, most).map((one) => runFrom(parts, one)), more: all.length > most }
}

const listWorkflows: AppFunction = async (parts) => {
  const { input } = parts
  const [words, tag] = [wordsIn(input.words), isText(input.tag) ? input.tag : null]
  const isWanted = (one: Workflow): boolean => words.every((word) => one.name.toLowerCase().includes(word)) && (typeof input.isOn !== 'boolean' || isOn(one) === input.isOn) && (tag === null || tagsOf(one).some((name) => same(name, tag)))
  const { all, more } = await workflowsBy(parts, isWanted, mostOf(parts, USUAL))
  return { found: all.map((one) => ({ workflow: one.id, name: one.name, isOn: isOn(one), tags: tagsOf(one), changedAt: one.updatedAt, link: pageOf(parts, one) })), more }
}
/** Without the notes that somebody has stuck between them. */
const stepsOf = ({ nodes }: Workflow): Node[] => nodes.filter(({ type }) => type !== 'n8n-nodes-base.stickyNote')
const readWorkflow: AppFunction = async (parts) => {
  const one = await workflowIn(parts, parts.input)
  return {
    workflow: one.id, name: one.name, ...(isText(one.description) && { about: one.description }), isOn: isOn(one), hasNewerDraft: isText(one.activeVersionId) && one.versionId !== undefined && one.versionId !== one.activeVersionId,
    isInArchive: one.isArchived === true, tags: tagsOf(one), changedAt: one.updatedAt,
    steps: stepsOf(one).map(({ name, type, disabled }) => ({ name, kind: type.slice(type.lastIndexOf('.') + 1), isOff: disabled === true })),
    starts: waysOf(one).map(({ webhook, address, takes, why }) => ({ webhook, address, takes, canBeStarted: why === null, ...(why !== null && { why }) })),
    link: pageOf(parts, one),
  }
}

/** An n8n before version 2 calls it otherwise, and says "not found" to the new name. The workflow itself was read a moment before. */
async function switched(parts: FunctionParts, { id }: Workflow, names: readonly [string, string], body?: JsonObject): Promise<void> {
  // that n8n has taken the order says nothing yet: the triggers go on afterwards (`hasDone`)
  const how = { ...(body && { hasDone: () => false }) }
  const { status } = await sent(parts, 'POST', `/workflows/{id}/${names[0]}`, { values: { id }, ...(body && { body }), how: { ...how, takes: [404] } })
  if (status === 404) await sent(parts, 'POST', `/workflows/{id}/${names[1]}`, { values: { id }, ...(body && { body }), how })
}
const switchedFrom = (parts: Pick<FunctionParts, 'settings'>, one: Workflow, version: string | null | undefined): JsonObject => ({ workflow: one.id, name: one.name, ...(isText(version) && { version }), link: pageOf(parts, one) })

const turnOn: AppFunction = async (parts) => {
  const { input, wait, writeDown, note, known } = parts
  const workflow = await workflowIn(parts, input)
  if (workflow.isArchived) throw new BadInput(`"${workflow.name}" is in the archive. Somebody takes it out there first.`)
  if (isOn(workflow) && known?.workflow === workflow.id) return switchedFrom(parts, workflow, workflow.activeVersionId)
  if (isOn(workflow)) throw new BadInput(`"${workflow.name}" is on already.`)
  const version = isText(input.version) ? input.version : null
  await writeDown({ workflow: workflow.id })
  await switched(parts, workflow, ['publish', 'activate'], version === null ? {} : { versionId: version })
  try {
    for (const ms of IS_ON_MS) {
      if (ms > 0) await wait(ms)
      const { status, value } = await parts.ask({ method: 'GET', path: '/workflows/{id}/publication-status' }, { id: workflow.id }, { takes: [404] })
      const { status: how, errorMessage, liveVersionId } = (status === 404 || !isObject(value) ? { status: 'published' } : value) as { status: string; errorMessage?: string | null; liveVersionId?: string | null }
      const why = isText(errorMessage) ? ` n8n says: ${startOf(errorMessage, 500)}` : ''
      if (how === 'failed' || how === 'not_published') throw new NotDone(`This n8n could not turn "${workflow.name}" on.${why}`)
      if (how === 'partial') note(`Not everything that starts "${workflow.name}" could be turned on.${why}`)
      if (how !== 'in_progress') return switchedFrom(parts, workflow, liveVersionId ?? version ?? workflow.versionId)
    }
  } catch (error) {
    // the order was taken, so any other failure does not say that nothing happened
    if (error instanceof NotDone) throw error
  }
  throw new NotYet(`This n8n is still turning "${workflow.name}" on.`)
}
const turnOff: AppFunction = async (parts) => {
  const { input, writeDown, known } = parts
  const workflow = await workflowIn(parts, input)
  if (!isOn(workflow) && known?.workflow === workflow.id) return switchedFrom(parts, workflow, isText(known.version) ? known.version : null)
  if (!isOn(workflow)) throw new BadInput(`"${workflow.name}" is off already.`)
  await writeDown({ workflow: workflow.id, version: workflow.activeVersionId ?? null }, 'before')
  await switched(parts, workflow, ['unpublish', 'deactivate'])
  return switchedFrom(parts, workflow, workflow.activeVersionId)
}
const isNow = (on: boolean): AppFunction => async (parts) => {
  const { known } = parts
  const workflow = isText(known?.workflow) ? await workflowBy(parts, known.workflow) : null
  if (!workflow || isOn(workflow) !== on) return { found: [] }
  return { found: [switchedFrom(parts, workflow, on ? workflow.activeVersionId : isText(known!.version) ? known!.version : null)] }
}

export const RUN: AppFunctions[string] = {
  'list-workflows': listWorkflows, 'read-workflow': readWorkflow, 'start-workflow': start, 'started-workflow': started, 'read-run': readRun, 'list-runs': listRuns, 'turn-on': turnOn, 'is-on': isNow(true), 'turn-off': turnOff, 'is-off': isNow(false),
}

export const SHOW: AppShows[string] = {
  'what-it-gets': beforeItGoes(async (parts) => {
    const workflow = await workflowIn(parts, parts.input)
    wayIn(workflow, parts.input)
    const body = bodyIn(parts.input)
    const text = isObject(body) && Object.values(body).every((one) => !isObject(one) && !Array.isArray(one)) ? Object.entries(body).map(([name, value]) => `${name}: ${textIn(value)}`).join('\n') : JSON.stringify(body, null, 2)
    return { parts: [{ title: workflow.name, ...(text !== '' && { text }) }], facts: [{ kind: 'stands_in', value: pageOf(parts, workflow)! }] }
  }),
  'what-goes-on': beforeItGoes(async (parts) => {
    const workflow = await workflowIn(parts, parts.input)
    if (isOn(workflow)) throw new BadInput(`"${workflow.name}" is on already.`)
    // what it is for, and what it does step by step: that is all that can be known before
    const text = [isText(workflow.description) ? workflow.description : '', stepsOf(workflow).flatMap(({ name }) => (isText(name) ? [`- ${name}`] : [])).join('\n')].filter((one) => one !== '').join('\n\n')
    return { parts: [{ title: workflow.name, ...(text !== '' && { text }) }], facts: [{ kind: 'stands_in', value: pageOf(parts, workflow)! }] }
  }),
}

const workflowsThere: ChoiceReader = async (parts: Pick<PrepareParts, 'ask' | 'settings'>) => {
  const { all } = await workflowsBy(parts, () => true, 2_000)
  return all.map((one) => ({ value: one.id, title: one.name, ...(!isOn(one) && { about: 'off' }) }))
}
export const CHOICES: Readonly<Record<string, ChoiceReader>> = { workflow: workflowsThere }
