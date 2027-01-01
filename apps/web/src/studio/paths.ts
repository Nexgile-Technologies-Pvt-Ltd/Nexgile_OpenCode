/**
 * The Studio area's addresses (STU-1), without React. The shell hands everything after `/o/:orgSlug/studio` to the area
 * (`params['*']`), which reads it with `matchStudioRoute`:
 *
 *   ''                             the start page with the projects, of which `?search=` finds some, and `?unit=` those of a unit (ORG-3)
 *   start                          a new agent, begun with its procedure or a few words (docs/cloud/home.md)
 *   runtimes                       the connected Runtimes (STU-12); `#<id>` opens the page at one of them
 *   runtimes/trial                 the Runtime that Nexgile runs for a first try (HST-1)
 *   runtimes/hosted                the Runtime that Nexgile runs for real work (RDY-6)
 *   runtimes/hosted/state          how often it was there, each break, and what it takes beside its limits (RDY-8)
 *   runtimes/hosted/copies         its backups, restores and updates, of which `?search=` finds some (RDY-7)
 *   runtimes/hosted/move           everything of it as one file, and the way to an own Runtime (RDY-7)
 *   all-runtimes                   what works in all of them, what it costs and who answers (OBS-5); `days` and `search` in the query
 *   all-runtimes/use               the use of all agents for any days (SEE-4); everything that somebody chose in the query
 *   builders                       who builds, for any days (SEE-4); everything that somebody chose in the query
 *   findings                       every agent that does real work, with what goes wrong in it (EVA-8); `?find=`, `?unit=`, `?project=`, `?owner=`, `?severity=`, `?kind=` and `?only=` find some
 *   findings/all                   the mistakes that agents make again and again (EVA-7), of which `?search=`, `?state=`, `?severity=`, `?kind=`, `?project=`, `?agent=`, `?unit=`, `?owner=` and `?only=` find some
 *   findings/report                how many were found and repaired, how long it took and what it cost, month by month (EVA-8); `?months=`, `?unit=` and `?project=`
 *   findings/messages              who hears of findings, and how (EVA-8)
 *   findings/audit                 the findings of all projects without a word of any of them, for whoever checks the record (EVA-8); `?project=`, `?state=` and `?severity=`
 *   findings/:projectId/:findingId one of them: how bad it is, the change that was tried, its history, and how often the work of its agent is looked at
 *   agents                         every agent of every project (#1770), of which `?search=`, `?does=` and `?stage=` find some, and the filters of `agents/register/filters.ts` (LIB-1)
 *   agents/:projectId/:agent       one of them: who answers for it, where it works, its versions, its tests and its cost (LIB-1)
 *   agents/outside/new             the form for an agent of another platform
 *   agents/outside/:outsideId      one of those
 *   store                          the app store (#1775), of which `?search=`, `?area=` and `?needs=` find some
 *   store/ready/:readyId           one of the ready projects that come with Nexgile
 *   store/given/:givenId           one that another organisation gave (LIB-4), in its newest version or in `?version=`
 *   store/giving                   what the own organisation gives to others, and what the person reported (`?part=reported`)
 *   texts                          the shared texts (#1771)
 *   texts/new                      the form for a new one
 *   texts/:textId                  one of them
 *   content-rules                  the content rules of the whole organisation (SAF-1), of which `?version=` opens an older one
 *   content-rules/try              what they make of a text, and the examples that must stay right (SAF-2), with `?rules=`, `?place=` and `?project=`
 *   skills                         the library of skills (LIB-2), which takes the place of the shared texts, of which `?search=` and `?waits=` find some
 *   skills/new                     the form for a new one
 *   skills/:textId                 one of them, in its newest version or in `?version=`, with the file `?file=`
 *   skills/:textId/change          the form for its next version
 *   skills/:textId/compare         what is different between its versions `?from=` and `?to=`
 *   skills/ready[/:readyId]        the ready skills that come with Studio (BLD-6), with one of them open; `?search=` and `?area=` find some, `?language=` says in which language, `?project=` out of which project somebody came
 *   skills/ready/:readyId/in/:projectId/:name   what would be different in the newer version of a copy that a project has, with the file `?file=`
 *   skills/:textId/ready           the same for a copy in the library
 *   skills/address                 skills from a Git address (BLD-7), with the link `?address=` in its field
 *   skills/:textId/together        those that came in with this one and wait, to decide about all of them
 *   skills/:textId/newer           what would be different in the newer version at its source, with the file `?file=`
 *   decision-tables                the library of decision tables (FLW-4), of which `?search=` and `?waits=` find some
 *   decision-tables/:tableId       one of them, in the version that waits or that projects can take, or in `?version=`
 *   mail-designs/:designId         a design for the emails in which people are asked (STP-3); the list of them is a page of the organisation's settings
 *   programs                       what a program may do with a token, and examples for a build server (OPN-1), of which `?rights=` and `?example=` name what is chosen
 *   access                         who sees new projects, the groups, and the projects that are shut to an Owner or Admin (ORG-1)
 *   access/groups/:groupId         the people of a group
 *   units                          the units of the organisation as a tree, and what holds for the whole of it (ORG-3)
 *   units/:unitId                  one of them: what it has, what it may decide itself, and who looks after it
 *   store/:entryId                 one that the organisation put in, in its newest version or in `?version=`
 *   projects/:projectId            a project, seen as a picture (STU-4)
 *   projects/:projectId/program/:kind/:name   ready code for one `workflow` or one `agent` of it (TLK-3); `?at=` says where it works, `?way=`, `?in=` and `?shell=` which example
 *   projects/:projectId/:view      the same project in another view, one of `PROJECT_VIEWS`, such as its business map (ONT-6) or the assistant (STU-3)
 *
 * Any other address is the not-found page, without a request.
 */

