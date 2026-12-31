/**
 * What stands above the projects of Asana: portfolios, goals with their numbers, and who works how much on which project.
 *
 * Asana sells each of them with a larger plan, and says so with "402 Payment Required". No right opens it, so whoever reads the refusal hears which
 * plan it wants, in the words of Asana. Goals and allocations have no right of their own yet, so they need "Full permissions":
 * https://developers.asana.com/docs/oauth-scopes
 */
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { isText } from '../common.ts'
import { isDay } from '../days.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type AppShows, beforeItGoes } from '../shown.ts'
import { teamIn } from './projects.ts'
import { type Asks, get, gidOf, gone, isWithin, keptTo, list, nameIn, numberIn, numbersIn, OF_COMMENT, one, onlyOpen, oneOf, ownNumber, pagesOf, paidFor, PAID, partOf, personIn, projectIn, suggested, within, WORKSPACE } from './shared.ts'

const [PORTFOLIOS, GOALS, ALLOCATIONS] = ['Portfolios', 'Goals', 'The plans of who works how much on a project']
const portfolioIn = (parts: Asks, value: Json | undefined): Promise<string> => oneOf(parts, 'portfolio', value, 'The action that finds portfolios shows their names.')
const goalIn = (parts: Asks, value: Json | undefined): Promise<string> => oneOf(parts, 'goal', value, 'The action that finds goals shows their names.')

// ── Portfolios ────────────────────────────────────────────────────────────────

/** Asana lists only the portfolios that the account owns, so those of others are found by what it suggests: https://developers.asana.com/reference/getportfolios */
const findPortfolios: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const query = { opt_fields: 'name,owner.name,due_on,permalink_url' }
  paidFor(await get(parts, { path: '/portfolios' }, { workspace: WORKSPACE, owner: 'me', limit: 1, opt_fields: 'name' }, PAID), PORTFOLIOS)
  const all = await suggested(parts, 'portfolio', isText(input.words) ? input.words.trim() : '', query.opt_fields)
  if (all.length >= 100) note('Asana shows a hundred portfolios at once. Name a part of the name to find others.')
  return { portfolios: all.slice(0, limit + 1).map((each) => ({ portfolio: gidOf(each)!, name: nameIn(each) ?? '', owner: gidOf(each.owner), ownerName: nameIn(each.owner), due: each.due_on ?? null, link: each.permalink_url ?? null })) }
}
const ITEM = 'name,resource_type,due_on,owner.name,archived,permalink_url,current_status_update.title,current_status_update.status_type,current_status_update.created_at'
const itemsOf = (parts: Asks, portfolio: string, fields = ITEM): Promise<JsonObject[]> => pagesOf(parts, { path: '/portfolios/{portfolio}/items', values: { portfolio } }, { opt_fields: fields })
const readPortfolio: AppFunction = async (parts) => {
  const portfolio = await portfolioIn(parts, parts.input.portfolio)
  const found = one(paidFor(await get(parts, { path: '/portfolios/{portfolio}', values: { portfolio } }, { opt_fields: 'name,owner.name,start_on,due_on,permalink_url' }, PAID), PORTFOLIOS))
  const items: JsonObject[] = []
  // a connection that is kept to some projects hears nothing of the others here either
  for (const each of await itemsOf(parts, portfolio)) if (each.resource_type === 'project' ? await isWithin(parts, gidOf(each)!) : keptTo(parts) === null) items.push(each)
  return {
    portfolio, name: nameIn(found) ?? '', owner: gidOf(found.owner), ownerName: nameIn(found.owner), start: found.start_on ?? null, due: found.due_on ?? null, link: found.permalink_url ?? null,
    items: items.map((each) => ({
      item: gidOf(each)!, kind: each.resource_type === 'portfolio' ? 'portfolio' : 'project', name: nameIn(each) ?? '', ownerName: nameIn(each.owner), due: each.due_on ?? null, isArchived: each.archived === true,
      state: partOf(each.current_status_update, 'status_type'), stateTitle: partOf(each.current_status_update, 'title'), stateAt: partOf(each.current_status_update, 'created_at'), link: each.permalink_url ?? null,
    })),
  }
}
const inPortfolio = async (parts: Asks, portfolio: string, project: string): Promise<boolean> => (await itemsOf(parts, portfolio, 'name')).some((each) => gidOf(each) === project)
const listing = (isOn: boolean): AppFunction => async (parts) => {
  const [portfolio, project] = [await portfolioIn(parts, parts.input.portfolio), await projectIn(parts, parts.input.project)]
  paidFor(await get(parts, { path: '/portfolios/{portfolio}', values: { portfolio } }, { opt_fields: 'name' }, PAID), PORTFOLIOS)
  if ((await inPortfolio(parts, portfolio, project)) !== isOn) await parts.ask({ method: 'POST', path: `/portfolios/{portfolio}/${isOn ? 'addItem' : 'removeItem'}`, body: { data: { item: '${input.project}' } } }, { portfolio, project })
  return { portfolio, project }
}
const isListed = (isOn: boolean): AppFunction => async (parts) => {
  const [portfolio, project] = [await portfolioIn(parts, parts.input.portfolio), await projectIn(parts, parts.input.project)]
  return { found: (await inPortfolio(parts, portfolio, project)) === isOn ? [{ portfolio, project }] : [] }
}

