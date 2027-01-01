/**
 * Who may call a route of Studio (OPN-1, docs/agents/studio-for-programs.md): a program with an API token that has the right for it, or people
 * only. Each route takes exactly one of the five lines below. A guard test, and the server when it starts, refuse a route that takes none.
 *
 * A right never gives more than the person has to whom the token belongs: their role, their right on the project and the four eyes of a
 * release count as if they had pressed the button.
 */

/** In the order of the page "Studio for programs". */
export const STUDIO_SCOPES = ['studio:read', 'studio:write', 'studio:release'] as const
export type StudioScope = (typeof STUDIO_SCOPES)[number]

/**
 * What no right for a program opens, because somebody has to answer for it:
 *
 * - `approve_release`: approve, refuse or sign a release, allow an exception from the rules of its tests, or take it back, and the same with the content rules of the
 *   organisation;
 * - `approve_rule`: approve or refuse an entry of the business map, a version of a decision table or the program of a judge in the library, and say how the map is reviewed;
 * - `signing_key`: the key that signs releases, and how long a test report counts;
 * - `members`: who sees a project, who may do what in it, and the groups;
 * - `unlock`: lock and unlock a project, a part of it or the cases of its tests, and take a case as right or wrong;
 * - `marks`: say how good an answer is, or which class of a step is right, to see whether a judge or a model says the same as people do;
 * - `store`: what everybody may take from the app store;
 * - `skills`: what every project may take from the library of skills;
 * - `runtimes`: connect a Runtime, give it a new code, disconnect it;
 * - `git`: connect a project with a repository, bring one of its branches into another one or bring that back, and choose a side when both were changed;
 * - `assistant`: talk with the assistant, and take or refuse what it proposes, and what a Runtime proposes after real work;
 * - `settings`: what holds for the agents of the whole organisation;
 * - `company_map`: take entries of the company map into a project, or give some to it: the map shows each person what they may see of it, and a right for Studio says nothing about that.
 */
export const STUDIO_PEOPLE_ONLY = ['approve_release', 'approve_rule', 'signing_key', 'members', 'unlock', 'marks', 'store', 'skills', 'runtimes', 'git', 'assistant', 'settings', 'company_map'] as const
export type StudioPeopleOnly = (typeof STUDIO_PEOPLE_ONLY)[number]

const token = <const S extends StudioScope>(scope: S) => ({ auth: 'session_or_token', scope: 'org', scopes: [scope] }) as const

/** Look at projects, versions, reports of tests and releases. */
export const studioRead = token('studio:read')
/** Make a project, save a version, start tests and tries. */
export const studioWrite = token('studio:write')
/** Ask for a release, and follow it to a Runtime. */
export const studioRelease = token('studio:release')
/** What an auditor reads: the right of the audit log, which only Owners, Admins and auditors have (GRD-1). */
export const STUDIO_AUDIT_SCOPE = 'audit:read'
export const studioAudit = { auth: 'session_or_token', scope: 'org', scopes: [STUDIO_AUDIT_SCOPE] } as const
export const studioPeople = <const W extends StudioPeopleOnly>(why: W) => ({ auth: 'session', scope: 'org', peopleOnly: why }) as const