/** The ways to look at a project, in the order of the page. The first one has the short address. A new one also goes into `project/views.ts`. */
export const PROJECT_VIEWS = ['picture', 'code', 'map', 'documents', 'tables', 'assistant', 'try', 'tests', 'versions', 'releases', 'git', 'members'] as const
export type ProjectView = (typeof PROJECT_VIEWS)[number]

/** Where a copy of a ready skill stands. */
export type ReadyCopyAt = { in: 'library'; textId: string } | { in: 'project'; projectId: string; name: string }
export type StudioRoute = { page: 'home' } | { page: 'useIt'; projectId: string; kind: 'workflow' | 'agent'; name: string } | { page: 'start' } | { page: 'runtimes' } | { page: 'trial' } | { page: 'hosted' } | { page: 'hostedState' } | { page: 'hostedCopies' } | { page: 'hostedMove' } | { page: 'allRuntimes' } | { page: 'allRuntimesUse' } | { page: 'builders' } | { page: 'programs' } | { page: 'mailDesign'; designId: string } | { page: 'contentRules' } | { page: 'contentRulesTry' } | { page: 'ways' } | { page: 'findings' } | { page: 'findingsAll' } | { page: 'findingsReport' } | { page: 'findingsMessages' } | { page: 'findingsAudit' } | { page: 'finding'; projectId: string; findingId: string } | { page: 'agents' } | { page: 'agent'; projectId: string; agent: string } | { page: 'newOutsideAgent' } | { page: 'outsideAgent'; outsideId: string } | { page: 'store' } | { page: 'ready'; readyId: string } | { page: 'given'; givenId: string } | { page: 'giving' } | { page: 'storeEntry'; entryId: string } | { page: 'texts' } | { page: 'newText' } | { page: 'text'; textId: string } | { page: 'skills'; textId: string | null } | { page: 'newSkill' } | { page: 'changeSkill'; textId: string } | { page: 'compareSkill'; textId: string } | { page: 'skillsAddress' } | { page: 'readySkills'; readyId: string | null } | { page: 'newerReadySkill'; at: ReadyCopyAt } | { page: 'skillsTogether'; textId: string } | { page: 'newerSkill'; textId: string } | { page: 'tableLibrary'; tableId: string | null } | { page: 'access' } | { page: 'group'; groupId: string } | { page: 'person'; userId: string } | { page: 'units'; unitId: string | null } | { page: 'project'; projectId: string; view: ProjectView } | { page: 'notFound' }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isId = (text: string): boolean => UUID.test(text)
/** The id of a ready project or a ready skill, and the name of a skill in a project: the page says whether there is one. */
const READY_ID = /^[a-z][a-z0-9-]{0,63}$/
/** The id of a workflow or an agent, as the format says: its page says whether there is one. */
const PACKAGE_ID = /^[a-z0-9][a-z0-9-]{0,99}$/
const FINDINGS_PAGES: ReadonlyMap<string, 'findingsAll' | 'findingsReport' | 'findingsMessages' | 'findingsAudit'> = new Map([['all', 'findingsAll'], ['report', 'findingsReport'], ['messages', 'findingsMessages'], ['audit', 'findingsAudit']])
const isView = (name: string): name is ProjectView => (PROJECT_VIEWS as readonly string[]).includes(name)

