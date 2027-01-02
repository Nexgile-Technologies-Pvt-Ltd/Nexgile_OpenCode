/**
 * WEB-15 step 2: the web app reads PLT-12's public catalogue only. Every type has its title and description keys in
 * en.json, every key the pages build at run time exists, the email-only type has no in-app switch, and the subject
 * shown under a title is a short text of the payload.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_WORK_ENDS, AI_CONNECTION_STOP_REASONS, API_TOKEN_SCOPES, AUTOMATION_PAUSED_REASONS, BROWSER_SIGN_IN_STOPS, COMPANY_MAP_BECAME, COMPANY_NOTE_CHOICES, NOTIFICATION_TYPES_PUBLIC, PLUGIN_TROUBLES, RECOVERY_PAUSES, TASK_FULL_BY } from '@nexgile/platform-client'
import { splitMessages } from '../../../build/locale-split'
import { formatDate, formatDateTime } from '../../format'
import { FOR_OTHERS, KIND_SWITCHES, SWITCHES_OF_KINDS, descriptionKeyOf, detailOf, isEmailOnly, lineWords, linesOf, NEVER_IN_A_PERSONAL_SPACE, NOTIFICATION_CATEGORIES, notificationTypeInfo, referenceOf, subjectOf, titleKeyOf, typesListedFor } from '../catalogue'

const en = JSON.parse(readFileSync(join(import.meta.dir, '../../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
/** The payload that platform-api renders the sample email of each type with. */
const { SAMPLE_PAYLOADS } = (await import(join(import.meta.dir, '../../../../platform-api/src/notifications/email/templates/samples.ts'))) as { SAMPLE_PAYLOADS: Record<string, unknown> }

