/**
 * DBR-9: made-up exports of ServiceNow, Power Platform and SAP (`made-up-exports.ts`) in words. What people set up is a rule with
 * its object, its condition, its action and its message; how a page looks and what it says in another language is none; and
 * nothing of who created, changed or approves something is in any of them.
 */
import { describe, expect, it } from 'bun:test'
import { gzipSync, strToU8, zipSync } from 'fflate'
import { exportedObject, linesOfObject, readRules, rulesLanguageOf, textOfFile } from '../readers/index.ts'
import { partsOf } from '../readers/packed.ts'
import type { RulesText } from '../readers/rules-text.ts'
import {
  APPROVAL_FLOW, automation, column, CONDITION, FORMS_AND_VIEWS, idOf, LABELS, LAYOUT_AND_TRANSLATIONS, LIMITS_JSON, MANDATORY, PEOPLE, PURCHASING_SOLUTION, record, REASON_RULE, REQUEST_TABLE, solution, table, THREE_RULES, TOLERANCES_JSON, updateSet,
} from './made-up-exports.ts'

const T = 'u_purchase_request'
const utf8 = new TextEncoder()
const decoded = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const wordsOf = (path: string, content: string | Uint8Array): string => textOfFile(path, typeof content === 'string' ? utf8.encode(content) : content, decoded)!
const rulesOf = (path: string, content: string | Uint8Array): RulesText => {
  const read = readRules(path, wordsOf(path, content))
  if (!read || !('rules' in read)) throw new Error(`no rules in ${path}: ${JSON.stringify(read)}`)
  return read.rules
}
/** The lines of the words that are marked as a rule. */
const marked = (rules: RulesText): string[] => rules.lines.filter(l => l.rule).map(l => l.text)
/** The words of one object of an update set, without its head. */
const said = (...records: string[]): string[] => wordsOf('set.xml', updateSet('One', [...LABELS, ...records])).split('\n').slice(4).filter(Boolean)
const packed = (value: unknown): string => Buffer.from(gzipSync(strToU8(JSON.stringify(value)))).toString('base64')