export function matchStudioRoute(rest: string): StudioRoute {
  const parts = rest.split('/').filter(part => part !== '')
  if (parts.length === 0) return { page: 'home' }
  if (rest === 'start' || rest === 'start/') return { page: 'start' }
  if (rest === 'runtimes' || rest === 'runtimes/') return { page: 'runtimes' }
  if (rest === 'runtimes/trial' || rest === 'runtimes/trial/') return { page: 'trial' }
  if (rest === 'runtimes/hosted' || rest === 'runtimes/hosted/') return { page: 'hosted' }
  if (rest === 'runtimes/hosted/state' || rest === 'runtimes/hosted/state/') return { page: 'hostedState' }
  if (rest === 'runtimes/hosted/copies' || rest === 'runtimes/hosted/copies/') return { page: 'hostedCopies' }
  if (rest === 'runtimes/hosted/move' || rest === 'runtimes/hosted/move/') return { page: 'hostedMove' }
  if (rest === 'all-runtimes' || rest === 'all-runtimes/') return { page: 'allRuntimes' }
  if (rest === 'all-runtimes/use' || rest === 'all-runtimes/use/') return { page: 'allRuntimesUse' }
  if (rest === 'builders' || rest === 'builders/') return { page: 'builders' }
  if (rest === 'content-rules' || rest === 'content-rules/') return { page: 'contentRules' }
  if (rest === 'content-rules/try' || rest === 'content-rules/try/') return { page: 'contentRulesTry' }
  if (rest === 'programs' || rest === 'programs/') return { page: 'programs' }
  if (rest === 'ways' || rest === 'ways/') return { page: 'ways' }
  if (parts[0] === 'findings') {
    const [, projectId, findingId] = parts
    if (parts.length === 1) return { page: 'findings' }
    if (parts.length === 2) return { page: FINDINGS_PAGES.get(projectId!) ?? 'notFound' }
    return parts.length === 3 && isId(projectId!) && isId(findingId!) ? { page: 'finding', projectId: projectId!.toLowerCase(), findingId: findingId!.toLowerCase() } : { page: 'notFound' }
  }
  if (parts[0] === 'agents') {
    const [, first, second] = parts
    if (parts.length === 1) return { page: 'agents' }
    if (parts.length === 3 && first === 'outside' && second === 'new') return { page: 'newOutsideAgent' }
    if (parts.length === 3 && first === 'outside' && isId(second!)) return { page: 'outsideAgent', outsideId: second!.toLowerCase() }
    if (parts.length === 3 && isId(first!)) return { page: 'agent', projectId: first!.toLowerCase(), agent: second! }
    return { page: 'notFound' }
  }
  if (parts[0] === 'store') {
    const [, first, second] = parts
    if (parts.length === 1) return { page: 'store' }
    if (parts.length === 2 && isId(first!)) return { page: 'storeEntry', entryId: first!.toLowerCase() }
    if (parts.length === 3 && first === 'ready' && READY_ID.test(second!)) return { page: 'ready', readyId: second! }
    if (parts.length === 3 && first === 'given' && isId(second!)) return { page: 'given', givenId: second!.toLowerCase() }
    if (parts.length === 2 && first === 'giving') return { page: 'giving' }
    return { page: 'notFound' }
  }
  if (parts[0] === 'texts') {
    if (parts.length === 1) return { page: 'texts' }
    if (parts.length === 2 && parts[1] === 'new') return { page: 'newText' }
    if (parts.length === 2 && isId(parts[1]!)) return { page: 'text', textId: parts[1]!.toLowerCase() }
    return { page: 'notFound' }
  }
  if (parts[0] === 'skills') {
    const [, first, view] = parts
    if (parts.length === 1) return { page: 'skills', textId: null }
    if (parts.length === 2 && first === 'new') return { page: 'newSkill' }
    if (parts.length === 2 && first === 'address') return { page: 'skillsAddress' }
    if (first === 'ready') {
      const [, , readyId = null, within, projectId, name] = parts
      if (readyId !== null && !READY_ID.test(readyId)) return { page: 'notFound' }
      if (parts.length <= 3) return { page: 'readySkills', readyId }
      return parts.length === 6 && within === 'in' && isId(projectId!) && READY_ID.test(name!) ? { page: 'newerReadySkill', at: { in: 'project', projectId: projectId!.toLowerCase(), name: name! } } : { page: 'notFound' }
    }
    if (parts.length > 3 || !isId(first!)) return { page: 'notFound' }
    const textId = first!.toLowerCase()
    return view === undefined ? { page: 'skills', textId } : view === 'change' ? { page: 'changeSkill', textId } : view === 'compare' ? { page: 'compareSkill', textId } : view === 'together' ? { page: 'skillsTogether', textId } : view === 'newer' ? { page: 'newerSkill', textId } : view === 'ready' ? { page: 'newerReadySkill', at: { in: 'library', textId } } : { page: 'notFound' }
  }
  if (parts[0] === 'decision-tables') {
    if (parts.length === 1) return { page: 'tableLibrary', tableId: null }
    if (parts.length === 2 && isId(parts[1]!)) return { page: 'tableLibrary', tableId: parts[1]!.toLowerCase() }
    return { page: 'notFound' }
  }
  if (parts[0] === 'mail-designs' && parts.length === 2 && isId(parts[1]!)) return { page: 'mailDesign', designId: parts[1]!.toLowerCase() }
  if (parts[0] === 'access') {
    if (parts.length === 1) return { page: 'access' }
    if (parts.length === 3 && parts[1] === 'groups' && isId(parts[2]!)) return { page: 'group', groupId: parts[2]!.toLowerCase() }
    if (parts.length === 3 && parts[1] === 'people' && isId(parts[2]!)) return { page: 'person', userId: parts[2]!.toLowerCase() }
    return { page: 'notFound' }
  }
  if (parts[0] === 'units') {
    if (parts.length === 1) return { page: 'units', unitId: null }
    if (parts.length === 2 && isId(parts[1]!)) return { page: 'units', unitId: parts[1]!.toLowerCase() }
    return { page: 'notFound' }
  }
  const [area, projectId = '', view = PROJECT_VIEWS[0], ...more] = parts
  if (area === 'projects' && isId(projectId) && view === 'program') {
    const [kind, name = '', ...left] = more
    return (kind === 'workflow' || kind === 'agent') && PACKAGE_ID.test(name) && left.length === 0 ? { page: 'useIt', projectId: projectId.toLowerCase(), kind, name } : { page: 'notFound' }
  }
  if (area === 'projects' && isId(projectId) && isView(view) && more.length === 0) return { page: 'project', projectId: projectId.toLowerCase(), view }
  return { page: 'notFound' }
}