describe('the catalogue and its words', () => {
  test('every type has web.notifications.types.<type>.title and .description', () => {
    expect(NOTIFICATION_TYPES_PUBLIC.length).toBeGreaterThan(0)
    for (const info of NOTIFICATION_TYPES_PUBLIC) {
      expect(info.titleKey).toBe(`web.notifications.types.${info.type}.title`)
      expect(en[titleKeyOf(info.type)]).toBeString()
      expect(en[descriptionKeyOf(info.type)]).toBeString()
    }
    expect(en[titleKeyOf('brand.new_type')]).toBe(en['web.notifications.unknownType']!)
  })

  test('every category the catalogue uses is shown, in order, with its caption', () => {
    for (const info of NOTIFICATION_TYPES_PUBLIC) expect(NOTIFICATION_CATEGORIES).toContain(info.category)
    for (const category of NOTIFICATION_CATEGORIES) expect(en[`web.notifications.categories.${category}`]).toBeString()
  })

  test('the keys built at run time exist: unsubscribe questions and token scope areas', () => {
    for (const scope of ['type', 'digest', 'all']) for (const suffix of ['', 'NoOrg']) expect(en[`web.notifications.unsubscribe.question.${scope}${suffix}`]).toBeString()
    for (const info of API_TOKEN_SCOPES) {
      expect(en[`web.apiTokens.areas.${info.area}`]).toBeString()
      expect(en[info.descriptionKey]).toBeString()
    }
  })

  test('invitation.received, setup.step_received and setup.step_ending (a step of the setup handed over), guest.invitation_received (SGN-2), guest.questions (SCP-6), org.deletion_scheduled (OPS-07), feedback.live (FDB-3), studio.all_runtimes.weekly (OBS-5), studio.hosted.elsewhere and studio.hosted.help_open (RDY-8), studio.hosted.operators (RDY-7) and studio.given.waits (LIB-4) are the email-only types; mandatory types are read from the catalogue', () => {
    expect(NOTIFICATION_TYPES_PUBLIC.filter(isEmailOnly).map(info => info.type)).toEqual(['invitation.received', 'setup.step_received', 'setup.step_ending', 'guest.invitation_received', 'guest.questions', 'org.deletion_scheduled', 'feedback.live', 'studio.hosted.elsewhere', 'studio.hosted.help_open', 'studio.hosted.operators', 'studio.given.waits', 'studio.all_runtimes.weekly'])
    expect(notificationTypeInfo('api_token.expiring')?.mandatory).toBe(true)
    expect(notificationTypeInfo('nope')).toBeUndefined()
  })

  test('the notices of Studio are listed only where Studio is open (#1580)', () => {
    const ofStudio = (space: Parameters<typeof typesListedFor>[1]) => typesListedFor(NOTIFICATION_TYPES_PUBLIC, space).map(({ type }) => type).filter(type => type.startsWith('studio.'))
    expect(ofStudio({ studio: true })).toEqual(['studio.release.waits', 'studio.release.decided', 'studio.promotion.waits', 'studio.promotion.decided', 'studio.access.let_in', 'studio.lock.asked', 'studio.lock.ended', 'studio.note.named', 'studio.answer.not_right', 'studio.rules.waits', 'studio.rules.decided', 'studio.library.waits', 'studio.library.decided', 'studio.proposal.waits', 'studio.proposal.decided', 'studio.agents.nobody', 'studio.unit.no_administrator', 'studio.part.opened', 'studio.trial.ends', 'studio.hosted.needs_you', 'studio.hosted.export_ready', 'studio.hosted.break', 'studio.hosted.planned', 'studio.hosted.limit', 'studio.hosted.help', 'studio.hosted.update', 'studio.hosted.restore', 'studio.hosted.takeaway', 'studio.given.decided', 'studio.given.ended', 'studio.given.answered', 'studio.all_runtimes.weekly', 'studio.finding.critical', 'studio.finding.back', 'studio.finding.given', 'studio.findings.digest'])
    // so are the notes on the pictures (FLW-8)
    expect(ofStudio({ studio: true, studioFlw: false })).toEqual(['studio.release.waits', 'studio.release.decided', 'studio.promotion.waits', 'studio.promotion.decided', 'studio.access.let_in', 'studio.lock.asked', 'studio.lock.ended', 'studio.answer.not_right', 'studio.rules.waits', 'studio.rules.decided', 'studio.library.waits', 'studio.library.decided', 'studio.proposal.waits', 'studio.proposal.decided', 'studio.agents.nobody', 'studio.unit.no_administrator', 'studio.part.opened', 'studio.trial.ends', 'studio.hosted.needs_you', 'studio.hosted.export_ready', 'studio.hosted.break', 'studio.hosted.planned', 'studio.hosted.limit', 'studio.hosted.help', 'studio.hosted.update', 'studio.hosted.restore', 'studio.hosted.takeaway', 'studio.given.decided', 'studio.given.ended', 'studio.given.answered', 'studio.all_runtimes.weekly', 'studio.finding.critical', 'studio.finding.back', 'studio.finding.given', 'studio.findings.digest'])
    // who answers for an agent, and the branches of a project, are new parts of Studio with a switch of their own (LIB-1, BLD-9)
    expect(ofStudio({ studio: true, studioLib: false })).toEqual(['studio.release.waits', 'studio.release.decided', 'studio.access.let_in', 'studio.lock.asked', 'studio.lock.ended', 'studio.note.named', 'studio.answer.not_right', 'studio.rules.waits', 'studio.rules.decided', 'studio.library.waits', 'studio.library.decided', 'studio.proposal.waits', 'studio.proposal.decided', 'studio.unit.no_administrator', 'studio.part.opened', 'studio.trial.ends', 'studio.hosted.needs_you', 'studio.hosted.export_ready', 'studio.hosted.break', 'studio.hosted.planned', 'studio.hosted.limit', 'studio.hosted.help', 'studio.hosted.update', 'studio.hosted.restore', 'studio.hosted.takeaway', 'studio.given.decided', 'studio.given.ended', 'studio.given.answered', 'studio.all_runtimes.weekly', 'studio.finding.critical', 'studio.finding.back', 'studio.finding.given', 'studio.findings.digest'])
    // and the units of an organisation (ORG-3)
    expect(ofStudio({ studio: true, studioOrg: false })).not.toContain('studio.unit.no_administrator')
    // and a trial (HST-1), and a hosted Runtime (RDY-6)
    expect(ofStudio({ studio: true, studioHst: false })).toEqual(ofStudio({ studio: true }).filter(type => type !== 'studio.trial.ends' && !type.startsWith('studio.hosted.')))
    // and the numbers of all Runtimes on Mondays (OBS-5)
    expect(ofStudio({ studio: true, studioObs: false })).toEqual(ofStudio({ studio: true }).filter(type => type !== 'studio.all_runtimes.weekly'))
    // and the content rules of an organisation (SAF-1)
    expect(ofStudio({ studio: true, studioSaf: false })).toEqual(ofStudio({ studio: true }).filter(type => !type.startsWith('studio.rules.')))
    // and whether an answer out of a table was right (DAT-6)
    expect(ofStudio({ studio: true, studioDat: false })).toEqual(ofStudio({ studio: true }).filter(type => type !== 'studio.answer.not_right'))
    // and the findings of agents (EVA-8)
    expect(ofStudio({ studio: true, studioQua: false })).toEqual(ofStudio({ studio: true }).filter(type => !type.startsWith('studio.finding') && !type.startsWith('studio.proposal.')))
    for (const space of [{ studio: false }, { studio: false, personal: true }]) expect(ofStudio(space)).toEqual([])
    // a part that they asked for and that is open now is not on yet, so no switch of it hides the notice (RDY-1)
    expect(ofStudio({ studio: true, studioHst: false, studioObs: false, studioGiven: false, studioQua: false, personal: true })).toEqual(['studio.part.opened'])
    // whoever has a space of their own can have a trial too, and Runtimes; nobody else is there that the other notices speak of
    expect(ofStudio({ studio: true, personal: true })).toEqual(['studio.part.opened', 'studio.trial.ends', 'studio.hosted.needs_you', 'studio.hosted.export_ready', 'studio.hosted.break', 'studio.hosted.planned', 'studio.hosted.limit', 'studio.hosted.help', 'studio.hosted.update', 'studio.hosted.restore', 'studio.hosted.takeaway', 'studio.given.ended', 'studio.given.answered', 'studio.all_runtimes.weekly', 'studio.finding.critical', 'studio.finding.back', 'studio.finding.given', 'studio.findings.digest'])
    // projects that organisations give to each other (LIB-4)
    expect(ofStudio({ studio: true, studioGiven: false })).toEqual(ofStudio({ studio: true }).filter(type => !type.startsWith('studio.given.')))
    expect(typesListedFor(NOTIFICATION_TYPES_PUBLIC, { studio: false })).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length - 40)
  })

  test('CMP-8: a source that changed is told with what it means, and nobody is told in their own space that somebody else put something right', () => {
    const ofMap = (space: Parameters<typeof typesListedFor>[1]) => typesListedFor(NOTIFICATION_TYPES_PUBLIC, space).map(({ type }) => type).filter((type) => type.startsWith('company_map.'))
    expect(ofMap({ companyMap: true })).toEqual(['company_map.changed', 'company_map.source_changed', 'company_map.source_repaired', 'company_map.note_asked', 'company_map.note_decided', 'company_map.worse', 'company_map.wrong_found', 'company_map.wrong_answered', 'company_map.number_told', 'company_map.watch_stopped'])
    expect(ofMap({ companyMap: true, personal: true })).toEqual(['company_map.changed', 'company_map.source_changed', 'company_map.worse', 'company_map.wrong_found', 'company_map.wrong_answered', 'company_map.number_told', 'company_map.watch_stopped'])
    const said = (type: string, payload: Record<string, unknown>) => detailOf({ type, payload }, lineWords((key) => key, 'en'))
    for (const what of ['stopped', 'asked', 'back']) expect(said('company_map.source_changed', { what, name: 'ERP' })).toEqual({ key: `web.notifications.inbox.companyMap.${what}`, values: { source: 'ERP' } })
    for (const what of ['constructor', 'else', 3, undefined]) expect(said('company_map.source_changed', { what, name: 'ERP' })).toBeNull()
  })

  test('DRF-3: a document that changed is told with its name only to somebody who may open it', () => {
    const said = (type: string, payload: Record<string, unknown>) => detailOf({ type, payload }, lineWords((key) => key, 'en'))
    for (const [what, key] of [['stopped', 'paperStopped'], ['asked', 'paperAsked'], ['back', 'paperBack']] as const) {
      expect(said('company_map.source_changed', { what, name: null, source: null })).toEqual({ key: `web.notifications.inbox.companyMap.${key}`, values: {} })
      expect(said('company_map.source_changed', { what, name: 'Sales handbook.docx', source: null })).toEqual({ key: `web.notifications.inbox.companyMap.${what}`, values: { source: 'Sales handbook.docx' } })
    }
    expect(said('company_map.source_repaired', { name: null, source: null })).toEqual({ key: 'web.notifications.inbox.companyMap.paperRepaired', values: {} })
  })

  test('LST: the kinds of a part that is off are not listed, one of its switches brings them, and the others are always there', () => {
    const listed = (...on: string[]) => typesListedFor(NOTIFICATION_TYPES_PUBLIC, { switchesOn: new Set(on) as never }).map(({ type }) => type)
    const nothingOn = new Set(listed())
    const ofParts = NOTIFICATION_TYPES_PUBLIC.map(({ type }) => type).filter((type) => !nothingOn.has(type) && !FOR_OTHERS.has(type))
    expect(ofParts).toEqual(NOTIFICATION_TYPES_PUBLIC.map(({ type }) => type).filter((type) => SWITCHES_OF_KINDS.some(([begins]) => type.startsWith(begins))))
    expect(ofParts.length).toBeGreaterThan(20)
    for (const [begins, switches] of SWITCHES_OF_KINDS) {
      const its = ofParts.filter((type) => type.startsWith(begins))
      expect({ begins, kinds: its.length > 0 }).toEqual({ begins, kinds: true })
      for (const key of switches) expect({ key, listed: listed(key).filter((type) => its.includes(type)) }).toEqual({ key, listed: its })
    }
    expect(listed(...KIND_SWITCHES)).toEqual(typesListedFor(NOTIFICATION_TYPES_PUBLIC, undefined).map(({ type }) => type))
    // a task's limits hold for every scheduled task, whether something from outside starts it or not (AUT-5)
    for (const type of ['workspace.task_full', 'workspace.task_off', 'thread.needs_you', 'quota.warning', 'git.token_invalid', 'org.suspended']) expect({ type, always: nothingOn.has(type) }).toEqual({ type, always: true })
  })

  test('LST: a new kind of message says which switch its part has (SWITCHES_OF_KINDS), or that it has none (here)', () => {
    // Specs and Studio have a say of their own, and so have the company map and the list of people of Benefit
    const elsewhere = /^(specs|studio|company_map|guest|handover|feedback|automations|knowledge|benefit)\./
    const withoutSwitch = [
      'ai.connection_failing', 'api_token.expiring', 'billing.payment_failed', 'ending.near', 'git.token_expiring', 'git.token_invalid', 'invitation.received', 'join_request.accepted', 'join_request.made',
      'member.access_ending', 'member.joined', 'org.deletion_scheduled', 'org.suspended', 'privacy.breach_notice', 'quota.warning', 'role_request.accepted', 'role_request.made', 'setup.handover_ending',
      'setup.handover_finished', 'setup.step_ending', 'setup.step_received', 'skills.version.decided', 'skills.version.waits', 'sso.break_glass_used', 'sso.certificate_expiring', 'sso.domain_lapsed',
      'thread.coordinator_posted', 'thread.failed', 'thread.finished', 'thread.needs_you', 'thread.reminder', 'thread.turn_finished', 'workspace.asked_for', 'workspace.failed',
      'workspace.retention_warning', 'workspace.task_full', 'workspace.task_off', 'workspace.transferred',
    ]
    const unsaid = typesListedFor(NOTIFICATION_TYPES_PUBLIC, { switchesOn: new Set() }).map(({ type }) => type).filter((type) => !elsewhere.test(type))
    expect(unsaid.sort()).toEqual(withoutSwitch)
  })

  test('ADR 0014: a personal space is not listed the types it is never sent, and what it is listed reads right there', () => {
    for (const type of NEVER_IN_A_PERSONAL_SPACE) expect({ type, known: notificationTypeInfo(type) !== undefined }).toEqual({ type, known: true })
    expect(typesListedFor(NOTIFICATION_TYPES_PUBLIC, { personal: false })).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length - FOR_OTHERS.size)
    // what goes to people at Nexgile (LIB-4, RDY-8) or to an address outside is in nobody's list
    expect([...FOR_OTHERS].filter((type) => notificationTypeInfo(type) === undefined)).toEqual([])
    expect(typesListedFor(NOTIFICATION_TYPES_PUBLIC, undefined)).toEqual(NOTIFICATION_TYPES_PUBLIC.filter(({ type }) => !FOR_OTHERS.has(type)))
    const listed = typesListedFor(NOTIFICATION_TYPES_PUBLIC, { personal: true })
    expect(listed).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length - NEVER_IN_A_PERSONAL_SPACE.size - FOR_OTHERS.size)

    // An invitation is into an organisation by its nature, and it is all that is left of its category, whose
    // caption for a personal space says so.
    expect(listed.filter(info => info.category === 'organization').map(info => info.type)).toEqual(['invitation.received'])
    expect(en['web.notifications.categories.organization_personalSpace']).toBe('Invitations')

    // Every other listed type has a wording that does not speak of an organisation, as the page asks for it.
    const said = (key: string) => en[`${key}_personalSpace`] ?? en[key] ?? ''
    for (const info of listed) {
      if (info.type === 'invitation.received') continue
      for (const key of [info.titleKey, descriptionKeyOf(info.type)]) expect({ key, organisation: /organi[sz]ation/i.test(said(key)) }).toEqual({ key, organisation: false })
    }

    // And a type that is left out is one whose own words are an organisation's: none was given a personal wording.
    for (const type of NEVER_IN_A_PERSONAL_SPACE) {
      for (const key of [titleKeyOf(type), descriptionKeyOf(type)]) expect({ key, personal: `${key}_personalSpace` in en }).toEqual({ key, personal: false })
    }
  })
})

describe('subjectOf', () => {
  test('the first short string field, trimmed and cut at 200 characters', () => {
    expect(subjectOf({ title: '  Fix the build  ' })).toBe('Fix the build')
    expect(subjectOf({ workspaceName: 'Web' })).toBe('Web')
    expect(subjectOf({ title: '', name: 'CI' })).toBe('CI')
    expect(subjectOf({ title: 'x'.repeat(500) })!.length).toBe(200)
    expect(subjectOf({ count: 3 })).toBeNull()
    expect(subjectOf(null)).toBeNull()
    // Markup is kept as text; React and the Notification API never read it as HTML
    expect(subjectOf({ title: '<img src=x onerror=alert(1)>' })).toBe('<img src=x onerror=alert(1)>')
  })
})