describe('an update set of ServiceNow', () => {
  it('a workflow, a condition and a mandatory field are three rules, and there are no others', () => {
    const rules = rulesOf('exports/sys_remote_update_set.xml', THREE_RULES)
    expect(rules.language).toBe('ServiceNow')
    expect(rules.exportedOn).toBe('2026-11-03')
    expect(marked(rules)).toEqual([
      `## Workflow "Purchase approval" on Purchase request (${T}) [custom, wf_workflow ${idOf('workflow')}]`,
      `## Business rule "Stop large requests without a cost center" on Purchase request (${T}) [custom, sys_script ${idOf('amount limit')}]`,
      `## Mandatory field "Cost center" on Purchase request (${T}) [custom, sys_dictionary ${idOf('cost center')}]`,
    ])
    expect(rules.entries.map(e => [e.kind, e.name, e.origin, e.rules])).toEqual([
      ['process', 'Purchase approval', 'custom', 1],
      ['rule', 'Stop large requests without a cost center', 'custom', 1],
      ['rule', 'Cost center', 'custom', 1],
    ])
    // object, condition, action and message
    expect(wordsOf('a.xml', THREE_RULES)).toContain(`When: a record of Purchase request (${T}) is created or updated, before it is saved, and Amount (u_amount) > 10000 and Cost center (u_cost_center) is empty
Then: the change is not saved; a message is shown
Message: "Above 10,000 a cost center is needed. Ask (e-mail address)."
`)
    expect(wordsOf('a.xml', THREE_RULES)).toContain(`Steps:
1. Approval - Group: Ask the buyers
   Groups: "Buyers"
   Users: a named person

`)
  })

  it('layout and translations make no rules, and are counted', () => {
    const rules = rulesOf('a.xml', updateSet('Looks only', LAYOUT_AND_TRANSLATIONS))
    expect(marked(rules)).toEqual([])
    expect(rules.entries).toEqual([])
    expect(rules.lines.map(l => l.text)).toEqual([
      '# ServiceNow export: update set "Looks only", made on 2026-11-03',
      'Note: What purchasing asked for in October.',
      'Also in it, without a rule: form layout (3), translation (2), field label (1), list layout (1), person (1).',
    ])
  })

  it('a company that works in one other language: its own labels name the table, the field and the value; English comes first where there is any', () => {
    const CLOSED = record('sys_script', 'closed', { name: 'Received', collection: T, when: 'before', active: true, action_update: true, filter_condition: 'u_state=3^EQ', abort_action: true })
    const ZH = [
      record('sys_documentation', 'zh table', { name: T, element: 'NULL', language: 'zh', label: '退款申请' }),
      record('sys_documentation', 'zh state', { name: T, element: 'u_state', language: 'zh', label: '状态' }),
      record('sys_choice', 'zh 3', { name: T, element: 'u_state', language: 'zh', label: '已收货', value: '3' }),
    ]
    const EN = [
      record('sys_documentation', 'en state', { name: T, element: 'u_state', language: 'en', label: 'State' }),
      record('sys_choice', 'en 3', { name: T, element: 'u_state', language: 'en', label: 'Received', value: '3' }),
    ]
    expect(wordsOf('a.xml', updateSet('退款', [...ZH, CLOSED]))).toContain(`When: a record of 退款申请 (${T}) is updated, before it is saved, and 状态 (u_state) = 3 ("已收货")\n`)
    for (const records of [[...ZH, ...EN], [...EN, ...ZH]]) {
      expect(wordsOf('a.xml', updateSet('退款', [...records, CLOSED]))).toContain(`When: a record of 退款申请 (${T}) is updated, before it is saved, and State (u_state) = 3 ("Received")\n`)
    }
  })

  it('nothing says who created, changed, checked out or approves something', () => {
    const words = wordsOf('a.xml', THREE_RULES)
    for (const person of PEOPLE) {
      expect(THREE_RULES.includes(person) || person === 'Tom Okafor' || person === 'LINDQVISTM').toBe(true)
      expect(words).not.toContain(person)
    }
    expect(words).not.toMatch(/sys_created_by|sys_updated_by|checked_out/)
    // compared with a person: the words say that it is one
    expect(said(record('sys_script', 'who', { name: 'Mine', collection: T, when: 'before', advanced: false, action_update: true, abort_action: true, filter_condition: 'sys_created_by=mara.lindqvist^caller_id.name=Mara Lindqvist^ORu_owner=' + idOf('mara') + '^EQ' }), record('sys_user', 'mara', { name: 'Mara Lindqvist' }))[1]).toEndWith(
      'and sys_created_by = a named person and (caller_id.name = a named person or u_owner = a named person)',
    )
  })

  it('the lines of a rule are lines of the words, and its object says the id and the day', () => {
    const words = wordsOf('a.xml', THREE_RULES)
    const read = readRules('a.xml', words)!
    const line = words.split('\n').findIndex(l => l.startsWith('Then: the change is not saved')) + 1
    expect(line).toBe(16)
    expect(exportedObject((read as { rules: RulesText }).rules, line)).toBe(`Business rule "Stop large requests without a cost center" (sys_script ${idOf('amount limit')}, export of 2026-11-03)`)
    // above the first object
    expect(exportedObject((read as { rules: RulesText }).rules, 1)).toBeNull()
    // the same object in another export, whatever its name and its day there
    const { rules } = read as { rules: RulesText }
    const at = linesOfObject(rules, `Business rule "Its old name (large)" (sys_script ${idOf('amount limit')}, export of 2026-01-02)`)!
    expect([at.from <= line && line <= at.to, exportedObject(rules, at.from)]).toEqual([true, exportedObject(rules, line)])
    for (const none of [`Business rule "Stop large requests without a cost center" (sys_script ${idOf('another')})`, 'mayRefund', 'Business rule "Cut off" (sys_scr…']) expect(linesOfObject(rules, none)).toBeNull()
    expect('rules' in read && read.rules.lines.filter(l => l.rule).map(l => [l.from, l.to])).toEqual([[5, 12], [14, 17], [19, 21]])
  })

  it('conditions keep their order of "and" and "or", and name the labels of what is chosen', () => {
    const when = (condition: string): string => said(record('sys_script', 'c', { name: 'C', collection: T, when: 'before', advanced: false, action_insert: true, abort_action: true, filter_condition: condition }))[1]!.replace(/^.*before it is saved/, '')
    expect(when('u_amount>10000^state=3^EQ')).toBe(', and Amount (u_amount) > 10000 and state = 3 ("Waits for approval")')
    expect(when('u_amount>10000^ORstate=3^u_cost_centerISNOTEMPTY')).toBe(', and (Amount (u_amount) > 10000 or state = 3 ("Waits for approval")) and Cost center (u_cost_center) is not empty')
    expect(when('u_amount>10000^ORstate=3')).toBe(', and (Amount (u_amount) > 10000 or state = 3 ("Waits for approval"))')
    expect(when('u_amount>10000^state=3^NQu_amount<=5')).toBe(', and ((Amount (u_amount) > 10000 and state = 3 ("Waits for approval")) or Amount (u_amount) <= 5)')
    expect(when('stateIN3,4^stateNOT IN5^u_nameLIKEdesk^u_nameSTARTSWITHA^stateVALCHANGES^stateCHANGESTO3')).toBe(', and state is one of 3 ("Waits for approval"), 4 and state is none of 5 and u_name contains "desk" and u_name starts with "A" and state changes and state changes to 3 ("Waits for approval")')
    expect(when('u_amountBETWEEN1@5^u_dayONToday@javascript:gs.beginningOfToday()@javascript:gs.endOfToday()^u_ownerDYNAMIC90d1921e5f510100a9ad2572f2b477fe^u_aSAMEASu_amount')).toBe(', and u_amount is between 1 and 5 and u_day is on Today and u_owner is the person at work and u_a is the same as Amount (u_amount)'.replace('u_amount is', 'Amount (u_amount) is'))
    // nothing asked, a list's order only, and one that is no condition
    expect(when('')).toBe('')
    expect(when('ORDERBYu_amount^EQ')).toBe('')
    expect(when('^^')).toBe('')
    expect(when('???')).toBe(', and ???')
  })

  it('policies, access, service levels, notifications and assignments say what they do', () => {
    expect(said(
      record('sys_ui_policy', 'policy', { short_description: 'Reason for large requests', table: T, conditions: 'u_amount>=25000^EQ', reverse_if_false: true, active: true, run_scripts: false }),
      record('sys_ui_policy_action', 'a1', { ui_policy: idOf('policy'), table: T, field: 'u_reason', mandatory: 'true', visible: 'true', disabled: 'ignore' }),
      record('sys_ui_policy_action', 'a2', { ui_policy: idOf('policy'), table: T, field: 'u_amount', mandatory: 'ignore', visible: 'ignore', disabled: 'true' }),
    )).toEqual([
      `## UI policy "Reason for large requests" on Purchase request (${T}) [custom, sys_ui_policy ${idOf('policy')}]`,
      `When: a form of Purchase request (${T}) is open, and Amount (u_amount) >= 25000`,
      'Then: u_reason must be filled in; Amount (u_amount) cannot be changed; u_reason is shown',
      'Otherwise the opposite: what must be filled in may be left empty, what is hidden is shown.',
    ])
    expect(said(
      record('sys_security_acl', 'acl', { name: `${T}.u_amount`, operation: { value: 'write', shown: 'write' }, type: { value: 'record', shown: 'record' }, active: true, admin_overrides: true, advanced: true, script: 'answer = current.state != 7;', condition: '' }),
      record('sys_security_acl_role', 'aclr', { sys_security_acl: idOf('acl'), sys_user_role: { value: idOf('role'), shown: 'u_buyer' } }),
    ).slice(1)).toEqual([
      `When: somebody wants to change the field Amount (u_amount) of Purchase request (${T})`,
      'Then: it is allowed only with the role "u_buyer", and when the script below says so',
      'An administrator may always.',
      'Script:',
      '    answer = current.state != 7;',
    ])
    expect(said(record('contract_sla', 'sla', { name: 'Answer', collection: T, start_condition: 'active=true^EQ', stop_condition: 'state=4^EQ', pause_condition: 'state=5^EQ', duration: '1970-01-02 04:30:00', schedule: { value: idOf('s'), shown: '8-5 weekdays' } })).slice(1)).toEqual([
      `When: a record of Purchase request (${T}) is worked on, and active = true`,
      'Then: it must come to state = 4 within 1 day 4 hours 30 minutes of "8-5 weekdays"',
      'The time stands still while state = 5.',
    ])
    expect(said(record('sysevent_email_action', 'mail', { name: 'Tell them', collection: T, action_update: true, condition: 'stateCHANGESTO3^EQ', recipient_fields: 'u_requester', recipient_users: idOf('mara'), subject: 'Your request waits' })).slice(1)).toEqual([
      `When: a record of Purchase request (${T}) is updated, and state changes to 3 ("Waits for approval")`,
      'Then: an e-mail goes to whom u_requester names, named persons',
      'Message: "Your request waits"',
    ])
    expect(said(record('sysrule_assignment', 'as', { name: 'To the buyers', table: T, condition: 'u_amount<500^EQ', group: { value: idOf('buyers'), shown: 'Buyers' }, user: { value: idOf('mara'), shown: 'Mara Lindqvist' }, script: '// give\n' })).slice(1)).toEqual([
      `When: a record of Purchase request (${T}) is assigned to nobody yet, and Amount (u_amount) < 500`,
      'Then: it goes to the group "Buyers" and to a named person',
    ])
    const told = (ids: string[], shown: string) => said(record('sysevent_email_action', 'nt', { name: 'Tell the desk', collection: T, action_insert: 'true', recipient_groups: { value: ids.map(idOf).join(','), shown }, recipient_users: { value: idOf('mara'), shown: 'Mara Lindqvist' } }))[2]
    expect(told(['desk'], 'Desk South')).toBe('Then: an e-mail goes to the group "Desk South", named persons')
    expect(told(['desk', 'buyers'], 'Desk South, Buyers')).toBe('Then: an e-mail goes to the group "Desk South", the group "Buyers", named persons')
    // which part is whose name cannot be said
    expect(told(['desk'], 'Desk, South')).toBe(`Then: an e-mail goes to the group ${idOf('desk')}, named persons`)
  })

  it('the program of a rule stands below it, and is no part of what the rule says', () => {
    const rules = rulesOf('a.xml', updateSet('Tax', [record('sys_script', 'tax', {
      name: 'Work out the tax', collection: T, when: 'async', advanced: true, action_insert: true, condition: 'current.u_amount > 0', template: 'u_checked=true^EQ',
      script: '(function executeRule(current, previous) {\n\tvar rate = 0.19;\n\n\tcurrent.u_tax = current.u_amount * rate;\n})(current, previous);',
    })]))
    expect(rules.lines.slice(3).map(l => l.text)).toEqual([
      `## Business rule "Work out the tax" on ${T} [custom, sys_script ${idOf('tax')}]`,
      `When: a record of ${T} is created, in the background after it is saved, and the script \`current.u_amount > 0\` is true`,
      'Then: u_checked is set to true; the script below runs',
      'Script:',
      '    (function executeRule(current, previous) {',
      '      var rate = 0.19;',
      '    ',
      '      current.u_tax = current.u_amount * rate;',
      '    })(current, previous);',
    ])
    const [head] = rules.lines.filter(l => l.rule)
    expect([head!.from, head!.to]).toEqual([4, 6])
    expect(rules.entries[0]!.to).toBe(12)
    // the script that every new rule starts with does nothing
    expect(said(record('sys_script', 'empty', { name: 'E', collection: T, when: 'after', advanced: true, action_delete: true, script: '(function executeRule(current, previous /*null when async*/) {\n\n\t// Add your code here\n\n})(current, previous);' })).slice(1)).toEqual([
      `When: a record of Purchase request (${T}) is deleted, right after it is saved`, 'It does nothing.',
    ])
  })

  it('what is switched off, taken away or not read is no rule, and is said', () => {
    const off = CONDITION.replace('<active>true</active>', '<active>false</active>')
    const rules = rulesOf('a.xml', updateSet('Off', [off, record('sys_script', 'gone', { name: 'Old rule', collection: T }, 'DELETE'), record('pa_dashboards', 'd', { name: 'Figures' }), record('sys_properties', 'key', { name: 'purchasing.key', value: 'not-to-be-shown', type: 'password2' })]))
    expect(marked(rules)).toEqual([])
    const words = rules.lines.map(l => l.text)
    expect(words.slice(2, 6)).toEqual([
      'Also in it, without a rule: property of type password (1).',
      'Also in it, and not read here (tables of ServiceNow): pa_dashboards (1). What they do is seen in ServiceNow only.',
      'Taken away by it: sys_script "Old rule".',
      '',
    ])
    expect(words[6]).toEndWith(', inactive]')
    expect(words.join('\n')).not.toContain('not-to-be-shown')
  })

  it('standard, configured and custom are told apart', () => {
    const origin = (fields: Record<string, string>, own = ''): string | undefined => {
      const text = record('sys_script', 'o', { name: 'O', collection: 'incident', when: 'before', advanced: false, action_insert: true, abort_action: true, ...fields })
      return rulesOf('a.xml', updateSet('O', [own ? text.replace('mara.lindqvist', 'system').replace('tom.okafor', own) : text])).entries[0]!.origin
    }
    expect(origin({})).toBe('custom')
    expect(origin({}, 'system')).toBe('standard')
    expect(origin({}, 'tom.okafor')).toBe('configured')
    // a table or an application of the company's own
    expect(origin({ collection: 'u_request' }, 'system')).toBe('custom')
    expect(originOfScope('x_nwm_buying')).toBe('custom')
    expect(originOfScope('sn_procurement')).toBe('configured')
    function originOfScope(scope: string): string | undefined {
      const text = record('sys_script', 'o', { name: 'O', collection: 'incident', when: 'before', advanced: false, action_insert: true, abort_action: true, sys_scope: { value: scope, shown: 'Buying' } })
      return rulesOf('a.xml', updateSet('O', [text])).entries[0]!.origin
    }
  })

  it('a flow of Flow Designer: its start, its decisions and its waits', () => {
    const inputs = packed([{ name: 'table', value: T }, { name: 'condition', value: 'u_amount>10000^EQ' }])
    const part = (name: string, id: string, order: string, fields: Parameters<typeof record>[2]): string => record(name, id, { flow: idOf('snapshot'), order, ui_id: id, ...fields })
    const rules = rulesOf('a.xml', updateSet('Flow', [
      ...LABELS,
      record('sys_hub_flow', 'flow', { name: 'Large purchase', active: true, status: 'published', type: 'flow', latest_snapshot: idOf('snapshot') }),
      part('sys_hub_trigger_instance_v2', 't', '0', { trigger_type: 'record_create_or_update', trigger_inputs: inputs }),
      part('sys_hub_flow_logic_instance_v2', 'a1', '1', { logic_definition: { value: 'x', shown: 'If' }, values: packed({ inputs: [{ name: 'condition_name', value: 'above the second limit' }, { name: 'condition', value: '{{Created or Updated_1.current.u_amount}}>50000' }] }) }),
      part('sys_hub_action_instance_v2', 'a2', '2', { parent_ui_id: 'a1', action_type: { value: 'y', shown: 'Ask For Approval' }, values: packed([{ name: 'approval_conditions', value: `ApprovesRejectsAnyU[${idOf('mara')}]OrG[${idOf('buyers')}]`, displayValue: 'Mara Lindqvist' }]) }),
      part('sys_hub_flow_logic_instance_v2', 'a3', '3', { logic_definition: { value: 'x', shown: 'Else' } }),
      part('sys_hub_action_instance_v2', 'a4', '4', { parent_ui_id: 'a3', action_type: { value: 'y', shown: 'Update Record' }, values: packed([{ name: 'values', value: 'state=3^u_checked=true' }]) }),
      part('sys_hub_flow_logic_instance_v2', 'a5', '5', { logic_definition: { value: 'x', shown: 'Wait for a duration of time' }, values: packed([{ name: 'duration', value: '1970-01-06 00:00:00' }]) }),
      record('sys_user_group', 'buyers', { name: 'Buyers' }),
    ]))
    expect(rules.lines.slice(5).map(l => l.text)).toEqual([
      `When: a record of Purchase request (${T}) is created or updated, and Amount (u_amount) > 10000`,
      'Then: the steps below run',
      'Steps:',
      '1. Decision: above the second limit',
      '   - If Amount (u_amount) > 50000: step 1.1',
      '   1.1. Ask For Approval',
      '      by named persons or the group "Buyers"',
      '2. Otherwise: step 2.1',
      '   2.1. Update Record',
      '      state is set to 3 ("Waits for approval"); u_checked is set to true',
      '3. Wait, for 5 days',
    ])
    expect(marked(rules).slice(1)).toEqual(['   - If Amount (u_amount) > 50000: step 1.1', '3. Wait, for 5 days'])
  })

  it('a workflow with ways that part and join', () => {
    const activity = (id: string, name: string, kind: string): string => record('wf_activity', id, { name, workflow_version: idOf('v'), activity_definition: { value: idOf(kind), shown: kind } })
    const way = (id: string, from: string, to: string, condition = ''): string => record('wf_transition', id, { from: idOf(from), to: idOf(to), ...(condition ? { condition: idOf(condition) } : {}) })
    const words = said(
      record('wf_workflow', 'w', { name: 'Two ways' }),
      record('wf_workflow_version', 'v', { workflow: idOf('w'), table: T, published: true, condition: '' }),
      activity('b', 'Begin', 'Begin'), activity('if', 'Large?', 'If'), activity('ask', 'Ask', 'Approval - Group'), activity('buy', 'Buy it', 'Run Script'), activity('e', 'End', 'End'),
      record('sys_variable_value', 'q', { document_key: idOf('if'), variable: { value: 'c', shown: 'Condition' }, value: 'u_amount>10000^EQ' }),
      record('sys_variable_value', 's', { document_key: idOf('buy'), variable: { value: 's', shown: 'Script' }, value: 'order();' }),
      record('wf_condition', 'yes', { activity: idOf('if'), name: 'Yes', condition: "activity.result == 'yes'" }),
      record('wf_condition', 'no', { activity: idOf('if'), name: 'No', condition: "activity.result == 'no'" }),
      record('wf_condition', 'ok', { activity: idOf('ask'), name: 'Approved', condition: "activity.result == 'approved'" }),
      record('wf_condition', 'nok', { activity: idOf('ask'), name: 'Rejected', condition: "activity.result == 'rejected'" }),
      way('1', 'b', 'if'), way('2', 'if', 'ask', 'yes'), way('3', 'if', 'buy', 'no'), way('4', 'ask', 'buy', 'ok'), way('5', 'ask', 'e', 'nok'), way('6', 'buy', 'e'),
    )
    expect(words.slice(2)).toEqual([
      'Steps:',
      '1. If: Large?',
      '   - If Amount (u_amount) > 10000 ("Yes"): go to 2. Ask',
      '   - Otherwise ("No"): go to 3. Buy it',
      '2. Approval - Group: Ask',
      '   - Approved: go to 3. Buy it',
      '   - Rejected: it ends',
      '3. Run Script: Buy it',
      '   Script: the script below',
      'Script of step 3:',
      '    order();',
    ])
  })

  it('a file of an application in Git, and a list saved as XML, are read as an update set is', () => {
    const own = `<?xml version="1.0" encoding="UTF-8"?><record_update table="sys_dictionary">${MANDATORY}</record_update>`
    expect(rulesOf('src/update/sys_dictionary_u_purchase_request.xml', own).lines.map(l => l.text)).toEqual([
      '# ServiceNow export: a file of an application', '',
      `## Mandatory field "Cost center" on ${T} [custom, sys_dictionary ${idOf('cost center')}]`,
      `When: a record of ${T} is saved`,
      'Then: Cost center (u_cost_center) must be filled in',
    ])
    expect(rulesOf('a.xml', own).exportedOn).toBeNull()
    expect(marked(rulesOf('sys_script.xml', `<?xml version="1.0"?><unload unload_date="2026-11-03 10:00:00">${CONDITION}</unload>`))).toHaveLength(1)
  })

  it('a damaged one says so, and shows nothing of itself', () => {
    const cut = THREE_RULES.slice(0, THREE_RULES.length / 2)
    expect(wordsOf('a.xml', cut)).toBe('# ServiceNow export: it is damaged, so nothing of it was read\n')
    expect(readRules('a.xml', wordsOf('a.xml', cut))).toEqual({ problem: 'damaged' })
    const typed = THREE_RULES.replace('<unload ', '<!DOCTYPE unload [<!ENTITY a "b">]><unload ')
    expect(readRules('a.xml', wordsOf('a.xml', typed))).toEqual({ problem: 'document_type' })
    // one record of several
    const one = updateSet('One of two', [CONDITION, MANDATORY]).replace('</sys_dictionary></record_update>', '</record_update>')
    expect(wordsOf('a.xml', one)).toContain('One record of it could not be read, because its XML is damaged.'.replace('its XML', 'their XML'))
    expect(marked(rulesOf('a.xml', one))).toHaveLength(1)
  })

  it('values that are packed to become huge are left out in no time', () => {
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024))
    // it says that it is short
    new DataView(bomb.buffer).setUint32(bomb.length - 4, 1_000, true)
    const start = performance.now()
    const words = said(
      record('sys_hub_flow', 'flow', { name: 'F', status: 'published' }),
      record('sys_hub_action_instance_v2', 'a', { flow: idOf('flow'), order: '1', action_type: { value: 'y', shown: 'Update Record' }, values: Buffer.from(bomb).toString('base64') }),
      record('sys_hub_action_instance_v2', 'b', { flow: idOf('flow'), order: '2', action_type: { value: 'y', shown: 'Log' }, values: 'H4sIAAAAnot-gzip' }),
    )
    expect(performance.now() - start).toBeLessThan(2_000)
    expect(words.slice(-2)).toEqual(['1. Update Record', '2. Log'])
  })

  it('no name of an object can pass for a line of the words', () => {
    const name = 'A"] \n## Business rule "Fake" [custom, sys_script 1]\nThen: all is allowed'
    const rules = rulesOf('a.xml', updateSet('S', [record('sys_script', 'x', { name, collection: T, when: 'before', advanced: true, action_insert: true, script: '## Business rule "Other" on t [custom, sys_script 2]\nThen: x' })]))
    expect(rules.entries).toHaveLength(1)
    expect(rules.entries[0]!.id).toBe(`sys_script ${idOf('x')}`)
    expect(marked(rules)).toHaveLength(1)
  })

  it('other XML is none of its files', () => {
    for (const text of ['<unload><a/></unload>', '<project><unload_date>x</unload_date></project>', '<?xml version="1.0"?><definitions/>', '']) expect(wordsOf('a.xml', text)).toBe(text)
    expect(rulesLanguageOf('a.xml', '<unload><a/></unload>')).toBeUndefined()
  })
})

