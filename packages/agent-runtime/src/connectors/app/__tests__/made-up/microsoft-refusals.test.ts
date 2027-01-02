/**
 * What Microsoft 365 says when it refuses, in its own words, and what that means to a run. Both are written here by hand from Microsoft's documents
 * (https://learn.microsoft.com/en-us/graph/errors, .../exchange/client-developer/web-service-reference/responsecode and the pages named below): the
 * common list of `app-tests.ts` takes the meaning from the description of the system, so it agrees with a mistake in there.
 */
import { expect, test } from 'bun:test'
import { DEV_ENTRA } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { EDDIE, INVOICES, microsoftWorld, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()

type Means = 'not_allowed' | 'not_found' | 'version_changed' | 'too_many_calls' | 'in_use' | 'server_refused'
interface Refusal { status: number; message: string; means: Means }
const as = (means: Means, status: number, message: string): Refusal => ({ status, message, means })

/** By where a call gets it. Each one is given to a change and to a question of that part. */
const REFUSALS: Readonly<Record<'mail' | 'files' | 'excel' | 'planner', Readonly<Record<string, Refusal>>>> = {
  mail: {
    ErrorItemNotFound: as('not_found', 404, 'The specified object was not found in the store.'),
    ErrorFolderNotFound: as('not_found', 404, 'The specified folder could not be found in the store.'),
    ErrorInvalidIdMalformed: as('not_found', 400, 'Id is malformed.'),
    ErrorInvalidUser: as('not_found', 404, "The requested user 'nobody@acme.test' is invalid."),
    ErrorAccessDenied: as('not_allowed', 403, 'Access is denied. Check credentials and try again.'),
    // https://learn.microsoft.com/en-us/graph/outlook-send-mail-from-other-user
    ErrorSendAsDenied: as('not_allowed', 403, 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.'),
    ErrorIrresolvableConflict: as('version_changed', 412, 'The send or update operation could not be performed because the change key passed in the request does not match the current change key for the item.'),
    // https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits
    ApplicationThrottled: as('too_many_calls', 429, 'Application is over its MailboxConcurrency limit.'),
    TooManyRequests: as('too_many_calls', 429, 'Too many requests.'),
    ErrorQuotaExceeded: as('server_refused', 507, "The process failed to get the correct properties. The mailbox's quota is used up."),
    ErrorMessageSizeExceeded: as('server_refused', 413, 'The message exceeds the maximum supported size.'),
    ErrorExceededMessageLimit: as('server_refused', 429, 'The message can not be submitted because the message rate or the recipient limit is exceeded.'),
    ErrorMessageSubmissionBlocked: as('server_refused', 403, 'Cannot send mail. Follow the instructions in your Inbox to verify your account.'),
    ErrorInvalidRecipients: as('server_refused', 400, 'At least one recipient is not valid.'),
    MailboxNotEnabledForRESTAPI: as('server_refused', 404, 'The mailbox is either inactive, soft-deleted, or is hosted on-premise.'),
    ErrorOccurrenceCrossingBoundary: as('server_refused', 400, 'Modified occurrence is crossing or overlapping adjacent occurrence.'),
  },
  files: {
    itemNotFound: as('not_found', 404, 'The resource could not be found.'),
    accessDenied: as('not_allowed', 403, 'The caller does not have permission to perform the action.'),
    resourceModified: as('version_changed', 412, 'ETag does not match current item\'s value'),
    resourceLocked: as('in_use', 423, 'The resource you are attempting to access is locked.'),
    quotaLimitReached: as('server_refused', 507, 'The user has reached their quota limit.'),
    malwareDetected: as('server_refused', 403, 'Malware was detected in the requested resource.'),
  },
  // https://learn.microsoft.com/en-us/graph/workbook-error-handling
  excel: { unsupportedWorkbook: as('server_refused', 400, 'The workbook contains unsupported features.') },
  // https://learn.microsoft.com/en-us/graph/api/resources/planner-overview#403-forbidden: a limit is a 403 too, and no right that is missing
  planner: Object.fromEntries([
    ['MaximumTasksInProject', 'The maximum number of tasks in a plan limit has been exceeded.'],
    ['MaximumActiveTasksInProject', "The maximum number of tasks that aren't completed in a plan limit has been exceeded."],
    ['MaximumTasksCreatedByUser', 'The maximum number of tasks created by a user limit has been exceeded.'],
    ['MaximumTasksAssignedToUser', 'The maximum number of tasks assigned to a user limit has been exceeded.'],
    ['MaximumAssigneesInTasks', 'The assignments property on the plannerTask resource contains too many values.'],
    ['MaximumUsersSharedWithProject', 'The sharedWith property on the plannerPlanDetails resource contains too many values.'],
    ['MaximumChecklistItemsOnTask', 'The checklist property on the plannerTaskDetails resource contains too many values.'],
  ].map(([code, message]) => [code!, as('server_refused', 403, message!)])),
}

type Asked = [action: string, input: JsonObject]
/** A change and a question of each part, for which everything is there. */
const ASKED: Readonly<Record<keyof typeof REFUSALS, { change: () => Asked | Promise<Asked>; question: () => Asked | Promise<Asked> }>> = {
  mail: { change: () => ['draft-mail', { to: [OTTO], subject: 'A draft', text: 'Hello' }], question: () => ['find-mails', {}] },
  files: { change: () => ['put-file', { content: w.file('new.txt', 'Some words', 'text/plain') }], question: () => ['find-files', {}] },
  excel: { change: () => ['add-rows', { file: 'List.xlsx', rows: [{ cells: [{ column: 'Invoice', text: 'A-2' }] }] }], question: () => ['read-rows', { file: 'List.xlsx' }] },
  planner: { change: () => ['make-plan-task', { plan: w.state().plans[0].id, title: 'A task', people: [EDDIE] }], question: () => ['find-plan-tasks', { plan: w.state().plans[0].id }] },
}

test('each code of the description is tried in the words of Microsoft', () => {
  expect(Object.values(REFUSALS).flatMap((part) => Object.keys(part)).toSorted()).toEqual(Object.keys(w.app.refusals!.codes).toSorted())
})

for (const [part, refusals] of Object.entries(REFUSALS) as [keyof typeof REFUSALS, Record<string, Refusal>][]) {
  test.each(Object.entries(refusals))(`${part}: %s`, async (code, { status, message, means }) => {
    for (const isChange of [true, false]) {
      // a new connection each time: after "too many calls" nobody asks again as long as Microsoft wants
      await w.signIn('mia')
      await w.tell('workbook', { in: 'mia', path: 'List.xlsx', tables: { Payments: [['Invoice'], ['A-1']] } })
      const [action, input] = await ASKED[part][isChange ? 'change' : 'question']()
      const before = JSON.stringify(w.state())
      let refused = 0
      w.onTheWay(async ([method, url], send) => {
        // what is asked before a change gets its answer; a session of Excel is no change
        if (isChange && (method === 'GET' || url.pathname.endsWith('/createSession'))) return send()
        refused++
        return Response.json({ error: { code, message, innerError: { date: '2027-03-22T09:00:00', 'request-id': '0', 'client-request-id': '0' } } }, { status, ...(status === 429 && { headers: { 'retry-after': '120' } }) })
      })
      const outcome = await w.ask(action, input, { timeoutMs: 3_000 })
      w.onTheWay((_, send) => send())
      expect({ isChange, ...outcome }).toMatchObject({ isChange, kind: expect.stringMatching(/^(refused|not_sent)$/), code: means })
      // a person reads why, and a right that is not missing is not asked for
      if (means === 'server_refused') expect((outcome as { message: string }).message).toContain(message.slice(0, 40))
      // what somebody has open can be closed in a moment: it is tried twice more before the run waits
      expect(refused).toBe(means === 'in_use' ? 3 : 1)
      if (part !== 'excel') expect(JSON.stringify(w.state())).toBe(before)
    }
  })
}

test('a program that Microsoft does not let in says why, does nothing, and gives its secret to nobody', async () => {
  const { clientId, clientSecret } = DEV_ENTRA.connections
  const signIn = { program: { client_id: clientId, acts_for: [INVOICES] } }
  const refused = async (secret: string, fields: JsonObject = {}, sign_in: JsonObject = signIn) => {
    if (fields.tenant !== undefined) w.settings.fields = { ...(w.settings.fields as JsonObject), ...fields }
    w.use(w.connect(sign_in, () => secret))
    const said = []
    for (const [action, input] of [['find-mails', {}], ['draft-mail', { to: [OTTO], subject: 'A draft', text: 'Hello' }]] as Asked[]) {
      const outcome = await w.ask(action, { ...input, mailbox: INVOICES }, { timeoutMs: 3_000 })
      expect(outcome).toMatchObject({ kind: expect.stringMatching(/^(refused|not_sent)$/) })
      expect(JSON.stringify(outcome)).not.toContain(secret)
      said.push((outcome as { code: string }).code)
    }
    return said
  }
  await w.tell('app', { application_permissions: ['Mail.ReadWrite', 'Mail.Send'] })
  const before = JSON.stringify(w.state().mailboxes)
  expect(await refused('another-secret-of-this-program')).toEqual(['sign_in_needed', 'sign_in_needed'])
  await w.tell('app', { secret_ended: true })
  expect(await refused(clientSecret)).toEqual(['sign_in_needed', 'sign_in_needed'])
  await w.tell('app', { secret_ended: false })
  expect(await refused(clientSecret, {}, { program: { client_id: '00000000-0000-4000-8000-000000000000', acts_for: [INVOICES] } })).toEqual(['sign_in_needed', 'sign_in_needed'])
  expect(await refused(clientSecret, { tenant: 'nobody.test' })).toEqual(['sign_in_needed', 'sign_in_needed'])
  // without the right it is let in, and then refused
  await w.tell('app', { application_permissions: [] })
  expect(await refused(clientSecret, { tenant: DEV_ENTRA.tenantId })).toEqual(['not_allowed', 'not_allowed'])
  expect(JSON.stringify(w.state().mailboxes)).toBe(before)
})