const WORDS = lineWords((key, values) => (en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name])), 'en')

describe('referenceOf', () => {
  test('the key of the thing, with its project where the key does not say it', () => {
    expect(referenceOf({ projectKey: 'PAY', itemKey: 'PAY-12', actorName: 'Olivia' })).toBe('PAY-12')
    expect(referenceOf({ projectKey: 'PAY', pointKey: 'OP-3' })).toBe('PAY · OP-3')
    expect(referenceOf({ projectKey: 'PAY', requestKey: 'RQ-1', otherProject: 'Shop' })).toBe('PAY · RQ-1')
  })

  test('the document of a spec, called what its page is called; nothing where the payload names none', () => {
    const name = (payload: Record<string, unknown>) => referenceOf({ projectKey: 'PAY', specSlug: 'refund-reasons', ...payload }, WORDS.document)
    expect(['requirements', 'bugfix', 'design', 'tasks'].map((documentKind) => name({ documentKind }))).toEqual(['Requirements', 'Bugfix', 'Design', 'Tasks'].map((it) => `PAY · refund-reasons · ${it}`))
    expect(name({ documentKind: 'tasks', stepName: 'Security' })).toBe('PAY · refund-reasons · Tasks · Security')
    // a document of the project itself: what it is, and which; two features of a project have the same kind
    const own = (documentKind: string) => name({ documentKind, specSlug: null, docName: 'billing-orders' })
    expect(['feature', 'system_design', 'product', 'steering', 'skill'].map(own)).toEqual(['Feature', 'System design document', 'Product document', 'Steering document', 'Skill'].map((it) => `PAY · ${it} · billing-orders`))
    expect(name({ documentKind: 'contract', fileName: 'orders.yaml' })).toBe('PAY · refund-reasons · orders.yaml')
    // a kind of a later version, also one that an object of JavaScript knows
    expect(['risk', 'constructor'].map((documentKind) => name({ documentKind }))).toEqual(['PAY · refund-reasons · risk.md', 'PAY · refund-reasons · constructor.md'])
    expect(referenceOf({ projectKey: 'PAY', specSlug: 'refund-reasons', documentKind: 'design', fileName: 'design.md' })).toBe('PAY · refund-reasons · design.md')
    expect(referenceOf({ projectKey: 'PAY', specSlug: 'refund-reasons' })).toBe('PAY · refund-reasons')
    // #1138: the items about a phase and a comment carry the kind of the document, not its file's name
    expect(referenceOf({ projectKey: 'PAY', specSlug: 'refund-reasons', documentKind: 'requirements' })).toBe('PAY · refund-reasons · requirements.md')
    expect(referenceOf({ projectKey: 'PAY', specSlug: 'refund-reasons', documentKind: 'tasks', stepName: 'Security' })).toBe('PAY · refund-reasons · tasks.md · Security')
    expect(referenceOf({ projectKey: 'PAY', specSlug: null, documentKind: 'knowledge' })).toBeNull()
    for (const payload of [null, 'x', {}, { projectKey: 'PAY' }, { itemKey: 7 }]) expect(referenceOf(payload)).toBeNull()
  })

  test('with the name that the thing has now', () => {
    const line = (payload: Record<string, unknown>, name?: string) => linesOf({ type: 'specs.work_item.assigned', payload: { projectKey: 'PAY', ...payload }, name }, WORDS).subject
    expect(line({ itemKey: 'PAY-12' }, 'Refund in two steps')).toBe('PAY-12 · Refund in two steps')
    expect(line({ pointKey: 'OP-3' }, 'Who may refund?')).toBe('PAY · OP-3 · Who may refund?')
    // of a spec it stands in place of its short name
    expect(line({ specSlug: 'refund-reasons', documentKind: 'requirements' }, 'Reasons for a refund')).toBe(`PAY · Reasons for a refund · ${WORDS.document('requirements')}`)
    // several at once: the first, and how many more
    expect(line({ itemKey: 'PAY-12', more: 13 }, 'Refund in two steps')).toBe('PAY-12 · Refund in two steps and 13 more')
    for (const more of [0, -1, 1.5, '3', null]) expect(line({ itemKey: 'PAY-12', more })).toBe('PAY-12')
    // a server of before, a deleted thing, or somebody who sees a part of the project
    expect(line({ itemKey: 'PAY-12' })).toBe('PAY-12')
  })
})