export const studioPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/studio`
/** The start page with the projects that `search` finds, of one unit or of all. */
export const studioSearchPath = (orgSlug: string, search: string, unitId: string | null = null): string => `${studioPath(orgSlug)}${queryOf({ search: search.trim(), unit: unitId })}`
export const studioStartPath = (orgSlug: string): string => `${studioPath(orgSlug)}/start`
/** The list of the designs for emails, in the settings of the organisation. */
export const mailDesignsPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/settings/mail-designs`
/** The key that signs them. */
export const mailDesignKeyPath = (orgSlug: string): string => `${mailDesignsPath(orgSlug)}?page=key`
export const mailDesignPath = (orgSlug: string, designId: string): string => `${studioPath(orgSlug)}/mail-designs/${designId}`
export const studioAccessPath = (orgSlug: string): string => `${studioPath(orgSlug)}/access`
export const studioPersonPath = (orgSlug: string, userId: string): string => `${studioAccessPath(orgSlug)}/people/${userId}`
export const studioGroupPath = (orgSlug: string, groupId: string): string => `${studioAccessPath(orgSlug)}/groups/${groupId}`
/** Null: the whole organisation. */
export const studioUnitsPath = (orgSlug: string, unitId: string | null = null): string => `${studioPath(orgSlug)}/units${unitId ? `/${unitId}` : ''}`
export const studioRuntimesPath = (orgSlug: string): string => `${studioPath(orgSlug)}/runtimes`
export const studioTrialPath = (orgSlug: string): string => `${studioRuntimesPath(orgSlug)}/trial`
export const studioHostedPath = (orgSlug: string): string => `${studioRuntimesPath(orgSlug)}/hosted`
export const studioHostedStatePath = (orgSlug: string): string => `${studioHostedPath(orgSlug)}/state`
export const studioHostedCopiesPath = (orgSlug: string): string => `${studioHostedPath(orgSlug)}/copies`
export const studioHostedMovePath = (orgSlug: string): string => `${studioHostedPath(orgSlug)}/move`
/** Ready code for one workflow or one agent of a project (TLK-3). */
export const studioUseItPath = (orgSlug: string, projectId: string, { kind, name }: { kind: 'workflow' | 'agent'; name: string }, place: Place = {}): string =>
  `${studioPath(orgSlug)}/projects/${projectId}/program/${kind}/${encodeURIComponent(name)}${queryOf(place)}`