// ── Goals ─────────────────────────────────────────────────────────────────────

const GOAL = 'name,html_notes,due_on,start_on,status,owner.name,team.name,is_workspace_level,time_period.display_name,metric.unit,metric.currency_code,metric.initial_number_value,metric.target_number_value,metric.current_number_value,metric.progress_source'
const goalFrom = (goal: JsonObject): JsonObject => ({
  goal: gidOf(goal)!, name: nameIn(goal) ?? '', status: goal.status ?? null, owner: gidOf(goal.owner), ownerName: nameIn(goal.owner), team: gidOf(goal.team), teamName: nameIn(goal.team), isOfCompany: goal.is_workspace_level === true,
  period: partOf(goal.time_period, 'display_name'), due: goal.due_on ?? null, from: partOf(goal.metric, 'initial_number_value'), target: partOf(goal.metric, 'target_number_value'), reached: partOf(goal.metric, 'current_number_value'),
  unit: partOf(goal.metric, 'unit') === 'currency' ? partOf(goal.metric, 'currency_code') : partOf(goal.metric, 'unit') === 'percentage' ? '%' : null,
})
const findGoals: AppFunction = async (parts) => {
  const { input, limit } = parts
  const [team, project, portfolio] = [isText(input.team) ? await teamIn(parts, input.team) : null, isText(input.project) ? await projectIn(parts, input.project) : null, isText(input.portfolio) ? await portfolioIn(parts, input.portfolio) : null]
  if ([team, project, portfolio].filter((each) => each !== null).length > 1) throw new BadInput('Name a team, a project or a portfolio, and only one of them.')
  const periods = textIn(input.periods)
  const place = team !== null ? { team } : project !== null ? { project } : portfolio !== null ? { portfolio } : { workspace: WORKSPACE, ...(input.ofCompany === true && { is_workspace_level: true }) }
  const query = { ...place, ...(periods.length > 0 && { workspace: WORKSPACE, time_periods: periods.join(',') }), opt_fields: GOAL }
  paidFor(await get(parts, { path: '/goals' }, { ...query, opt_fields: 'name', limit: 1 }, PAID), GOALS)
  const words = isText(input.words) ? input.words.trim().toLowerCase() : null
  const all = await pagesOf(parts, { path: '/goals' }, query, { most: limit + 1, isWanted: (each) => (words === null || String(each.name).toLowerCase().includes(words)) && (!isText(input.status) || each.status === input.status) })
  return { goals: all.slice(0, limit + 1).map(goalFrom) }
}
const textIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((each) => {
  if (!/^\d+$/.test(each.trim())) throw new BadInput('A period is named by its number. The action that lists the periods shows them.')
  return each.trim()
})
const oneGoal = async (parts: Asks, value: Json | undefined): Promise<JsonObject> => one(paidFor(await get(parts, { path: '/goals/{goal}', values: { goal: await goalIn(parts, value) } }, { opt_fields: GOAL }, PAID), GOALS))
const readGoal: AppFunction = async (parts) => {
  const found = await oneGoal(parts, parts.input.goal)
  const goal = gidOf(found)!
  const above = await pagesOf(parts, { path: '/goals/{goal}/parentGoals', values: { goal } }, { opt_fields: 'name' })
  const helps = await pagesOf(parts, { path: '/goal_relationships' }, { supported_goal: goal, opt_fields: 'supporting_resource.name,supporting_resource.resource_type,contribution_weight' })
  const supporting: JsonObject[] = []
  for (const { supporting_resource: each, contribution_weight: weight } of helps) {
    const kind = String(partOf(each, 'resource_type'))
    if (kind !== 'goal' && keptTo(parts) !== null && !(kind === 'project' && (await isWithin(parts, gidOf(each)!)))) continue
    supporting.push({ number: gidOf(each)!, kind, name: nameIn(each) ?? '', weight: weight ?? null })
  }
  return {
    ...goalFrom(found), about: OF_COMMENT.read(found.html_notes).trim() || null, isByHand: found.metric === null || found.metric === undefined ? null : partOf(found.metric, 'progress_source') === 'manual',
    above: above.map((each) => ({ goal: gidOf(each)!, name: nameIn(each) ?? '' })), supportedBy: supporting,
  }
}
/** What the change means for the goal, or why it cannot be. */
function changesOf({ input }: Pick<FunctionParts, 'input'>, goal: JsonObject): { reached: number | null; data: JsonObject } {
  const [reached, metric] = [input.reached === undefined ? null : Number(input.reached), isObject(goal.metric) ? goal.metric : null]
  const data: JsonObject = { ...(isText(input.status) && { status: input.status }), ...(isText(input.name) && { name: input.name.trim() }), ...(input.due !== undefined && { due_on: input.due }) }
  if (input.due !== undefined && input.due !== null && !isDay(input.due)) throw new BadInput('"due" is no day. Write it as 2027-05-01.')
  if (reached === null && Object.keys(data).length === 0) throw new BadInput('Say what should change: "reached", "status", "name" or "due".')
  if (metric === null && (reached !== null || data.status !== undefined)) throw new BadInput('This goal has no number, so nothing can be reached and it has no status. Somebody gives it a number in Asana first.')
  if (reached !== null && !['manual', 'external', null].includes(metric!.progress_source as string | null)) throw new BadInput('Asana works out the number of this goal itself, from the goals, projects or tasks below it. Nobody can write it.')
  return { reached, data }
}
const goalIs = (goal: JsonObject, { reached, data }: ReturnType<typeof changesOf>): boolean => (reached === null || partOf(goal.metric, 'current_number_value') === reached) && Object.entries(data).every(([field, value]) => (goal[field] ?? null) === value)
const beforeOf = (goal: JsonObject): JsonObject => ({ reached: partOf(goal.metric, 'current_number_value'), status: goal.status ?? null, name: nameIn(goal) ?? '', due: goal.due_on ?? null })
const NO_GOAL = 'a goal belongs to the whole company'
/** After the change it may have another name: the first attempt has written down which one it was. */
const sameGoal = (parts: FunctionParts): Promise<JsonObject> => oneGoal(parts, isText(parts.known?.goal) ? parts.known.goal : parts.input.goal)
const changeGoal: AppFunction = async (parts) => {
  onlyOpen(parts, NO_GOAL)
  const found = await sameGoal(parts)
  const [goal, changes] = [gidOf(found)!, changesOf(parts, found)]
  const before = isObject(parts.known?.was) ? parts.known.was : beforeOf(found)
  await parts.writeDown({ was: before, goal }, 'before')
  if (changes.reached !== null) await parts.ask({ method: 'POST', path: '/goals/{goal}/setMetricCurrentValue', body: { data: { current_number_value: '${input.reached}' } } }, { goal, reached: changes.reached }, { mayRepeat: true })
  if (Object.keys(changes.data).length > 0) await parts.ask({ method: 'PUT', path: '/goals/{goal}', body: { data: '${input.data}' } }, { goal, data: changes.data }, { mayRepeat: true })
  return { goal, before }
}
const changedGoal: AppFunction = async (parts) => {
  const found = await sameGoal(parts)
  return { found: isObject(parts.known?.was) && goalIs(found, changesOf(parts, found)) ? [{ goal: gidOf(found)!, before: parts.known.was }] : [] }
}
const said = (value: Json | undefined, unit: string | null): string => (value === null || value === undefined ? '' : `${String(value)}${unit === null ? '' : ` ${unit}`}`)
const showGoal: AppShows[string][string] = async (parts) => {
  onlyOpen(parts, NO_GOAL)
  const found = await oneGoal(parts, parts.input.goal)
  const { reached, data } = changesOf(parts, found)
  const { unit, reached: now, target } = goalFrom(found) as { unit: string | null; reached: Json; target: Json }
  const lines = [
    ...(reached === null ? [] : [`${said(now, unit) || '0'} → ${said(reached, unit)}${target === null ? '' : ` / ${said(target, unit)}`}`]),
    ...(['status', 'name', 'due_on'] as const).filter((field) => data[field] !== undefined).map((field) => `${String(found[field] ?? '–')} → ${String(data[field] ?? '–')}`),
  ]
  return { parts: [{ title: nameIn(found) ?? '', text: lines.join('\n') }], records: 1, facts: [{ kind: 'seen_by', value: found.is_workspace_level === true ? 'Everybody in Asana' : (nameIn(found.team) ?? 'Everybody who sees the goal') }] }
}