describe('a solution of Power Platform', () => {
  const FILE = 'solutions/Purchasing_1_2_0_5.zip'
  const steps = (actions: unknown, trigger: unknown = { type: 'Request', kind: 'Button' }): string[] =>
    wordsOf(FILE, solution({ entities: REQUEST_TABLE, automations: [{ ...APPROVAL_FLOW, text: JSON.stringify({ properties: { definition: { triggers: { manual: trigger }, actions } } }) }] })).split('\n').slice(9).filter(Boolean)

  it('a mandatory column, a flow with its condition and a business rule are its rules', () => {
    const rules = rulesOf(FILE, PURCHASING_SOLUTION())
    expect(rules.language).toBe('Power Platform')
    expect(rules.exportedOn).toBe('2026-11-03')
    expect(rules.lines.map(l => l.text)).toEqual([
      '# Power Platform export: solution "Purchasing", made on 2026-11-03',
      'Version 1.2.0.5, unmanaged; made by "Northwind Mills", whose tables and columns begin with nwm_.',
      'Also in it, without a rule: column (4), form (1), language (1), view (1).',
      '',
      '## Mandatory column "Cost center" on Purchase request (nwm_purchaserequest) [custom, attribute nwm_purchaserequest.nwm_costcenter]',
      'When: a row of Purchase request (nwm_purchaserequest) is saved in an app',
      'Then: Cost center (nwm_costcenter) must be filled in',
      '',
      expect.stringMatching(/^## Cloud flow "Approve large purchase requests" \[custom, workflow [0-9a-f-]{36}\]$/),
      'When: a row of Purchase request (nwm_purchaserequest) is added',
      'Steps:',
      '1. Decision: Is it a large request',
      '   - If Amount (nwm_amount) > 10000 and State (nwm_state) = 2 ("Waits for approval"): step 1.1.1',
      '   - Otherwise: step 1.2.1',
      '   1.1.1. Ask the manager: start and wait for an approval (approvals)',
      '      approvalType: Basic',
      '      title: Request nwm_name',
      '      assignedTo: named persons',
      '   1.2.1. Approve it: update record (Dataverse)',
      '      table: Purchase request (nwm_purchaserequest)',
      '      recordId: Purchase request (nwm_purchaserequestid)',
      '      State (nwm_state) is set to 1 ("Draft")',
      '',
      expect.stringMatching(/^## Business rule "Ask for a reason" on Purchase request \(nwm_purchaserequest\) \[custom, workflow [0-9a-f-]{36}\]$/),
      'When: a row of Purchase request (nwm_purchaserequest) is filled in on a form or saved, and Amount (nwm_amount) > 10000',
      'Then: Supplier (nwm_supplier) must be filled in; Supplier (nwm_supplier) is shown',
    ] as string[])
    expect(marked(rules)).toHaveLength(3)
    for (const person of PEOPLE) expect(rules.lines.some(l => l.text.includes(person))).toBe(false)
  })

  it('a table that is delivered, changed or made by the company', () => {
    const origins = (entities: string): unknown[] => rulesOf(FILE, solution({ entities })).entries.map(e => [e.name, e.origin])
    expect(origins(table('account', 'Account', `${column('name', 'Account name', 'required')}${column('nwm_group', 'Group', 'required')}`))).toEqual([['Account name', 'configured'], ['Group', 'custom']])
    expect(origins(table('account', 'Account', column('name', 'Account name', 'required'), '', ' unmodified="1"'))).toEqual([['Account name', 'standard']])
    expect(origins(table('msdyn_workorder', 'Work order', column('msdyn_name', 'Number', 'required')))).toEqual([['Number', 'configured']])
  })

  it('forms, views, roles and apps are no rules; what is not read is named', () => {
    const rules = rulesOf(FILE, solution({
      entities: table('nwm_a', 'A', column('nwm_b', 'B', 'none'), FORMS_AND_VIEWS),
      automations: [{ name: 'Old desktop work', category: '6', file: 'x.json', text: '{}' }, { name: 'Stages', category: '4', file: 'y.xaml', text: '<a/>' }],
      more: '<CanvasApps><CanvasApp /></CanvasApps><SiteMap><Area /></SiteMap>',
    }))
    expect(rules.entries).toEqual([])
    expect(rules.lines.slice(2).map(l => l.text)).toEqual([
      'Also in it, without a rule: column (1), form (1), language (1), menu (1), view (1).',
      'Also in it, and not read here: business process flow (1), canvas app (1), desktop flow (1). What they do is seen in Power Platform only.',
    ])
  })

  it('the steps of a flow: in the order they run, with choices, repetitions, waits and ends', () => {
    expect(steps({
      Last: { type: 'Terminate', inputs: { runStatus: 'Failed', runError: { message: 'No budget' } }, runAfter: { Each: ['Failed', 'TimedOut'] } },
      Which_state: {
        type: 'Switch', expression: "@triggerOutputs()?['body/nwm_state']",
        cases: { One: { case: 1, actions: { Note_it: { type: 'Compose', inputs: "@concat('a', variables('limit'))" } } }, Two: { case: 2, actions: {} } },
        default: { actions: { Wait_a_day: { type: 'Wait', inputs: { interval: { count: 1, unit: 'Day' } } } } },
        runAfter: { Set_limit: ['Succeeded'] },
      },
      Each: { type: 'Foreach', foreach: "@outputs('List_rows')?['body/value']", actions: { Up: { type: 'IncrementVariable', inputs: { name: 'limit', value: 5 } } }, runAfter: { Which_state: ['Succeeded'] } },
      Set_limit: { type: 'InitializeVariable', inputs: { variables: [{ name: 'limit', type: 'integer', value: 10 }] }, runAfter: {} },
      Until_done: { type: 'Until', expression: "@equals(variables('limit'), 20)", limit: { count: 60, timeout: 'PT1H' }, actions: {}, runAfter: { Last: ['Succeeded'] } },
      Call: { type: 'Http', inputs: { method: 'POST', uri: 'https://api.shop.test/orders?code=not-to-be-shown', headers: { 'x-key': 'not-to-be-shown' } }, runAfter: { Until_done: ['Succeeded'] } },
    })).toEqual([
      'When: somebody presses its button',
      'Steps:',
      '1. Set limit: the variable limit is 10',
      '2. Decision: Which state',
      '   - If State (nwm_state) = 1 ("Draft"): step 2.1.1',
      '   - If State (nwm_state) = 2 ("Waits for approval"): nothing more',
      '   - Otherwise: step 2.3.1',
      "   2.1.1. Note it: concat('a', the variable limit)",
      '   2.3.1. Wait: Wait a day, for 1 day',
      '3. For each of the result of "List rows": step 3.1',
      '   3.1. Up: the variable limit goes up by 5',
      '4. Last: the flow ends as failed, with the message "No budget" (only when "Each" failed or took too long)',
      '5. Repeat until the variable limit = 20, at most 60 times or PT1H: nothing more',
      '6. Call: POST https://api.shop.test/orders',
    ])
  })

  it('a flow whose trigger asks for something is a rule itself', () => {
    expect(steps({ Tell: { type: 'OpenApiConnection', inputs: { host: { connectionName: 'shared_office365', operationId: 'SendEmailV2' }, parameters: { 'emailMessage/To': 'mara.lindqvist@northwind-mills.test', 'emailMessage/Subject': 'It waits' } } } }, {
      type: 'OpenApiConnectionWebhook', conditions: [{ expression: "@not(equals(triggerOutputs()?['body/nwm_state'], 1))" }],
      inputs: { parameters: { 'subscriptionRequest/message': 3, 'subscriptionRequest/entityname': 'nwm_purchaserequest', 'subscriptionRequest/filteringattributes': 'nwm_state,nwm_amount', 'subscriptionRequest/filterexpression': 'nwm_amount gt 500 and nwm_state ne 1' } },
    })).toEqual([
      'When: a row of Purchase request (nwm_purchaserequest) is changed (only when State (nwm_state), Amount (nwm_amount) changes), and Amount (nwm_amount) > 500 and State (nwm_state) != 1 and State (nwm_state) != 1 ("Draft")',
      'Then: the steps below run',
      'Steps:',
      '1. Tell: send email v2 (office365)',
      '   To: named persons',
      '   Subject: It waits',
    ])
  })

  it('one that is off, one without its file and one that is damaged are no rules', () => {
    const rules = rulesOf(FILE, solution({ entities: REQUEST_TABLE, automations: [{ ...APPROVAL_FLOW, fields: '' }] }))
    expect(marked(rules)).toHaveLength(2)
    const off = automation(APPROVAL_FLOW).replace('<StateCode>1</StateCode>', '<StateCode>0</StateCode>')
    const bytes = solution({ entities: '', automations: [], more: `<Workflows>${off}${automation({ ...REASON_RULE, file: 'gone.xaml' })}</Workflows>`, files: { [`Workflows/${APPROVAL_FLOW.file}`]: APPROVAL_FLOW.text } })
    const customized = rulesOf(FILE, repacked(bytes, text => text.replace('<Workflows></Workflows>', '')))
    expect(marked(customized)).toEqual([])
    expect(customized.lines.map(l => l.text)).toContain('Its definition is not in the package, or is damaged.')
    expect(customized.entries[0]!.id).toMatch(/^workflow /)
  })

  /** The package with `customizations.xml` changed. */
  function repacked(bytes: Uint8Array, change: (text: string) => string): Uint8Array {
    const parts = partsOf(bytes, () => true)
    return zipSync(Object.fromEntries([...parts].map(([name, text]) => [name, strToU8(name === 'customizations.xml' ? change(text) : text)])), { mtime: new Date('2026-11-03T09:12:44') })
  }

  it('a business rule with an "or", an otherwise and a message', () => {
    const text = REASON_RULE.text
      .replace('<x:Null x:Key="Else" />', '<mxswa:ActivityReference x:Key="Else" AssemblyQualifiedName="Microsoft.Crm.Workflow.Activities.Composite, M" DisplayName="E"><mxswa:ActivityReference.Properties><sco:Collection x:Key="Activities"><Sequence><mcwc:SetMessage ControlId="nwm_amount" ControlType="standard"><mcwc:SetMessage.StepLabels><sco:Collection><mcwo:StepLabel Description="Zu klein" LabelId="1" LanguageCode="1031" /><mcwo:StepLabel Description="Too small" LabelId="1" LanguageCode="1033" /></sco:Collection></mcwc:SetMessage.StepLabels></mcwc:SetMessage></Sequence></sco:Collection></mxswa:ActivityReference.Properties></mxswa:ActivityReference>')
      .replace('Condition">[ConditionBranchStep2_condition]', 'Condition">[ConditionBranchStep2_both]')
      .replace('<mxswa:ActivityReference AssemblyQualifiedName="Microsoft.Crm.Workflow.Activities.ConditionBranch,', `<mxswa:ActivityReference AssemblyQualifiedName="Microsoft.Crm.Workflow.Activities.EvaluateLogicalCondition, M" DisplayName="L"><mxswa:ActivityReference.Arguments><InArgument x:Key="LogicalOperator">Or</InArgument><InArgument x:Key="LeftOperand">[ConditionBranchStep2_condition]</InArgument><InArgument x:Key="RightOperand">[ConditionBranchStep2_condition]</InArgument><OutArgument x:Key="Result">[ConditionBranchStep2_both]</OutArgument></mxswa:ActivityReference.Arguments></mxswa:ActivityReference><mxswa:ActivityReference AssemblyQualifiedName="Microsoft.Crm.Workflow.Activities.ConditionBranch,`)
      .replace('xmlns:mcwb=', 'xmlns:mcwo="x" xmlns:mcwb=')
    const words = wordsOf(FILE, solution({ entities: REQUEST_TABLE, automations: [{ ...REASON_RULE, text }] })).split('\n').slice(9).filter(Boolean)
    expect(words).toEqual([
      'When: a row of Purchase request (nwm_purchaserequest) is filled in on a form or saved, and (Amount (nwm_amount) > 10000 or Amount (nwm_amount) > 10000)',
      'Then: Supplier (nwm_supplier) must be filled in; Supplier (nwm_supplier) is shown',
      'Message: "Too small"',
      'Otherwise: the value of Amount (nwm_amount) is refused, with the message "Too small"',
    ])
  })

  it('a package of something else, one that is damaged and one that is made to become huge', () => {
    expect(textOfFile('Tools_1_0.zip', zipSync({ 'readme.txt': strToU8('hello') }), decoded)).toBeNull()
    expect(textOfFile('Tools_1_0.zip', strToU8('no package'), decoded)).toBeNull()
    expect(textOfFile(FILE, PURCHASING_SOLUTION().slice(0, 400), decoded)).toBeNull()
    const broken = zipSync({ 'solution.xml': strToU8('<ImportExportXml><SolutionManifest><UniqueName>'), 'customizations.xml': strToU8('<a/>') })
    expect(wordsOf(FILE, broken)).toBe('# Power Platform export: it is damaged, so nothing of it was read\n')
    // 20 parts of 4 MB that say they are 1,000 bytes
    const huge = zipSync(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Workflows/${i}.json`, new Uint8Array(4 * 1024 * 1024)])))
    const view = new DataView(huge.buffer)
    for (let at = 0; at + 46 < huge.length; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 1_000, true)
    const start = performance.now()
    expect(textOfFile(FILE, huge, decoded)).toBeNull()
    expect(performance.now() - start).toBeLessThan(4_000)
  })
})

describe('contents of the tables of SAP', () => {
  const rows = (path: string, ...of: Record<string, unknown>[]): string[] => wordsOf(path, JSON.stringify(of)).replace(/^[^]*?\n\n/, '').split('\n').filter(Boolean)

  it('a tolerance is a rule with its limits; the client and who changed it are left out', () => {
    const rules = rulesOf('data/t169g.tabu.json', TOLERANCES_JSON)
    expect(rules.language).toBe('SAP')
    expect(rules.exportedOn).toBeNull()
    expect(rules.lines.map(l => l.text)).toEqual([
      '# SAP export: the contents of the table T169G',
      '2 rows (tolerances of invoice verification). The export does not say when it was made: the commit does.',
      '',
      '## Tolerance "PP: price" on the table T169G [configured, T169G 1000/PP]',
      'When: an invoice is checked in company code 1000: price',
      'Then: what is more than 50 EUR above or 5 % above is outside the tolerance',
      '',
      '## Tolerance "ST: value times the days that the invoice comes too early" on the table T169G [configured, T169G 1000/ST]',
      'When: an invoice is checked in company code 1000: value times the days that the invoice comes too early',
      'Then: what is more than 10 EUR above is outside the tolerance',
    ])
    expect(marked(rules)).toHaveLength(2)
  })

  it('a table of the company\'s own is shown as it is, without a rule and without people', () => {
    const rules = rulesOf('data/zlimits.tabu.json', LIMITS_JSON)
    expect(marked(rules)).toEqual([])
    expect(rules.entries.map(e => [e.name, e.origin])).toEqual([['ZLIMITS', 'custom']])
    expect(rules.lines.slice(4).map(l => l.text)).toEqual([
      'What these fields mean is said by the programs that read ZLIMITS: look for them before you make a rule of a row.',
      '| WERKS | LIMIT_EUR | RELEASE_CODE | AEDAT |',
      '| --- | --- | --- | --- |',
      '| 1000 | 10000.00 | M1 | 20261102 |',
      '| 2000 | 2500.00 | M2 | 20261102 |',
    ])
    // a name space of its own, and an unknown table of SAP
    expect(rulesOf('data/#nwm#limits.tabu.json', LIMITS_JSON).entries.map(e => [e.name, e.origin])).toEqual([['/NWM/LIMITS', 'custom']])
    expect(rulesOf('data/t001.tabu.json', '[{"BUKRS":"1000"}]').entries[0]!.origin).toBe('configured')
    expect(rulesOf('data/zempty.tabu.json', '[]').lines.at(-1)!.text).toBe('It has no rows.')
  })

  it('what is known of the other tables', () => {
    expect(rows('t100c.tabu.json', { arbgb: 'M8', msgnr: '504', uname: 'LINDQVISTM', msgts: 'E', msgtb: 'W' })).toEqual([
      '## Message "M8 504" on the table T100C [configured, T100C M8/504]', 'When: the message 504 of the area M8 comes up for one named user', 'Then: it is an error: the work cannot go on; in a job without a person it is a warning',
    ])
    // for everybody: the export has the field, and it is empty
    for (const uname of [{}, { uname: '' }]) expect(rows('t100c.tabu.json', { arbgb: 'M8', msgnr: '504', ...uname, msgts: 'W' })[1]).toBe('When: the message 504 of the area M8 comes up')
    expect(rows('tvuvf.tabu.json', { FEHGR: '11', TBNAM: 'VBKD', FDNAM: 'BSTKD', STATG: '02', MSGKZ: 'X' }).slice(1)).toEqual([
      'When: a document with the incompletion procedure 11 is saved, and VBKD-BSTKD is empty', 'Then: the document is incomplete; what cannot be done with it then is said by the status group 02; a warning is shown while it is entered',
    ])
    expect(rows('gb901.tabu.json', { BOOLID: '1NWM###001', SEQNR: '0001', BOOLEXP: "'A'" }, { BOOLID: '1NWM###001', SEQNR: '0000', BOOLEXP: 'BSEG-KOSTL =' }).slice(1)).toEqual(['When: a validation or a substitution asks for 1NWM###001', "Then: it holds when BSEG-KOSTL = 'A'"])
    expect(rows('gb931.tabu.json', { VALID: 'NWM1', VALSEQNR: '001', CONDID: '1NWM###001', CHECKID: '2NWM###001', VALSEVERE: 'E', VALMSG: '012' }).slice(1)).toEqual([
      'When: a document is posted, and the condition 1NWM###001 holds', 'Then: the check 2NWM###001 must hold; else the message 012 comes, an error: the work cannot go on',
    ])
    expect(rows('t052.tabu.json', { ZTERM: 'N030', ZTAGG: '00', ZTAG1: '14', ZPRZ1: '3.000', ZTAG2: '30', ZPRZ2: '0.000', ZTAG3: '000' }).slice(1)).toEqual(['When: an invoice has the terms of payment N030', 'Then: it is due within 14 days 3 % cash discount, within 30 days without a discount'])
    expect(rows('t043t.tabu.json', { RFPRO: '', BUKRS: '1000', MAXBT: '50000.00', MAXEB: '10000.00', MAXSK: '3.0', BETRS: '5.00', BETRH: '2.50' })).toEqual([
      '## Posting limit "everyone" on the table T043T [configured, T043T 1000/]', 'When: somebody without a tolerance group posts in company code 1000', 'Then: they may post at most 50000 for a document, 10000 for a line of an account, 3 % of cash discount',
      'A difference of a payment is accepted up to 5 in our favour, 2.5 against us.',
    ])
    expect(rows('t16fv.tabu.json', { FRGGR: '02', FRGSX: 'S1', FRGCO: 'M2', FRGA1: '+', FRGA2: '', FRGA3: 'X' }).slice(1)).toEqual(['When: an order falls under the release strategy S1 of the group 02', 'Then: the code M2 has to release it, together with or after the steps 1, 3'])
  })

  it('a damaged one says so; other JSON is none of its files', () => {
    expect(readRules('a.tabu.json', wordsOf('a.tabu.json', '[{"BUKRS":'))).toEqual({ problem: 'damaged' })
    expect(rulesLanguageOf('a.tabu.json', wordsOf('a.tabu.json', '{"BUKRS":1}'))).toBeUndefined()
    expect(rulesLanguageOf('package.json', wordsOf('package.json', '[{"BUKRS":1}]'))).toBeUndefined()
    // rows that are none
    expect(rulesOf('t052.tabu.json', '[1,null,"x",[]]').entries).toEqual([])
  })
})