export const studioProgramsPath = (orgSlug: string): string => `${studioPath(orgSlug)}/programs`

type Place = Readonly<Record<string, string | null | undefined>>
const queryOf = (place: Place): string => {
  const query = new URLSearchParams(Object.entries(place).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString()
  return query && `?${query}`
}
/** The ways of the organisation from development to live (BLD-9). */
export const studioWaysPath = (orgSlug: string): string => `${studioPath(orgSlug)}/ways`
/** `place`: the older version that is open. */
export const studioContentRulesPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/content-rules${queryOf(place)}`
/** `place`: the version of the rules, the place of the text and the project whose rules count too. */
export const studioRulesTryPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/content-rules/try${queryOf(place)}`
/** `place`: what is searched there. */
export const studioRuntimePath = (orgSlug: string, runtimeId: string): string => `${studioRuntimesPath(orgSlug)}#${runtimeId}`
export const studioAllRuntimesPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/all-runtimes${queryOf(place)}`
/** `place`: the time, what stands beside it, the groupings and the columns. */
export const studioUsePath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/all-runtimes/use${queryOf(place).replaceAll('%2C', ',')}`
export const studioBuildersPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/builders${queryOf(place).replaceAll('%2C', ',')}`
/** `place`: what is searched there. */
export const studioFindingsPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/findings${queryOf(place)}`
/** `place`: what is searched there. */
export const studioAllFindingsPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/findings/all${queryOf(place)}`
export const studioFindingsReportPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/findings/report${queryOf(place)}`
export const studioFindingsMessagesPath = (orgSlug: string): string => `${studioPath(orgSlug)}/findings/messages`
export const studioFindingsAuditPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/findings/audit${queryOf(place)}`
export const studioFindingPath = (orgSlug: string, projectId: string, findingId: string): string => `${studioPath(orgSlug)}/findings/${projectId}/${findingId}`
export const studioAgentsPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/agents${queryOf(place)}`
export const studioAgentPath = (orgSlug: string, projectId: string, agent: string): string => `${studioAgentsPath(orgSlug)}/${projectId}/${encodeURIComponent(agent)}`
export const studioNewOutsideAgentPath = (orgSlug: string): string => `${studioAgentsPath(orgSlug)}/outside/new`
export const studioOutsideAgentPath = (orgSlug: string, outsideId: string): string => `${studioAgentsPath(orgSlug)}/outside/${outsideId}`
export const studioStorePath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/store${queryOf(place)}`
/** `place`: the step or the file that is open there, and for an entry its version. */
export const studioReadyPath = (orgSlug: string, readyId: string, place: Place = {}): string => `${studioPath(orgSlug)}/store/ready/${readyId}${queryOf(place)}`
export const studioStoreEntryPath = (orgSlug: string, entryId: string, place: Place = {}): string => `${studioPath(orgSlug)}/store/${entryId}${queryOf(place)}`
export const studioGivenPath = (orgSlug: string, givenId: string, place: Place = {}): string => `${studioPath(orgSlug)}/store/given/${givenId}${queryOf(place)}`
/** What the own organisation gives. `part=reported`: opened at what the person reported about projects of others. `send`: an entry of the own store that somebody wants to send. */
export const studioGivingPath = (orgSlug: string, place: { part?: 'reported'; send?: string } = {}): string => `${studioPath(orgSlug)}/store/giving${queryOf(place)}`
export const studioTextsPath = (orgSlug: string): string => `${studioPath(orgSlug)}/texts`
export const studioNewTextPath = (orgSlug: string): string => `${studioTextsPath(orgSlug)}/new`
export const studioTextPath = (orgSlug: string, textId: string): string => `${studioTextsPath(orgSlug)}/${textId}`
/** `place`: what is searched there, and for one of them its version and its open file. */
export const studioSkillsPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/skills${queryOf(place)}`
export const studioSkillsAddressPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/skills/address${queryOf(place)}`
export const studioReadySkillsPath = (orgSlug: string, place: Place = {}): string => `${studioPath(orgSlug)}/skills/ready${queryOf(place)}`
export const studioReadySkillPath = (orgSlug: string, readyId: string, place: Place = {}): string => `${studioPath(orgSlug)}/skills/ready/${readyId}${queryOf(place)}`
/** What is new for a copy of a ready skill: in the library, or in a project. */
export const studioNewerReadyPath = (orgSlug: string, readyId: string, at: ReadyCopyAt, place: Place = {}): string =>
  `${studioPath(orgSlug)}/skills/${at.in === 'library' ? `${at.textId}/ready` : `ready/${readyId}/in/${at.projectId}/${at.name}`}${queryOf(place)}`
export const studioNewSkillPath = (orgSlug: string): string => `${studioPath(orgSlug)}/skills/new`
export const studioSkillPath = (orgSlug: string, textId: string, place: Place = {}, view: '' | '/change' | '/compare' | '/together' | '/newer' = ''): string => `${studioPath(orgSlug)}/skills/${textId}${view}${queryOf(place)}`
/** The library of decision tables, or one of its tables. `place`: what is searched there, and for one of them its version. */
export const studioTableLibraryPath = (orgSlug: string, tableId: string | null = null, place: Place = {}): string => `${studioPath(orgSlug)}/decision-tables${tableId === null ? '' : `/${tableId}`}${queryOf(place)}`

/** `place` names what is open in the view, such as the workflow and the step, so that a link and the way back open it again. */
export function studioProjectPath(orgSlug: string, projectId: string, view: ProjectView = PROJECT_VIEWS[0], place: Place = {}): string {
  return `${studioPath(orgSlug)}/projects/${projectId}${view === PROJECT_VIEWS[0] ? '' : `/${view}`}${queryOf(place)}`
}