describe('linesOf', () => {
  const said = (type: string, payload: unknown) => {
    const { subject, detail } = linesOf({ type, payload }, WORDS)
    return [subject, detail?.key.replace('web.notifications.', '') ?? null, detail?.values ?? null]
  }

  test('every type says what it is about, except the ones about the space itself, which the row names', () => {
    const alone = ['customer_key.locked', 'guest.questions', 'invitation.received', 'guest.invitation_received', 'join_request.accepted', 'role_request.accepted', 'org.deletion_scheduled', 'org.suspended', 'privacy.breach_notice', 'setup.step_ending', 'setup.step_received']
    const silent = NOTIFICATION_TYPES_PUBLIC.map(info => info.type).filter(type => !FOR_OTHERS.has(type) || type === 'studio.given.waits').filter(type => {
      const { subject, detail } = linesOf({ type, payload: SAMPLE_PAYLOADS[type] }, WORDS)
      return !subject && !detail
    })
    expect(silent.sort()).toEqual(alone.sort())
  })

  test('two questions in one document are told apart by their words', () => {
    const line = (comment?: string) => linesOf({ type: 'specs.comment.replied', payload: SAMPLE_PAYLOADS['specs.comment.replied'], name: 'Dark mode', comment }, WORDS)
    expect(line('Why 15 minutes?').detail).toEqual({ key: 'web.notifications.inbox.comment', values: { text: 'Why 15 minutes?' } })
    expect(line('Why 15 minutes?').subject).toBe(line().subject)
    // a question that was deleted, a guest, a server of before
    expect(line().detail).toBeNull()
    expect(en['web.notifications.inbox.comment']).toBe('“{{text}}”')
  })

  test('which limit of the plan is near, and how near', () => {
    expect(said('quota.warning', { limitKey: 'runner.seconds.monthly', threshold: '80', percent: 83 })).toEqual([null, 'inbox.quota.runner', { percent: 83 }])
    expect(said('quota.warning', { limitKey: 'ai.cost_estimate_microusd.monthly', threshold: '100', percent: 100 })).toEqual([null, 'inbox.quota.ai', { percent: 100 }])
    expect(said('quota.warning', { limitKey: 'toString', percent: 80 })).toEqual([null, null, null])
    for (const key of ['ai', 'runner', 'aiStops', 'runnerStops']) expect(en[`web.notifications.inbox.quota.${key}`]).toContain('{{percent}}%')
  })

  test('the last notice before the workspaces stop says when', () => {
    const [, key, values] = said('quota.warning', { limitKey: 'runner.seconds.monthly', threshold: 'grace', percent: 116, stopsAt: '2026-12-26T13:30:00.000Z' })
    expect(key).toBe('inbox.quota.runnerStops')
    expect(values).toEqual({ percent: 116, when: formatDateTime('2026-12-26T13:30:00.000Z', { locale: 'en' }) })
    expect((said('quota.warning', { limitKey: 'ai.cost_estimate_microusd.monthly', threshold: 'grace', percent: 111, stopsAt: '2026-12-26T13:30:00.000Z' }))[1]).toBe('inbox.quota.aiStops')
    for (const stopsAt of [null, 'soon', 5]) expect((said('quota.warning', { limitKey: 'runner.seconds.monthly', threshold: '100', percent: 100, stopsAt }))[1]).toBe('inbox.quota.runner')
    for (const k of ['ai', 'runner']) expect(en[`web.notifications.inbox.quota.${k}Stops`]).toContain('{{when}}')
  })

  test('QAL-1: an automation that nobody watches says what it needs', () => {
    const of = (type: string, rest: Record<string, unknown>) => said(type, { projectKey: 'PAY', automationName: 'Nightly check', runId: 'x', ...rest })
    const date = formatDate('2027-01-01T00:00:00Z', { timeZone: 'UTC', locale: 'en' })
    expect(of('automations.run_waits', { kind: 'first', count: 2, date: '2027-01-05' })).toEqual(['Nightly check', 'inbox.automationWaits', { count: 2 }])
    expect(of('automations.run_waits', { kind: 'last_day', count: 2, date: '2027-01-01' })).toEqual(['Nightly check', 'inbox.automationLastDay', { date }])
    expect(of('automations.needs_look', { reason: 'failed', date: null })).toEqual(['Nightly check', 'inbox.automationFailed', {}])
    expect(of('automations.needs_look', { reason: 'month_limit', date: '2027-01-01' })).toEqual(['Nightly check', 'inbox.automationMonthLimit', { date }])
    expect(of('automations.needs_look', { reason: 'day_limit', date: '2027-01-01' })).toEqual(['Nightly check', 'inbox.automationDayLimit', { date }])
    for (const reason of AUTOMATION_PAUSED_REASONS) {
      expect(of('automations.paused', { reason })).toEqual(['Nightly check', `inbox.automationPaused.${reason}`, {}])
      expect(en[`web.notifications.inbox.automationPaused.${reason}`]).toBeString()
    }
    expect(of('automations.paused', { reason: 'other' })).toEqual(['Nightly check', null, null])
    // what a newer server says, or a date that is none, is left out and never shown as it came
    for (const rest of [{ reason: 'other', date: '2027-01-01' }, { reason: 'month_limit', date: 'soon' }, { reason: 'day_limit' }]) expect(of('automations.needs_look', rest)).toEqual(['Nightly check', null, null])
    for (const rest of [{ kind: 'last_day', count: 1 }, { kind: 'first', count: '2' }]) expect(of('automations.run_waits', rest)).toEqual(['Nightly check', null, null])
  })

  test('an item says which thing it is about', () => {
    expect(said('specs.work_item.assigned', { projectKey: 'PAY', itemKey: 'PAY-12' })).toEqual(['PAY-12', null, null])
    expect(said('specs.phase.approved', { title: 'Refund reasons', projectKey: 'PAY', specSlug: 'refund-reasons' })).toEqual(['Refund reasons', null, null])
    expect(said('automations.paused', { projectKey: 'PAY', automationName: 'Nightly check' })).toEqual(['Nightly check', null, null])
    expect(said('specs.closing.due', { projectKey: 'PAY', runId: 'x' })).toEqual(['PAY', null, null])
    expect(said('org.suspended', {})).toEqual([null, null, null])
  })

  test('an item about a number of things says how many, and about a person who', () => {
    expect(said('handover.passed_on', { projectKey: 'PAY', personName: 'Kim', count: 3, kind: 'passed', actorName: null })).toEqual([null, 'email.handover.passed.subject', { count: 3, actorName: 'somebody' }])
    const no = { projectKey: null, personName: 'Kim', count: 1, kind: 'declined', actorName: 'Alex' }
    expect(said('handover.passed_on', { ...no, connectionName: 'fabrikam' })).toEqual([null, 'email.handover.declined.subjectOf', { connectionName: 'fabrikam', actorName: 'Alex' }])
    expect(said('handover.passed_on', no)).toEqual([null, 'email.handover.declined.subject', { count: 1, actorName: 'Alex' }])
    expect(said('handover.left', { projectKey: null, personName: 'Kim', count: 2 })).toEqual([null, 'email.handover.left.subject', { count: 2, name: 'Kim' }])
    expect(said('guest.access_ending', { projectKey: 'PAY', guestName: null, domain: 'auditor.test', endsOn: '2027-01-07', days: 14 })).toEqual(['auditor.test', 'email.guest.access_ending.subject', { name: 'auditor.test', projectKey: 'PAY', date: 'Jan 7, 2027' }])
    expect(said('setup.handover_finished', { step: 'sign_in', personName: 'Kim', hasNote: true })).toEqual([null, 'inbox.stepDone.sign_in', { name: 'Kim' }])
    expect(said('setup.handover_ending', { step: 'git', personName: 'Kim', opened: true, expiresAt: '2027-01-15T10:00:00.000Z' })).toEqual([null, 'inbox.stepEnds.git', { name: 'Kim', date: 'Jan 15, 2027' }])
    expect(said('member.access_ending', { memberName: 'Eli', endsOn: '2027-01-15' })).toEqual(['Eli', 'inbox.lastDay', { date: 'Jan 15, 2027' }])
    // END-5: what it is and its day, for each kind that the service knows
    for (const kind of ['sign_in', 'secret', 'own_secret', 'publishing', 'tracker', 'outside_agent']) {
      for (const over of [false, true]) expect(said('ending.near', { kind, id: 'x', name: 'Microsoft', lastDay: '2027-01-15', over })).toEqual(['Microsoft', `email.ending.near.${kind}.${over ? 'over' : 'ends'}`, { name: 'Microsoft', date: 'Jan 15, 2027' }])
    }
    expect(said('ending.near', { kind: 'something_new', id: 'x', name: 'Microsoft', lastDay: '2027-01-15', over: false })[1]).toBeNull()
    expect(said('specs.document.shared', { title: 'Returns on one page', role: null, actorName: 'Alex' })).toEqual(['Returns on one page', 'email.specs.document.shared.subject_untitled', { actorName: 'Alex' }])
    const added = { projectId: 'p1', projectKey: 'PAY', projectName: 'Payments', role: 'editor' }
    expect(said('specs.member.added', { ...added, actorName: 'Alex' })).toEqual([null, 'email.specs.member.added.subject', { name: 'Payments', actorName: 'Alex' }])
    expect(said('specs.programme.joined', { projectId: 'p1', projectKey: 'PAY', programmeId: 'g1', programme: 'Tax 2027' })).toEqual(['Tax 2027', 'email.specs.programme.joined.subject', { projectKey: 'PAY' }])
    expect(said('specs.standards.exception_decided', { projectKey: 'PAY', ruleNumber: '2.1', until: '2027-01-15', decision: 'approved' })).toEqual([null, 'email.specs.standards.exception_approved.subject', { ruleNumber: '2.1', projectKey: 'PAY', until: 'Jan 15, 2027' }])
  })

  test('FDB-3: a theme that is live says to how many people a message waits; one that came back says both versions', () => {
    const theme = { projectId: 'p', projectKey: 'PAY', themeKey: 'THM-3' }
    expect(said('specs.theme_live.ready', { ...theme, people: 6, byItself: false })).toEqual(['PAY · THM-3', 'inbox.themeLive.waits', { count: 6 }])
    expect(said('specs.theme_live.ready', { ...theme, people: 6, byItself: true })).toEqual(['PAY · THM-3', 'inbox.themeLive.byItself', { count: 6 }])
    expect(said('specs.theme_live.ready', { ...theme, people: 0, byItself: false })).toEqual(['PAY · THM-3', null, null])
    expect(said('specs.theme_live.back', { ...theme, version: '4.13', fixedIn: '4.12' })).toEqual(['PAY · THM-3', 'inbox.themeBack.versions', { version: '4.13', fixedIn: '4.12' }])
    expect(said('specs.theme_live.back', { ...theme, version: '4.13', fixedIn: null })).toEqual(['PAY · THM-3', 'inbox.themeBack.version', { version: '4.13' }])
    expect(said('specs.theme_live.back', { ...theme, version: null, fixedIn: '4.12' })).toEqual(['PAY · THM-3', null, null])
    expect(said('specs.feedback.live', { ...theme, subject: 'Fixed: the basket is empty' })).toEqual(['Fixed: the basket is empty', null, null])
  })

  test('a Git connection says at which host it is, and when its sign-in ends', () => {
    const connection = { installationId: 'x', host: 'bitbucket.org', label: 'fabrikam' }
    expect(said('git.token_expiring', { ...connection, expiresAt: '2027-01-04T00:00:00.000Z' })).toEqual(['fabrikam · bitbucket.org', 'inbox.signInEnds', { date: 'Jan 4, 2027' }])
    expect(said('git.token_invalid', { ...connection, host: 'dev.azure.com', expiresAt: null })).toEqual(['fabrikam · dev.azure.com', null, null])
    expect(said('git.token_invalid', { ...connection, label: 'git.acme.test:8443', host: 'git.acme.test:8443' })).toEqual(['git.acme.test:8443', null, null])
  })

  test('no answer at the time of a schedule names the source that was away, where it is known', () => {
    const detail = (payload: Record<string, unknown>) => linesOf({ type: 'data.answer_missing', payload }, WORDS).detail
    expect(detail({ title: 'Turnover', why: 'later', source: 'ERP' })).toEqual({ key: 'web.notifications.inbox.dataMissing.laterOf', values: { source: 'ERP' } })
    expect(detail({ title: 'Turnover', why: 'left_out', source: 'ERP' })).toEqual({ key: 'web.notifications.inbox.dataMissing.leftOutOf', values: { source: 'ERP' } })
    for (const source of [undefined, null, '', 7]) expect(detail({ title: 'Turnover', why: 'later', source })).toEqual({ key: 'web.notifications.inbox.dataMissing.later', values: {} })
    expect(detail({ title: '', why: 'no_right', source: 'ERP' })).toEqual({ key: 'web.notifications.inbox.dataMissing.noRight', values: {} })
    expect(detail({ title: 'Turnover', why: 'toString', source: 'ERP' })).toBeNull()
  })

  test('an AI connection that stopped says its name and what the provider said', () => {
    const connection = { connectionId: 'x', name: 'Our Claude' }
    const words = (stop: string) => linesOf({ type: 'ai.connection_failing', payload: { ...connection, stop } }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject) => subject })
    expect(AI_CONNECTION_STOP_REASONS.map((stop) => words(stop).detail?.key)).toEqual(['web.settings.ai.lastErrorInvalidApiKey', 'web.settings.ai.lastErrorBilling', 'web.settings.ai.lastErrorInvalidModel', 'web.settings.ai.lastErrorDataPolicy'])
    for (const stop of AI_CONNECTION_STOP_REASONS) {
      expect(words(stop).subject).toBe('Our Claude')
      expect(Object.hasOwn(en, words(stop).detail!.key)).toBe(true)
    }
    // a reason of a newer server
    expect(words('moon')).toEqual({ subject: 'Our Claude', detail: null })
  })

  test('a shared sign-in of the browser that needs a person says where, and why', () => {
    const at = { signInId: 'x', name: 'staging.shop.test', environment: 'staging' }
    const words = (why: string) => linesOf({ type: 'browser.sign_in_stopped', payload: { ...at, why } }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject) => subject })
    expect(new Set(BROWSER_SIGN_IN_STOPS.map((why) => words(why).detail?.key)).size).toBe(5)
    for (const why of BROWSER_SIGN_IN_STOPS) {
      expect(words(why).subject).toBe('staging.shop.test')
      expect(Object.hasOwn(en, words(why).detail!.key)).toBe(true)
    }
    expect(words('moon')).toEqual({ subject: 'staging.shop.test', detail: null })
  })

  test('what changed in the company map names the entry, what became of it, and where the reader uses it (CMP-7)', () => {
    const payload = { kind: 'number', id: 'turnover', title: 'Turnover', more: 0, places: ['Weekly turnover', 'Board numbers'], morePlaces: 0, since: null, at: '2026-12-23T14:05:00.000Z' }
    const words = (over: Record<string, unknown>) => linesOf({ type: 'company_map.changed', payload: { ...payload, ...over } }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject, more) => `${subject} +${more}` })
    const all = COMPANY_MAP_BECAME.map((became) => words({ became }))
    expect(new Set(all.map(({ detail }) => detail?.key)).size).toBe(COMPANY_MAP_BECAME.length)
    for (const { subject, detail } of all) {
      expect([subject, detail!.values]).toEqual(['Turnover', { places: 'Weekly turnover, Board numbers' }])
      expect(en[detail!.key]).toContain('{{places}}')
    }
    expect(words({ became: 'changed', more: 2, morePlaces: 3 })).toEqual({ subject: 'Turnover +2', detail: { key: 'web.notifications.inbox.mapChanged.changed', values: { places: 'Weekly turnover, Board numbers, +3' } } })
    // of a newer server, or without its places
    for (const over of [{ became: 'moved' }, { became: 'changed', places: undefined }]) expect(words(over)).toEqual({ subject: 'Turnover', detail: null })
  })

  test('a note beside the company map: who asks, and which of the two is right (CMP-6)', () => {
    const words = (type: string, payload: Record<string, unknown>) => linesOf({ type, payload: { word: 'active customer', ...payload } }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject, more) => `${subject} +${more}` })
    expect(words('company_map.note_asked', { actorName: 'Olivia Owner', entry: null })).toEqual({ subject: 'active customer', detail: { key: 'web.notifications.inbox.mapNoteAsked', values: { actorName: 'Olivia Owner' } } })
    expect(words('company_map.note_asked', { actorName: null }).detail!.values).toEqual({ actorName: 'Somebody' })
    const keys = COMPANY_NOTE_CHOICES.map((right) => words('company_map.note_decided', { right }).detail!.key)
    expect(new Set(keys).size).toBe(3)
    for (const key of keys) expect(en[key]).toBeString()
    expect(words('company_map.note_decided', { right: 'neither' })).toEqual({ subject: 'active customer', detail: null })
  })

  test('PRV-2: what answers worse is told with how many questions there are, and without their words', () => {
    const words = (payload: Record<string, unknown>) => linesOf({ type: 'company_map.worse', payload }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject, more) => `${subject} +${more}` }).detail
    expect(words({ what: 'version', worse: 2 })).toEqual({ key: 'web.notifications.inbox.companyMap.worseVersion', values: { count: 2 } })
    expect(words({ what: 'model', worse: 1 })).toEqual({ key: 'web.notifications.inbox.companyMap.worseModel', values: { count: 1 } })
    for (const not of [{}, { what: 'another', worse: 1 }, { what: 'version', worse: '2' }]) expect(words(not)).toBeNull()
  })

  test('USE-6: a watched number is told with its value only to whoever may ask for it', () => {
    const words = (type: string, payload: Record<string, unknown>) => linesOf({ type, payload }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject) => subject })
    const number = { title: 'Delivered on time', by: null, is: 'under', value: '93.1', limit: '95', before: '95.6', unit: '%' }
    expect(words('company_map.number_told', number)).toMatchObject({ subject: 'Delivered on time', detail: { key: 'web.notifications.inbox.numberTold.under', values: { value: '93.1%', limit: '95%' } } })
    expect(words('company_map.number_told', { ...number, value: '94.996' }).detail!.values.value).toBe('94.996%')
    for (const [is, key] of [['over', 'over'], ['changes', 'changes'], ['no_value', 'noValue']] as const) expect(words('company_map.number_told', { ...number, is }).detail!.key).toBe(`web.notifications.inbox.numberTold.${key}`)
    const closed = words('company_map.number_told', { ...number, title: null, value: null, limit: null, before: null, unit: null, by: 'Olivia Owner' })
    expect(closed).toMatchObject({ detail: { key: 'web.notifications.inbox.numberTold.closed', values: { name: 'Olivia Owner' } } })
    for (const is of ['constructor', 3, undefined]) expect(words('company_map.number_told', { ...number, is }).detail).toBeNull()
    for (const why of ['no_right', 'not_there', 'meaning', 'own_rows', 'no_answer']) expect(en[words('company_map.watch_stopped', { title: null, why }).detail!.key]).toBeString()
    for (const why of ['constructor', 3, undefined]) expect(words('company_map.watch_stopped', { why }).detail).toBeNull()
  })

  test('DRF-5: what became of an answer that somebody called wrong is told without a word of theirs', () => {
    const words = (type: string, payload: Record<string, unknown>) => linesOf({ type, payload: { wrongId: 'x', ...payload } }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject) => subject })
    for (const [type, what, key] of [['found', 'found', 'wrongFound'], ['found', 'unsure', 'wrongUnsure'], ['answered', 'better', 'wrongBetter'], ['answered', 'right', 'wrongRight'], ['answered', 'refused', 'wrongRefused']] as const) expect(words(`company_map.wrong_${type}`, { what })).toEqual({ subject: null, detail: { key: `web.notifications.inbox.companyMap.${key}`, values: {} } })
    for (const what of ['constructor', 'else', 3, undefined]) expect(words('company_map.wrong_found', { what }).detail).toBeNull()
  })

  test('the notice about the company map is listed only where there is one', () => {
    const listed = (companyMap?: boolean) => typesListedFor(NOTIFICATION_TYPES_PUBLIC, { companyMap }).filter(({ type }) => type.startsWith('company_map.')).length
    expect([listed(), listed(true), listed(false)]).toEqual([10, 10, 0])
    expect(typesListedFor(NOTIFICATION_TYPES_PUBLIC, { companyMap: false })).toHaveLength(NOTIFICATION_TYPES_PUBLIC.length - FOR_OTHERS.size - 10)
  })

  test('what is said of a plugin names it, and what is wrong', () => {
    const words = (type: string, payload: Record<string, unknown>) => linesOf({ type, payload: { name: 'ticket-helper', ...payload } }, { somebody: 'Somebody', locale: 'en', document: () => null, andMore: (subject) => subject })
    const all = [
      ...[{ version: '1.2.0', more: 0 }, { version: null, more: 0 }, { version: '1.2.0', more: 1 }].map((payload) => words('plugins.version.waits', { ...payload, marketplace: null })),
      ...(['not_read', 'gone', 'refused'] as const).map((problem) => words('plugins.place.problem', { isMarketplace: false, problem })),
      ...PLUGIN_TROUBLES.map((what) => words('plugins.trouble', { what, workspaceId: 'x', workspace: 'shop' })),
    ]
    expect(new Set(all.map(({ detail }) => detail?.key)).size).toBe(9)
    for (const { subject, detail } of all) {
      expect(subject).toBe('ticket-helper')
      expect(Object.hasOwn(en, detail!.key) || Object.hasOwn(en, `${detail!.key}_other`)).toBe(true)
    }
    expect(words('plugins.trouble', { what: 'moon', workspace: 'shop' })).toEqual({ subject: 'ticket-helper', detail: null })
  })

  test('a payload without its number, or from a newer server, shows the project', () => {
    expect(said('handover.passed_on', { projectKey: 'PAY', kind: 'constructor', count: 2 })).toEqual(['PAY', null, null])
    expect(said('specs.rule_checks.sent', { projectKey: 'PAY' })).toEqual(['PAY', null, null])
  })

  test('every detail is a sentence of en.json that has all its values, and one that every page loads first', () => {
    // the bell shows them on every page: a key that the code does not name in full is in none of its strings
    const shell = splitMessages(en, [readFileSync(join(import.meta.dir, '../catalogue.ts'), 'utf8')]).shell
    const payload = { projectKey: 'PAY', projectName: 'Payments', count: 2, documents: 2, guests: 2, fixes: 2, fresh: 2, folders: 2, days: 5, kind: 'passed', endsOn: '2027-01-07', until: '2027-01-07', expiresAt: '2027-01-07T00:00:00.000Z', ruleNumber: '1', guestName: 'Ada', personName: 'Kim', actorName: 'Olivia', inviterName: 'Olivia', memberName: 'Eli' }
    let checked = 0
    for (const { type } of NOTIFICATION_TYPES_PUBLIC) {
      const { detail } = linesOf({ type, payload }, WORDS)
      if (!detail || type.startsWith('specs.recovery_run.')) continue
      const texts = [detail.key, `${detail.key}_one`, `${detail.key}_other`].flatMap(key => en[key] ?? [])
      expect(texts.length, detail.key).toBeGreaterThan(0)
      expect([detail.key, `${detail.key}_one`, `${detail.key}_other`].filter(key => en[key] && !shell[key])).toEqual([])
      for (const [, name] of texts.join(' ').matchAll(/\{\{\s*([\w.]+)/g)) expect(Object.keys(detail.values), detail.key).toContain(name!)
      checked++
    }
    expect(checked).toBeGreaterThan(20)
  })
})