// ── Periods ───────────────────────────────────────────────────────────────────

const listPeriods: AppFunction = async (parts) => {
  const { input, limit } = parts
  const query = { workspace: WORKSPACE, start_on: input.from, end_on: input.until, opt_fields: 'display_name,start_on,end_on,period' }
  paidFor(await get(parts, { path: '/time_periods' }, { ...query, limit: 1 }, PAID), GOALS)
  const all = await pagesOf(parts, { path: '/time_periods' }, query, { most: limit + 1 })
  return { periods: all.slice(0, limit + 1).map((each) => ({ period: gidOf(each)!, name: String(each.display_name), kind: each.period!, start: each.start_on!, end: each.end_on! })) }
}

// ── Who works how much ────────────────────────────────────────────────────────

const ALLOCATION = 'start_date,end_date,effort,assignee.name,parent.name,created_by.name'
const allocationFrom = (each: JsonObject): JsonObject => ({
  allocation: gidOf(each)!, person: gidOf(each.assignee), personName: nameIn(each.assignee), project: gidOf(each.parent), projectName: nameIn(each.parent), start: each.start_date!, end: each.end_date!,
  effort: partOf(each.effort, 'value'), effortIn: partOf(each.effort, 'type') === 'percent' ? 'percent' : partOf(each.effort, 'type') === null ? null : 'hoursPerDay',
})
const findAllocations: AppFunction = async (parts) => {
  const { input, limit } = parts
  const [project, person] = [isText(input.project) ? await projectIn(parts, input.project) : null, isText(input.person) ? await personIn(parts, input.person) : null]
  if (project === null && person === null) throw new BadInput('Name a project or a person.')
  const query = { parent: project, assignee: person, workspace: WORKSPACE, opt_fields: ALLOCATION }
  paidFor(await get(parts, { path: '/allocations' }, { ...query, opt_fields: 'start_date', limit: 1 }, PAID), ALLOCATIONS)
  const seen: JsonObject[] = []
  for (const each of await pagesOf(parts, { path: '/allocations' }, query, { isWanted: (each) => (!isText(input.from) || String(each.end_date) >= input.from) && (!isText(input.until) || String(each.start_date) <= input.until) })) if (seen.length <= limit && (await isWithin(parts, gidOf(each.parent)!))) seen.push(each)
  return { allocations: seen.map(allocationFrom) }
}
function effortOf({ effort: said, effortIn }: JsonObject): JsonObject | null | undefined {
  if (said === undefined) return undefined
  if (said === null) return null
  const effort = Number(said)
  const isHours = effortIn === 'hoursPerDay'
  if (!(effort >= 0) || effort > (isHours ? 24 : 1_000)) throw new BadInput(isHours ? 'A day has 24 hours.' : '"effort" has to be a number of percent, such as 50.')
  return { type: isHours ? 'hours' : 'percent', value: effort }
}
const spanOf = (input: JsonObject): { start: string; end: string } => {
  const { start, end } = input
  if (!isDay(start) || !isDay(end)) throw new BadInput('"start" and "end" have to be days such as 2027-05-01.')
  if (end < start) throw new BadInput('The end is before the beginning.')
  return { start, end }
}
const sameEffort = (there: Json | undefined, wanted: JsonObject | null | undefined): boolean => wanted === undefined || (wanted === null ? !isObject(there) : partOf(there, 'type') === wanted.type && partOf(there, 'value') === wanted.value)
const allocationsAt = (parts: Asks, project: string, person: string): Promise<JsonObject[]> => pagesOf(parts, { path: '/allocations' }, { parent: project, assignee: person, workspace: WORKSPACE, opt_fields: ALLOCATION })
const makeAllocation = (isLook: boolean): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const [{ start, end }, effort] = [spanOf(input), effortOf(input)]
  const [project, person] = [await projectIn(parts, input.project), await personIn(parts, input.person)]
  paidFor(await get(parts, { path: '/allocations' }, { parent: project, workspace: WORKSPACE, limit: 1, opt_fields: 'start_date' }, PAID), ALLOCATIONS)
  const me = await ownNumber(parts)
  const same = (await allocationsAt(parts, project, person)).filter((each) => each.start_date === start && each.end_date === end && sameEffort(each.effort, effort) && gidOf(each.created_by) === me)
  // an allocation says not when it was made, so whatever was not there before the attempt is ours
  if (isLook) return { found: known === null ? [] : same.filter((each) => !numbersIn(known).includes(gidOf(each)!)).map((each) => ({ allocation: gidOf(each)!, project, person })) }
  await writeDown({ before: same.map((each) => gidOf(each)!) })
  const made = one(paidFor(await parts.ask({ method: 'POST', path: '/allocations', body: { data: '${input.data}' } }, { data: { parent: project, assignee: person, start_date: start, end_date: end, ...(effort !== undefined && { effort }) } }, PAID), ALLOCATIONS))
  return { allocation: gidOf(made)!, project, person }
}
const allocationIn = async (parts: Asks, input: JsonObject): Promise<JsonObject> => {
  const allocation = numberIn(input, 'allocation', 'the number of a plan, as the action that finds them shows it')
  const found = one(paidFor(await get(parts, { path: '/allocations/{allocation}', values: { allocation } }, { opt_fields: ALLOCATION }, PAID), ALLOCATIONS))
  await within(parts, gidOf(found.parent)!)
  return found
}
const changeAllocation = (isLook: boolean): AppFunction => async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const found = await allocationIn(parts, input)
  const allocation = gidOf(found)!
  const effort = effortOf(input)
  const span = spanOf({ start: input.start ?? found.start_date!, end: input.end ?? found.end_date! })
  const data: JsonObject = { ...(input.start !== undefined && { start_date: span.start }), ...(input.end !== undefined && { end_date: span.end }), ...(effort !== undefined && { effort }), ...(isText(input.person) && { assignee: await personIn(parts, input.person) }) }
  if (Object.keys(data).length === 0) throw new BadInput('Say what should change: "start", "end", "effort" or "person".')
  if (isLook) {
    const isSo = Object.entries(data).every(([field, value]) => (field === 'effort' ? sameEffort(found.effort, effort) : field === 'assignee' ? gidOf(found.assignee) === value : found[field] === value))
    return { found: isSo && isObject(known?.was) ? [{ allocation, before: known.was }] : [] }
  }
  const { start, end, effort: much, effortIn, person } = allocationFrom(found)
  const was: JsonObject = isObject(known?.was) ? known.was : { start: start!, end: end!, effort: much!, effortIn: effortIn!, person: person! }
  await writeDown({ was }, 'before')
  await parts.ask({ method: 'PUT', path: '/allocations/{allocation}', body: { data: '${input.data}' } }, { allocation, data }, { mayRepeat: true })
  return { allocation, before: was }
}
const allocationThatGoes = beforeItGoes(async (parts) => {
  const { personName, projectName, start, end } = allocationFrom(await allocationIn(parts, parts.input))
  return { parts: [{ title: String(personName ?? ''), to: String(projectName ?? ''), text: `${String(start)} – ${String(end)}` }] }
})
const deleteAllocation: AppFunction = async (parts) => {
  const found = await allocationIn(parts, parts.input)
  await parts.ask({ method: 'DELETE', path: '/allocations/{allocation}' }, { allocation: gidOf(found)! })
  return {}
}

export const ABOVE_SHOWS: AppShows[string] = { 'goal-after': showGoal, 'allocation-that-goes': allocationThatGoes }
export const ABOVE: Readonly<Record<string, AppFunction>> = {
  'find-portfolios': findPortfolios, 'read-portfolio': readPortfolio, 'add-to-portfolio': listing(true), 'in-portfolio': isListed(true), 'take-out-of-portfolio': listing(false), 'out-of-portfolio': isListed(false),
  'find-goals': findGoals, 'read-goal': readGoal, 'change-goal': changeGoal, 'changed-goal': changedGoal, 'list-periods': listPeriods,
  'find-allocations': findAllocations, 'make-allocation': makeAllocation(false), 'made-allocation': makeAllocation(true), 'change-allocation': changeAllocation(false), 'changed-allocation': changeAllocation(true), 'delete-allocation': deleteAllocation, 'gone-allocation': gone('/allocations/{number}', 'allocation', 'the number of a plan'),
}