describe('detailOf (SGN-8)', () => {
  const words = WORDS
  const said = (type: string, payload: unknown) => detailOf({ type, payload }, words)

  test('a finding of an agent (EVA-8): which project and agent, what was given until when, and how many the message of the day is about', () => {
    for (const type of ['studio.finding.critical', 'studio.finding.back']) {
      expect(said(type, { name: 'Refunds', agent: 'Help desk' })).toEqual({ key: 'web.notifications.inbox.finding.news', values: { name: 'Refunds', agent: 'Help desk' } })
      expect(said(type, { name: 'Refunds', agent: null })!.key).toBe('web.notifications.inbox.finding.newsOfSeveral')
      expect(said(type, {})).toBeNull()
    }
    expect(said('studio.finding.given', { name: 'Refunds', actorName: 'Olivia', until: '2027-01-15' })).toMatchObject({ key: 'web.notifications.inbox.finding.givenUntil', values: { name: 'Refunds', actorName: 'Olivia' } })
    expect(said('studio.finding.given', { name: 'Refunds', actorName: null, until: null })!.key).toBe('web.notifications.email.studio.finding.given.subject')
    expect(said('studio.findings.digest', { every: 'day', agents: [{ open: 3 }, { open: 4 }], moreOpen: 5 })).toEqual({ key: 'web.notifications.email.studio.findings.digest.subject.day', values: { count: 12 } })
    expect(said('studio.findings.digest', { every: 'week', agents: [], moreOpen: 0 })!.key).toBe('web.notifications.email.studio.findings.digest.subject.week')
    for (const payload of [{}, { agents: 5, moreOpen: 1 }, { agents: [] }]) expect(said('studio.findings.digest', payload)).toBeNull()
  })

  test('why a request came: the person is its deputy', () => {
    expect(said('specs.review.requested', { title: 'Payments', standsInFor: ' Kim ' })).toEqual({ key: 'web.notifications.inbox.standsInFor', values: { name: 'Kim' } })
    expect(said('specs.open_point.due', { standsInFor: null })!.values).toEqual({ name: 'somebody' })
    expect(said('specs.open_point.look_again', { standsInFor: 'Kim' })!.values).toEqual({ name: 'Kim' })
    for (const payload of [null, 'x', {}, { title: 'Payments' }]) expect(said('specs.review.requested', payload)).toBeNull()
  })

  test('what a deputy did for the person', () => {
    for (const act of ['approved', 'sent_back', 'reopened']) {
      const detail = said('specs.phase.done_for_you', { act, actorName: ' Dana ' })!
      expect([detail.values, Object.hasOwn(en, detail.key)]).toEqual([{ actorName: 'Dana' }, true])
    }
    expect(said('specs.phase.done_for_you', { act: 'approved', actorName: null })!.values).toEqual({ actorName: 'somebody' })
    // a newer server's word, and nothing to say
    for (const payload of [null, {}, { act: 'signed' }, { act: 'toString' }, { act: 1 }]) expect(said('specs.phase.done_for_you', payload)).toBeNull()
    for (const type of ['specs.change_request.decided', 'specs.change_request.done_for_you']) {
      for (const decision of ['accepted', 'refused', 'postponed']) {
        const detail = said(type, { requestKey: 'CR-3', decision, actorName: 'Dana' })!
        expect([detail.values, Object.hasOwn(en, detail.key), detail.key.includes('for_you')]).toEqual([{ requestKey: 'CR-3', actorName: 'Dana' }, true, type.endsWith('for_you')])
      }
      for (const payload of [null, { decision: 'accepted' }, { requestKey: 'CR-3', decision: 'toString' }, { requestKey: 'CR-3' }]) expect(said(type, payload)).toBeNull()
    }
  })

  test('what became of a suggestion, an open point and a request between projects: the title alone does not say it', () => {
    const sentence = (type: string, payload: Record<string, unknown>) => {
      const detail = said(type, payload)
      if (!detail) return null
      const { count } = detail.values
      const text = en[detail.key] ?? en[`${detail.key}_${count === 1 ? 'one' : 'other'}`]!
      return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(detail.values[name]))
    }
    const decided = (more: object) => sentence('specs.suggestion.decided', { decision: 'accepted', count: 1, deciderName: 'Olivia', ...more })
    expect(decided({})).toBe('Olivia accepted your suggestion')
    expect(decided({ decision: 'rejected' })).toBe('Olivia rejected your suggestion')
    expect(decided({ count: 3, deciderName: null })).toBe('somebody accepted 3 of your suggestions')
    expect(decided({ decision: 'rejected', hasReason: true })).toBe('Olivia rejected your suggestion and said why')
    expect([1, 2].map((count) => decided({ decision: 'overtaken', count }))).toEqual([
      'Olivia accepted another change of the same text, so your suggestion no longer applies',
      'Olivia accepted another change of the same text, so 2 of your suggestions no longer apply',
    ])
    expect(decided({ decision: 'later' })).toBeNull()
    expect(sentence('specs.suggestion.proposed', { reason: 'proposed', source: 'agent' })).toBeNull()
    expect(sentence('specs.suggestion.proposed', { reason: 'paused', source: 'agent' })).toContain('200')

    const settled = (outcome: string) => sentence('specs.open_point.decided', { projectKey: 'PAY', pointKey: 'OP-3', actorName: 'Olivia', outcome })
    expect(['decided', 'confirmed', 'wrong', 'dismissed'].map(settled)).toEqual(['Olivia decided OP-3', 'Olivia confirmed OP-3', 'OP-3 was wrong', 'Olivia dismissed OP-3'])
    expect(settled('toString')).toBeNull()

    const request = { projectKey: 'PAY', requestKey: 'REQ-4', neededBy: '2027-01-05', date: '2027-01-08' }
    expect(sentence('specs.project_request.received', request)).toBe('REQ-4: something is needed by Jan 5, 2027')
    expect(sentence('specs.project_request.changed', { ...request, kind: 'withdrawn' })).toBe('REQ-4: the request is withdrawn')
    expect(sentence('specs.project_request.answered', { ...request, kind: 'accepted' })).toBe('REQ-4: accepted for Jan 8, 2027')
    expect(sentence('specs.project_request.answered', { ...request, kind: 'refused', date: null })).toBe('REQ-4: refused')
    expect(sentence('specs.project_request.warning', { ...request, kind: 'late' })).toBe('REQ-4: promised for Jan 8, 2027, needed by Jan 5, 2027')
    for (const kind of ['edited', 'asking_canceled', 'done', 'moved', 'reopened', 'unanswered', 'item_canceled']) expect(sentence('specs.project_request.warning', { ...request, kind })).toStartWith('REQ-4: ')
    // a day that is not known is not left out of a sentence that names it
    expect(sentence('specs.project_request.warning', { ...request, kind: 'moved', date: null })).toBeNull()
  })

  test('the title of a notice about several items says so', () => {
    for (const type of ['specs.work_item.assigned', 'specs.work_item.unassigned', 'specs.work_item.blocked']) {
      expect(en[titleKeyOf(type, { more: 1 })]).toStartWith('Work items ')
      expect(titleKeyOf(type, { more: 0 })).toBe(titleKeyOf(type))
    }
    expect(en[titleKeyOf('specs.test_case.assigned', { more: 3 })]).toBe('Test cases assigned to you')
    expect(en[titleKeyOf('specs.work_item.taken_back', { more: 3 })]).toBe('Changes of work items taken back')
    expect(titleKeyOf('specs.test_bug.assigned', { more: 3 })).toBe(titleKeyOf('specs.test_bug.assigned'))
  })

  test('a change that was taken back: which pull request did it, and whether the item still says Done', () => {
    const given = (payload: Record<string, unknown>) => said('specs.work_item.taken_back', payload)
    expect(given({ pullRequest: 'acme/shop#43', isStillDone: false })).toEqual({ key: 'web.notifications.inbox.itemTakenBack', values: { pullRequest: 'acme/shop#43' } })
    expect(given({ pullRequest: 'acme/shop#43', isStillDone: true })!.key).toBe('web.notifications.inbox.itemTakenBackStillDone')
    // of several: "The work item" would be one of them
    expect(given({ pullRequest: 'acme/shop#43', isStillDone: false, more: 2 })!.key).toBe('web.notifications.inbox.itemsTakenBack')
    expect(given({ pullRequest: 'acme/shop#43', isStillDone: true, more: 2 })!.key).toBe('web.notifications.inbox.itemsTakenBackStillDone')
    for (const payload of [{}, { pullRequest: 7 }, { isStillDone: true }]) expect(given(payload)).toBeNull()
  })

  test.each(['specs.work_item.unassigned', 'specs.open_point.unassigned', 'specs.test_bug.unassigned'])("%s: what is no longer the person's, and who has it now", (type) => {
    const given = (payload: Record<string, unknown>) => said(type, { actorName: 'Olivia', ...payload })
    expect(given({ to: 'somebody', toName: 'Mia' })).toEqual({ key: 'web.notifications.inbox.itemGiven', values: { actorName: 'Olivia', name: 'Mia' } })
    expect(given({ to: 'somebody', toName: null })!.values.name).toBe('somebody')
    expect(given({ to: 'nobody' })).toEqual({ key: 'web.notifications.inbox.itemOfNobody', values: { actorName: 'Olivia' } })
    expect(given({ to: 'somebody', toName: 'Mia', more: 2 })!.key).toBe('web.notifications.inbox.itemsGiven')
    expect(given({ to: 'nobody', more: 2 })!.key).toBe('web.notifications.inbox.itemsOfNobody')
    expect(given({ more: 2 })!.key).toBe('web.notifications.inbox.itemsTaken')
    // also one of before today, which said nothing more
    expect(given({})).toEqual({ key: 'web.notifications.inbox.itemTaken', values: { actorName: 'Olivia' } })
  })

  test('what became of a deputy, with the other person and the days as they are written', () => {
    const payload = { kind: 'set', you: 'deputy', personName: 'Kim', deputyName: 'Dana', actorName: 'Olivia', from: '2027-01-05', until: '2027-01-25' }
    expect(said('specs.deputy.changed', payload)).toEqual({ key: 'web.notifications.email.specs.deputy.deputy.set.subject', values: { name: 'Kim', from: 'Jan 5, 2027', until: 'Jan 25, 2027' } })
    for (const you of ['deputy', 'person'] as const) {
      for (const kind of ['set', 'changed', 'ended', 'left']) {
        const detail = said('specs.deputy.changed', { ...payload, you, kind })!
        expect(detail.values.name).toBe(you === 'deputy' ? 'Kim' : 'Dana')
        expect(Object.hasOwn(en, detail.key)).toBe(true)
      }
    }
    // a newer server's words, or days that are none
    expect(said('specs.deputy.changed', { ...payload, kind: 'moved' })).toBeNull()
    expect(said('specs.deputy.changed', { ...payload, from: 'soon' })!.values.from).toBe('')
  })
})

describe('a difference waits (DFT-5): what the line under the bell counts', () => {
  const said = (payload: unknown) => detailOf({ type: 'specs.drift.differences_waiting', payload }, WORDS)
  const here = 'web.notifications.email.specs.drift.differences_waiting.subject'

  test('those of the project; with others elsewhere it says so, because this one took the place of the message that named them', () => {
    expect(said({ projectKey: 'NEX', differences: 2, number: null })).toMatchObject({ key: here, values: { count: 2, projectKey: 'NEX' } })
    expect(said({ projectKey: 'NEX', differences: 1, number: 7, elsewhere: 3 })).toMatchObject({ key: 'web.notifications.differencesElsewhere', values: { count: 1, projectKey: 'NEX', elsewhere: 3 } })
    for (const elsewhere of [0, null, '3']) expect(said({ projectKey: 'NEX', differences: 1, elsewhere })!.key).toBe(here)
    for (const payload of [null, {}, { projectKey: 'NEX', elsewhere: 3 }]) expect(said(payload)).toBeNull()
  })
})

describe("a version of a skill in the organisation's library (#1308)", () => {
  test('the skill, and who did what with which version', () => {
    const said = (type: string, more: object = {}) => {
      const { subject, detail } = linesOf({ type: `skills.version.${type}`, payload: { skillId: 's', name: 'release-notes', version: 3, actorName: 'Ada', ...more } }, { ...WORDS, somebody: 'Somebody' })
      return [subject, detail && (en as Record<string, string>)[detail.key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(detail.values[name]))]
    }
    expect(said('waits')).toEqual(['release-notes', 'Ada published version 3. It waits for a review.'])
    expect(said('decided', { decision: 'approved' })).toEqual(['release-notes', 'Ada approved version 3.'])
    expect(said('decided', { decision: 'rejected', actorName: null })).toEqual(['release-notes', 'Somebody rejected version 3.'])
    // a newer server's word, or no version: the skill alone
    expect(said('decided', { decision: 'moved' })).toEqual(['release-notes', null])
    expect(said('waits', { version: '3' })).toEqual(['release-notes', null])
  })
})

describe('somebody who let themselves into a project (ORG-1)', () => {
  test('the project, and who may do what in it now', () => {
    const lines = (more: object = {}) => linesOf({ type: 'studio.access.let_in', payload: { projectId: 'p', name: 'Refunds', actorName: 'Ada', may: 'look', ...more } }, { ...WORDS, somebody: 'Somebody' })
    const said = (more: object = {}) => {
      const { key, values } = lines(more).detail!
      return (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
    }
    expect(lines().subject).toBe('Refunds')
    const all = ['look', 'change', 'release', 'manage'].map(may => said({ may }))
    expect(new Set(all).size).toBe(4)
    for (const one of all) expect(one).toStartWith('Ada ')
    expect(said({ actorName: null })).toStartWith('Somebody ')
    // a newer server's word: the project alone
    expect(lines({ may: 'everything' })).toEqual({ subject: 'Refunds', detail: null })
  })
})

describe('a release of Studio (#1580)', () => {
  test('the project, and who did what with which version', () => {
    const payload = { projectId: 'p', releaseId: 'r', name: 'Refunds', version: '1.4.0', actorName: 'Ada' }
    const lines = (type: string, more: object = {}) => linesOf({ type: `studio.release.${type}`, payload: { ...payload, ...more } }, { ...WORDS, somebody: 'Somebody' })
    expect(lines('waits')).toEqual({ subject: 'Refunds', detail: { key: 'web.notifications.inbox.studioRelease.waits', values: { version: '1.4.0', actorName: 'Ada' } } })
    const said = (what: string, more: object = {}) => {
      const { key, values } = lines('decided', { what, ...more }).detail!
      return (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
    }
    expect(['approved', 'refused', 'signed', 'taken_back'].map(what => said(what))).toEqual(['Ada approved version 1.4.0.', 'Ada refused version 1.4.0.', 'Ada signed version 1.4.0.', 'Ada took version 1.4.0 back.'])
    expect(said('signed', { actorName: null })).toBe('Somebody signed version 1.4.0.')
    // a newer server's word, or no version: the project alone
    expect(lines('decided', { what: 'moved' })).toEqual({ subject: 'Refunds', detail: null })
    expect(lines('waits', { version: 7 })).toEqual({ subject: 'Refunds', detail: null })
  })
})

describe('a branch that somebody brings into another one (BLD-9)', () => {
  test('the project, and who did what with which branches', () => {
    const payload = { projectId: 'p', promotionId: 'r', name: 'Refunds', from: 'new-form', into: 'main', actorName: 'Ada' }
    const lines = (type: string, more: object = {}) => linesOf({ type: `studio.promotion.${type}`, payload: { ...payload, ...more } }, { ...WORDS, somebody: 'Somebody' })
    const said = (type: string, more: object = {}) => {
      const { key, values } = lines(type, more).detail!
      return (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
    }
    expect(lines('waits').subject).toBe('Refunds')
    expect(said('waits')).toBe('Ada wants to bring “new-form” into “main”.')
    expect(['yes', 'no', 'came_in', 'withdrawn', 'undone'].map(what => said('decided', { what }))).toEqual([
      'Ada said yes to “new-form” for “main”.', 'Ada said no to “new-form” for “main”.', 'Ada said yes, and “new-form” came into “main”.', 'Ada withdrew “new-form” for “main”.', 'Ada brought “new-form” back from “main”.',
    ])
    // nobody's name: it happened at the host
    expect(['came_in', 'closed', 'withdrawn'].map(what => said('decided', { what, actorName: null }))).toEqual([
      'Somebody merged the pull request, and “new-form” came into “main”.', 'The pull request ended, and “new-form” did not come into “main”.', 'Somebody withdrew “new-form” for “main”.',
    ])
    // a newer server's word, or no branch: the project alone
    expect(lines('decided', { what: 'moved' })).toEqual({ subject: 'Refunds', detail: null })
    expect(lines('waits', { into: 7 })).toEqual({ subject: 'Refunds', detail: null })
  })
})

describe('the email of things passed on (SGN-9)', () => {
  test('its button fits one thing as well as many', () => {
    expect(en['web.notifications.email.handover.passed.subject_one']).toContain('thing is with you')
    expect(en['web.notifications.email.handover.passed.action']).not.toMatch(/\b(them|it)\b/i)
  })
})

describe('detailOf (RPO-7.3)', () => {
  const said = (type: string, payload: unknown) => detailOf({ type: `specs.recovery_run.${type}`, payload }, { somebody: 'somebody', locale: 'en' })

  test('what a long recovery run has, or waits for', () => {
    expect(said('areas_ready', { areas: 1, documents: 3, questions: 2, name: 'src/billing' })).toEqual({ key: 'web.notifications.inbox.recoveryReady', values: { count: 3, questions: 2 } })
    expect(said('areas_ready', { areas: 1, documents: 6, questions: 0, name: 'Find a plant', way: 'tree' })).toEqual({ key: 'web.notifications.inbox.recoveryToRead', values: { count: 6 } })
    expect(said('budget_low', { spentUsd: 41.004, budgetUsd: 50 })).toEqual({ key: 'web.notifications.inbox.recoveryBudget', values: { spent: '$41.00', budget: '$50.00' } })
    expect(said('ended', { state: 'done', done: 4, failed: 0, documents: 2 })).toEqual({ key: 'web.notifications.inbox.recoveryEnded', values: { count: 2 } })
    // OLD-3: a run that checked rules; the documents come first, for they wait for more
    expect(said('ended', { state: 'done', done: 4, failed: 0, documents: 2, rules: { agree: 9, person: 3 } })).toEqual({ key: 'web.notifications.inbox.recoveryEnded', values: { count: 2 } })
    expect(said('ended', { kind: 'check', state: 'done', done: 0, failed: 0, documents: 0, rules: { agree: 9, person: 3 } })).toEqual({ key: 'web.notifications.inbox.recoveryRules', values: { count: 3 } })
    for (const rules of [{ agree: 9, person: 0 }, { agree: 9 }, null, 'x', undefined]) expect(said('ended', { state: 'done', done: 0, failed: 0, documents: 0, rules })).toBeNull()
    expect(said('ended', { state: 'done', done: 4, failed: 0, documents: 0 })).toBeNull()
    // WHL-5: what its report has to decide comes before the rest
    expect(said('ended', { projectKey: 'SHOP', state: 'done', done: 4, failed: 0, documents: 2, report: { differs: 9, nobody: 5 } })).toEqual({ key: 'web.notifications.inbox.recoveryReport', values: { count: 14, projectKey: 'SHOP' } })
    for (const report of [{ differs: 0, nobody: 0 }, { differs: '9' }, null]) expect(said('ended', { state: 'done', done: 4, failed: 0, documents: 2, report })).toEqual({ key: 'web.notifications.inbox.recoveryEnded', values: { count: 2 } })
    for (const reason of RECOVERY_PAUSES) expect(Object.hasOwn(en, said('paused', { reason })!.key)).toBe(true)
  })

  test('a newer server, or a payload without what it needs, shows only the title', () => {
    for (const [type, payload] of [['paused', { reason: 'constructor' }], ['paused', {}], ['budget_low', { spentUsd: '4' }], ['areas_ready', {}], ['moved', { documents: 2 }]] as const) expect(said(type, payload)).toBeNull()
  })
})

describe('the end of longer work of the agent (TIM-1)', () => {
  const said = (payload: unknown) => detailOf({ type: 'specs.agent_work.ended', payload }, { somebody: 'somebody', locale: 'en' })

  test('how many pages it wrote, or why it stopped', () => {
    expect(said({ why: 'done', pages: 2, left: 0 })).toEqual({ key: 'web.notifications.inbox.agentWork.done', values: { count: 2 } })
    expect(said({ why: 'done', pages: 0, left: 0 })).toBeNull()
    for (const why of ['asks', ...AGENT_WORK_ENDS]) if (why !== 'done' && why !== 'stopped') expect(Object.hasOwn(en, said({ why, pages: 1 })!.key), why).toBe(true)
    for (const payload of [{ why: 'constructor' }, {}, { why: 'done', pages: '2' }]) expect(said(payload)).toBeNull()
  })

  test('five that end at the same time say where each of them was', () => {
    const lines = (type: string, payload: object) => linesOf({ type, payload: { projectId: 'p', projectKey: 'PAY', ...payload } }, WORDS)
    expect(lines('specs.agent_work.ended', { why: 'done', pages: 1 })).toEqual({ subject: 'PAY', detail: { key: 'web.notifications.inbox.agentWork.done', values: { count: 1 } } })
    expect(lines('specs.recovery_run.paused', { reason: 'budget' }).subject).toBe('PAY')
    // one line is enough where the sentence says it, and what has a name of its own keeps it
    expect(lines('specs.recovery_run.ended', { documents: 3, report: { differs: 1, nobody: 1 } })).toMatchObject({ subject: null, detail: { values: { projectKey: 'PAY' } } })
    expect(lines('specs.recovery_run.areas_ready', { documents: 3, name: 'src/billing' }).subject).toBe('src/billing')
  })
})

describe('what waits for a second person, and what became of it (#2215)', () => {
  const WHO = { ...WORDS, somebody: 'Somebody' }
  /** What stands in the row, in words. Every key that the code can make has to be there. */
  const said = (type: string, payload: object): [string | null, string] => {
    const { subject, detail } = linesOf({ type, payload }, WHO)
    const { key, values } = detail!
    const count = values.count === undefined ? '' : values.count === 1 ? '_one' : '_other'
    return [subject, (en as Record<string, string>)[`${key}${count}`]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))]
  }
  const DID = [['waits', {}], ['decided', { decision: 'approved' }], ['decided', { decision: 'refused' }]] as const

  test('a skill, a decision table and a project for the app store', () => {
    const KEPT = { id: 'x', name: 'Refund letters', version: 3, more: 0, actorName: 'Eddie' }
    const all = ['skill', 'table', 'app'].flatMap(what => DID.map(([did, more]) => said(`studio.library.${did}`, { ...KEPT, what, ...more })))
    expect(new Set(all.map(([, words]) => words)).size).toBe(9)
    for (const [subject, words] of all) expect([subject, words.startsWith('Eddie '), words.includes('version 3')]).toEqual(['Refund letters', true, true])
    // what came in together is said with its number, also when it is one
    for (const more of [1, 39]) for (const [did, and] of DID) expect(said(`studio.library.${did}`, { ...KEPT, what: 'skill', more, ...and })[1]).toContain(`this skill and ${more} more`)
    expect(said('studio.library.waits', { ...KEPT, what: 'skill', actorName: null })[1]).toStartWith('Somebody ')
    // a newer server's word: its name alone
    expect(linesOf({ type: 'studio.library.waits', payload: { ...KEPT, what: 'chart' } }, WHO)).toMatchObject({ subject: 'Refund letters', detail: null })
  })

  test('cases of a set, and a judge, with the project that they are in', () => {
    const PROPOSED = { projectId: 'p', name: 'Refunds', at: 'x', title: 'Runs of December', actorName: 'Eddie' }
    const all = ['set', 'judge'].flatMap(what => DID.map(([did, more]) => said(`studio.proposal.${did}`, { ...PROPOSED, what, ...more })))
    expect(new Set(all.map(([, words]) => words)).size).toBe(6)
    for (const [subject, words] of all) expect([subject, words.startsWith('Eddie ')]).toEqual(['Runs of December', true])
    expect(linesOf({ type: 'studio.proposal.waits', payload: { ...PROPOSED, what: 'chart' } }, WHO).detail).toBeNull()
  })
})

describe('a project that is locked, or was unlocked (ORG-4)', () => {
  test('the project, who, and which part of it', () => {
    const lines = (type: string, more: object = {}) => linesOf({ type, payload: { projectId: 'p', name: 'Refunds', actorName: 'Eddie', part: 'project', ...more } }, { ...WORDS, somebody: 'Somebody' })
    const said = (type: string, more: object = {}) => {
      const { key, values } = lines(type, more).detail!
      return (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
    }
    expect(lines('studio.lock.asked').subject).toBe('Refunds')
    const all = ['studio.lock.asked', 'studio.lock.ended'].flatMap(type => ['project', 'folder', 'file'].map(part => said(type, { part })))
    expect(new Set(all).size).toBe(6)
    for (const one of all) expect(one).toStartWith('Eddie ')
    expect(said('studio.lock.ended', { actorName: null })).toStartWith('Somebody ')
    // a newer server's word: the project alone
    expect(lines('studio.lock.asked', { part: 'line' }).detail).toBeNull()
  })
})

test('who asks for what, or what became of a file, is said where the title and the project alone do not say it', () => {
  const said = (type: string, payload: object = {}) => {
    const { subject, detail } = linesOf({ type, payload: { projectId: 'p', projectKey: 'POL', actorName: 'Ada', ...payload } }, { ...WORDS, somebody: 'Somebody' })
    expect(subject, type).toBeNull()
    return (en as Record<string, string>)[detail!.key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(detail!.values[name]))
  }
  expect(said('specs.old_system_files.ready', { number: 2 })).toBe('The files you asked for in POL are ready. You can download them for 30 days.')
  expect(said('specs.old_system_files.failed', { number: 2 })).toBe('The files you asked for in POL could not be made. The page says why, and you can publish again.')
  expect(said('specs.rule_samples.asked')).toBe('Ada asks you to grade rules in POL')
  expect(said('specs.parity.asked')).toBe('Ada asks you to agree to a drop in POL')
  expect(said('specs.skill_proposal.for_you')).toBe('Ada sent you an automation that an agent proposes')
  expect(said('specs.knowledge_source.asked')).toBe('Ada asks for documents in POL')
  expect(said('specs.test_run.assigned')).toBe('Ada gave you tests to run in POL')
  expect(said('specs.parity.asked', { actorName: null })).toBe('Somebody asks you to agree to a drop in POL')
})

describe('the limits of a task (AUT-5)', () => {
  const said = (type: string, payload: unknown) => {
    const detail = detailOf({ type: `workspace.${type}`, payload }, { somebody: 'somebody', locale: 'en' })
    return detail && [1, 2].map(count => (en[`${detail.key}_${count === 1 ? 'one' : 'other'}`] ?? 'NO TEXT').replace(/\{\{(\w+)\}\}/g, (_, name: string) => String({ ...detail.values, count }[name])))
  }

  test('which limit, how many starts, and when it goes on', () => {
    for (const by of TASK_FULL_BY) for (const until of ['2026-12-31T11:00:00Z', null]) {
      const [one, many] = said('task_full', { by, count: 47, until })!
      expect(one).toMatch(/ 1 start was skipped/)
      expect(many).toMatch(/ 2 starts were skipped/)
      expect(/It goes on at .*2026/.test(many!)).toBe(until !== null && ['hour', 'day', 'month'].includes(by))
    }
    for (const why of ['skipped', 'failed']) expect(said('task_off', { why, count: 20 })![1]).toMatch(/^2 .* in a row .*Switch it on again/)
  })

  test('a newer server, or a payload without what it needs, shows only the title', () => {
    for (const [type, payload] of [['task_full', { by: 'week', count: 3 }], ['task_full', { by: 'constructor', count: 3 }], ['task_full', { by: 'hour' }], ['task_off', { why: 'tired', count: 3 }], ['task_off', { why: 'failed', count: '3' }]] as const) expect(said(type, payload)).toBeNull()
  })
})
