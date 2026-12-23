/**
 * An export of ServiceNow in words (DBR-9): an update set saved as XML, a list exported as XML, or a file of an application
 * that is kept in Git. Each of them holds records of the platform's own tables, and every table has its fields:
 *
 * - `sys_script` (business rules), `sys_ui_policy` and `sys_data_policy2` with their actions, mandatory, read-only and computed
 *   fields of `sys_dictionary`, `sys_security_acl`, assignment rules, SLAs, notifications, client scripts, UI actions, jobs;
 * - the catalog's variables and policies;
 * - workflows (`wf_*`) and the flows of Flow Designer (`sys_hub_*`), with their steps in order (servicenow-flows.ts).
 *
 * An update set wraps each record in a `sys_update_xml`, whose `payload` is an XML text of its own. What is known of the
 * format is written down in docs/cloud/platform-exports.md. Browser-safe and free of Node imports.
 */
import { attributesOf, checkedXml, childOf, textOf, type XmlElement } from '../../xml-elements.ts'
import { readFlow, readWorkflow } from './servicenow-flows.ts'
import { field, isOff, isTrue, lengthWords, NowRecords, originOf, ownScript, plainText, sets, shown, type NowRecord } from './servicenow-records.ts'
import { alsoIf, exportText, quotedName, small, unreadExport, type ExportObject } from './words.ts'

const HEAD_CHARS = 2_000
/** Whether a file is an export of ServiceNow, by its first element. */
export const isServiceNow = (text: string): boolean => {
  const head = text.slice(0, HEAD_CHARS)
  return /<unload\s[^<>]*\bunload_date\s*=/.test(head) || /<record_update(?:\s[^<>]*)?>\s*<[a-z]\w*\s[^<>]*\baction\s*=/.test(head)
}

/** The text that stands for an export of ServiceNow: its words. */
export function serviceNowText(text: string): string {
  const xml = checkedXml(text)
  if ('problem' in xml) return unreadExport('ServiceNow', xml.problem)
  return new ServiceNowExport(xml.root).words()
}

// ── the words ───────────────────────────────────────────────────────────────

/** Tables without a rule, by what people call what is in them: how a page looks, texts in other languages, people. */
const WITHOUT_RULES: Readonly<Record<string, string>> = {
  sys_ui_section: 'form layout', sys_ui_element: 'form layout', sys_ui_form: 'form layout', sys_ui_form_section: 'form layout', sys_ui_formatter: 'form layout',
  sys_ui_list: 'list layout', sys_ui_list_element: 'list layout', sys_ui_related_list: 'list layout', sys_ui_related_list_entry: 'list layout', sys_ui_view: 'view',
  sys_ui_style: 'style', sys_ui_theme: 'style', sys_app_application: 'menu', sys_app_module: 'menu', sys_portal_page: 'page layout', sys_grid_canvas: 'dashboard',
  sys_translated: 'translation', sys_translated_text: 'translation', sys_ui_message: 'translation', sys_documentation: 'field label',
  sys_user: 'person', sys_user_grmember: 'person', sys_user_has_role: 'person', sys_user_group: 'group', sys_user_role: 'role',
  sys_choice: 'choice', sys_choice_set: 'choice', sys_db_object: 'table', sys_dictionary: 'field', sys_dictionary_override: 'field',
  sys_scope: 'application', sys_app: 'application', sys_package: 'application', sys_attachment: 'attachment', sys_attachment_doc: 'attachment', item_option_new: 'catalog variable',
  sys_properties: 'property of type password',
}
/** Records that say something only beside the one they belong to. */
const PARTS: ReadonlySet<string> = new Set([
  'sys_ui_policy_action', 'sys_ui_policy_rl_action', 'sys_data_policy_rule', 'catalog_ui_policy_action', 'sys_security_acl_role', 'sys_variable_value', 'sys_remote_update_set', 'sys_update_xml',
  'wf_workflow_version', 'wf_activity', 'wf_condition', 'wf_transition', 'wf_stage', 'wf_estimated_runtime_config', 'wf_activity_variable',
  'sys_hub_trigger_instance', 'sys_hub_trigger_instance_v2', 'sys_hub_action_instance', 'sys_hub_action_instance_v2', 'sys_hub_flow_logic', 'sys_hub_flow_logic_instance_v2', 'sys_hub_sub_flow_instance', 'sys_hub_sub_flow_instance_v2',
  'sys_hub_flow_snapshot', 'sys_hub_flow_version', 'sys_hub_flow_input', 'sys_hub_flow_output', 'sys_hub_flow_variable', 'sys_hub_flow_block', 'sys_hub_flow_component', 'sys_hub_pill_compound', 'sys_hub_alias_mapping', 'sys_element_mapping', 'sys_complex_object',
  'sys_flow_record_trigger', 'sys_flow_timer_trigger', 'sys_flow_cat_variable',
])

class ServiceNowExport extends NowRecords {
  private readonly unread = new Map<string, number>()
  private readonly without = new Map<string, number>()
  private readonly used = new Set<NowRecord>()

  constructor(private readonly root: XmlElement) {
    super(root)
  }

  // ── the whole ──

  words(): string {
    const set = childOf(this.root, 'sys_remote_update_set')
    const day = /^\d{4}-\d\d-\d\d/.exec(attributesOf(this.root).get('unload_date') ?? '')?.[0] ?? null
    const what = set
      ? `update set ${quotedName(textOf(set, 'name'))}`
      : this.root.name === 'record_update' ? 'a file of an application' : 'a list of records'
    const objects = this.records.flatMap(record => (record.removed ? [] : this.objectOf(record)))
    // an action whose policy is not in the export was changed alone
    for (const [table, make] of [['sys_ui_policy_action', this.uiPolicy], ['sys_data_policy_rule', this.dataPolicy], ['catalog_ui_policy_action', this.catalogPolicy]] as const) {
      const alone = this.inTable(table).filter(r => !r.removed && !this.used.has(r))
      const name = table === 'sys_data_policy_rule' ? 'sys_data_policy' : 'ui_policy'
      for (const policy of new Set(alone.map(r => field(r, name)))) objects.push(...make.call(this, null, alone.filter(r => field(r, name) === policy)))
    }
    return exportText({ platform: 'ServiceNow', what, day, notes: this.notes(set), objects })
  }

  private notes(set: XmlElement | undefined): string[] {
    const listed = (counts: ReadonlyMap<string, number>) => [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name, n]) => `${name} (${n})`).join(', ')
    const removed = this.records.filter(r => r.removed && !PARTS.has(r.table) && WITHOUT_RULES[r.table] === undefined)
    return [
      ...(textOf(set, 'description').trim() ? [`Note: ${textOf(set, 'description')}`] : []),
      ...(this.without.size > 0 ? [`Also in it, without a rule: ${listed(this.without)}.`] : []),
      ...(this.unread.size > 0 ? [`Also in it, and not read here (tables of ServiceNow): ${listed(this.unread)}. What they do is seen in ServiceNow only.`] : []),
      ...(removed.length > 0 ? [`Taken away by it: ${removed.slice(0, 50).map(r => `${r.table} ${field(r, 'name') ? quotedName(field(r, 'name')) : r.id}`).join(', ')}${removed.length > 50 ? ` and ${removed.length - 50} more` : ''}.`] : []),
      ...(this.damaged > 0 ? [`${this.damaged === 1 ? 'One record' : `${this.damaged} records`} of it could not be read, because their XML is damaged.`] : []),
    ]
  }

  private count(of: Map<string, number>, name: string): ExportObject[] {
    of.set(name, (of.get(name) ?? 0) + 1)
    return []
  }

  private objectOf(record: NowRecord): ExportObject[] {
    const read = READERS[record.table]
    if (read) {
      const objects = read(this, record)
      if (objects) return objects
    }
    if (PARTS.has(record.table)) return []
    const without = WITHOUT_RULES[record.table]
    return without ? this.count(this.without, without) : this.count(this.unread, record.table)
  }

  /** What every object has; `about`: the table and the field it is on. */
  object(record: NowRecord, what: string, name: string, on: { table?: string; field?: string; words?: string }, rest: Partial<ExportObject>): ExportObject {
    return {
      what,
      name,
      ...(on.words ? { on: on.words } : on.table ? { on: this.table(on.table) } : {}),
      origin: originOf(record, on.table ?? '', on.field ?? ''),
      type: record.table,
      id: record.id,
      ...(isOff(record) ? { off: 'inactive' } : {}),
      note: field(record, 'description'),
      ...rest,
    }
  }

  // ── policies: fields that must be filled in, are locked or hidden while a condition holds ──

  private policyActions(actions: readonly NowRecord[], table: string, named: (action: NowRecord) => string): string[] {
    const out: string[] = []
    for (const [name, yes, no] of [['mandatory', 'must be filled in', 'may be left empty'], ['disabled', 'cannot be changed', 'can be changed'], ['visible', 'is shown', 'is hidden']] as const) {
      for (const [value, words] of [['true', yes], ['false', no]] as const) {
        const fields = actions.filter(a => field(a, name) === value).map(named)
        if (fields.length > 0) out.push(`${fields.join(', ')} ${fields.length > 1 ? words.replace(/^is /, 'are ') : words}`)
      }
    }
    for (const action of actions) {
      this.used.add(action)
      if (isTrue(action, 'cleared')) out.push(`${named(action)} is emptied`)
      if (field(action, 'value')) out.push(`${named(action)} is set to ${this.set(table, field(action, 'field'), field(action, 'value'))}`)
      if (field(action, 'field_message')) out.push(`${named(action)} shows "${field(action, 'field_message')}"`)
    }
    return out
  }

  uiPolicy(policy: NowRecord | null, alone: readonly NowRecord[] = []): ExportObject[] {
    const actions = policy ? this.partsOf('sys_ui_policy_action', 'ui_policy', policy.id) : alone
    const table = policy ? field(policy, 'table') : field(actions[0]!, 'table')
    return this.policy(policy, actions, table, {
      what: 'UI policy', actions: a => this.field(table, field(a, 'field')), title: 'short_description', condition: 'conditions', of: 'ui_policy', where: `a form of ${this.table(table)} is open`, on: { table },
    })
  }

  dataPolicy(policy: NowRecord | null, alone: readonly NowRecord[] = []): ExportObject[] {
    const actions = policy ? this.partsOf('sys_data_policy_rule', 'sys_data_policy', policy.id) : alone
    const table = policy ? field(policy, 'model_table') : field(actions[0]!, 'table')
    const also = policy ? [...(isTrue(policy, 'apply_import_set') || isTrue(policy, 'enforce_import') ? ['imports'] : []), ...(isTrue(policy, 'apply_soap') || isTrue(policy, 'enforce_soap') ? ['web services'] : [])] : []
    return this.policy(policy, actions, table, {
      what: 'Data policy', actions: a => this.field(table, field(a, 'field')), title: 'short_description', condition: 'conditions', of: 'sys_data_policy', where: `a record of ${this.table(table)} is saved`, on: { table },
      ...(also.length > 0 ? { more: `It holds for ${also.join(' and ')} too.` } : {}),
    })
  }

  catalogPolicy(policy: NowRecord | null, alone: readonly NowRecord[] = []): ExportObject[] {
    const actions = policy ? this.partsOf('catalog_ui_policy_action', 'ui_policy', policy.id) : alone
    const item = policy ? shown(policy, 'catalog_item') || shown(policy, 'variable_set') : shown(actions[0]!, 'catalog_item')
    const variable = (a: NowRecord): string => {
      const id = field(a, 'catalog_variable').replace(/^(?:IO|ni\.VE|IV):?/, '')
      const own = this.records.find(r => r.table === 'item_option_new' && r.id === id)
      return own ? variableName(own) : shown(a, 'catalog_variable') || field(a, 'variable') || `the variable ${id}`
    }
    return this.policy(policy, actions, '', {
      what: 'Catalog UI policy', actions: variable, title: 'short_description', condition: 'catalog_conditions', of: 'ui_policy', where: `somebody orders ${item ? quotedName(item) : 'the item'}`, on: { words: item ? `the catalog item ${item}` : '' },
    })
  }

  private policy(
    policy: NowRecord | null, actions: readonly NowRecord[], table: string,
    of: { what: string; actions: (a: NowRecord) => string; title: string; condition: string; of: string; where: string; on: { table?: string; words?: string }; more?: string },
  ): ExportObject[] {
    const does = this.policyActions(actions, table, of.actions)
    const record = policy ?? actions[0]!
    const condition = policy ? this.catalogNames(this.condition(policy, of.condition, table)) : `the condition of the policy ${quotedName(shown(record, of.of) || field(record, of.of))} holds, which is not in this export`
    const scripts = policy && isTrue(policy, 'run_scripts')
      ? [{ what: 'Script while the condition holds', text: ownScript(field(policy, 'script_true')) }, { what: 'Script while it does not', text: ownScript(field(policy, 'script_false')) }].filter(s => s.text)
      : []
    if (scripts.length > 0) does.push('the script below runs')
    return [
      this.object(record, of.what, policy ? field(policy, of.title) : shown(record, of.of) || 'a policy that is not in this export', { ...of.on, ...(of.on.table ? { table } : {}) }, {
        when: `${of.where}${alsoIf(condition)}`,
        ...(does.length > 0 ? { then: does.join('; ') } : { more: ['It does nothing: no action of it is in this export.'] }),
        ...(does.length > 0 && (of.more || (policy && isTrue(policy, 'reverse_if_false'))) ? { more: [...(of.more ? [of.more] : []), ...(policy && isTrue(policy, 'reverse_if_false') ? ['Otherwise the opposite: what must be filled in may be left empty, what is hidden is shown.'] : [])] } : {}),
        code: scripts,
      }),
    ]
  }

  /** A condition on variables of the catalog, `IO:<id>`, with their names. */
  private catalogNames(condition: string): string {
    return condition.replace(/\bIO:([0-9a-f]{32})/g, (all, id: string) => {
      const own = this.records.find(r => r.table === 'item_option_new' && r.id === id)
      return own ? variableName(own) : all
    })
  }
}

/** `created, updated or deleted`, of the ticks a rule has. */
function changes(record: NowRecord): string {
  const said = ([['action_insert', 'created'], ['insert', 'created'], ['action_update', 'updated'], ['update', 'updated'], ['action_delete', 'deleted'], ['delete', 'deleted'], ['action_query', 'looked up']] as const).filter(([name]) => isTrue(record, name)).map(([, words]) => words)
  return said.length > 1 ? `${said.slice(0, -1).join(', ')} or ${said[said.length - 1]}` : (said[0] ?? '')
}

/** When a business rule runs, by its field `when`. */
const MOMENTS: Readonly<Record<string, string>> = {
  before: 'before it is saved', after: 'right after it is saved', async: 'in the background after it is saved', async_deprecated: 'in the background after it is saved', display: 'before it is shown', before_display: 'before it is shown',
}

/** A variable of the catalog as people see it, with its name. */
const variableName = (r: NowRecord): string => (field(r, 'question_text') ? `${field(r, 'question_text')} (${field(r, 'name')})` : field(r, 'name'))

/** What the record of a table says; null when it says no rule. */
const READERS: Readonly<Record<string, (x: ServiceNowExport, r: NowRecord) => ExportObject[] | null>> = {
  sys_script: (x, r) => {
    const table = field(r, 'collection')
    const script = isTrue(r, 'advanced') || !r.fields.has('advanced') ? ownScript(field(r, 'script')) : ''
    const when = [x.condition(r, 'filter_condition', table), isTrue(r, 'advanced') || !r.fields.has('advanced') ? field(r, 'condition').trim() && `the script \`${field(r, 'condition').trim()}\` is true` : ''].filter(Boolean)
    const roles = field(r, 'role_conditions').split(',').filter(Boolean).map(id => (x.knows(id) ? x.record(id) : id))
    if (roles.length > 0) when.push(`the person has the role ${roles.join(' or ')}`)
    const message = isTrue(r, 'add_message') ? plainText(field(r, 'message')) : ''
    const then = [
      ...(isTrue(r, 'abort_action') ? ['the change is not saved'] : []),
      ...sets(x, table, field(r, 'template')),
      ...(script ? ['the script below runs'] : []),
      ...(message ? ['a message is shown'] : []),
    ]
    const moment = MOMENTS[field(r, 'when')]
    return [
      x.object(r, 'Business rule', field(r, 'name'), { table }, {
        when: `a record of ${x.table(table)} is ${changes(r) || 'changed'}${moment ? `, ${moment}` : ''}${when.map(alsoIf).join('')}`,
        ...(then.length > 0 ? { then: then.join('; ') } : { more: ['It does nothing.'] }),
        message,
        code: [{ what: 'Script', text: script }],
      }),
    ]
  },
  sys_ui_policy: (x, r) => x.uiPolicy(r),
  sys_data_policy2: (x, r) => x.dataPolicy(r),
  catalog_ui_policy: (x, r) => x.catalogPolicy(r),
  sys_dictionary: (x, r) => fieldRule(x, r, field(r, 'name'), name => isTrue(r, name), name => field(r, name)),
  sys_dictionary_override: (x, r) => fieldRule(x, r, field(r, 'name'), name => isTrue(r, `${name}_override`) && isTrue(r, name), name => (isTrue(r, `${name}_override`) ? field(r, name) : '')),
  item_option_new: (x, r) => {
    if (!isTrue(r, 'mandatory') && !isTrue(r, 'read_only')) return null
    const item = shown(r, 'cat_item') || shown(r, 'variable_set')
    return [
      x.object(r, isTrue(r, 'mandatory') ? 'Mandatory variable' : 'Locked variable', field(r, 'question_text') || field(r, 'name'), { words: item ? `the catalog item ${item}` : '' }, {
        when: `somebody orders ${item ? quotedName(item) : 'the item'}`,
        then: `${variableName(r)} ${[...(isTrue(r, 'mandatory') ? ['must be filled in'] : []), ...(isTrue(r, 'read_only') ? ['cannot be changed'] : [])].join(' and ')}`,
      }),
    ]
  },
  sys_security_acl: (x, r) => {
    const [table = '', name = ''] = field(r, 'name').split('.')
    const isRecord = (shown(r, 'type') || field(r, 'type') || 'record') === 'record'
    const what = isRecord ? `${name && name !== '*' ? `the field ${x.field(table, name)} of ` : name === '*' ? 'any field of ' : ''}${x.table(table)}` : quotedName(field(r, 'name'))
    const roles = x.partsOf('sys_security_acl_role', 'sys_security_acl', r.id).map(role => shown(role, 'sys_user_role') || field(role, 'sys_user_role'))
    const condition = x.condition(r, 'condition', table)
    const script = isTrue(r, 'advanced') || !r.fields.has('advanced') ? ownScript(field(r, 'script')) : ''
    const needs = [...(roles.length > 0 ? [`with the role ${roles.map(quotedName).join(' or ')}`] : []), ...(condition ? [`while ${condition}`] : []), ...(script ? ['when the script below says so'] : [])]
    const denied = field(r, 'decision_type') === 'deny'
    return [
      x.object(r, 'Access rule', `${field(r, 'name')}: ${shown(r, 'operation') || field(r, 'operation')}`, isRecord ? { table, field: name } : {}, {
        when: `somebody wants to ${VERBS[field(r, 'operation')] ?? (shown(r, 'operation') || field(r, 'operation') || 'use')} ${what}`,
        then: denied ? `it is refused ${needs.join(', and ') || 'to everyone'}` : `it is allowed ${needs.length > 0 ? `only ${needs.join(', and ')}` : 'to everyone'}`,
        ...(isTrue(r, 'admin_overrides') ? { more: ['An administrator may always.'] } : {}),
        code: [{ what: 'Script', text: script }],
      }),
    ]
  },
  sysrule_assignment: (x, r) => {
    const table = field(r, 'table') || 'incident'
    const script = ownScript(field(r, 'script'))
    const to = [
      ...(field(r, 'group') ? [`to the ${x.groups(field(r, 'group'))[0]}`] : []),
      ...(field(r, 'user') ? ['to a named person'] : []),
      ...(script ? ['to whom the script below says'] : []),
    ]
    const condition = x.condition(r, 'condition', table)
    return [
      x.object(r, 'Assignment rule', field(r, 'name'), { table }, {
        when: `a record of ${x.table(table)} is assigned to nobody yet${alsoIf(condition)}`,
        ...(to.length > 0 ? { then: `it goes ${to.join(' and ')}` } : { more: ['It names nobody.'] }),
        code: [{ what: 'Script', text: script }],
      }),
    ]
  },
  contract_sla: (x, r) => {
    const table = field(r, 'collection')
    const [start, stop, pause, reset] = ['start_condition', 'stop_condition', 'pause_condition', 'reset_condition'].map(name => x.condition(r, name, table))
    const length = field(r, 'duration_type') ? `the time of ${quotedName(shown(r, 'duration_type') || field(r, 'duration_type'))}` : lengthWords(field(r, 'duration'))
    return [
      x.object(r, 'Service level', field(r, 'name'), { table }, {
        when: `a record of ${x.table(table)} is worked on${alsoIf(start!)}`,
        then: `${stop ? `it must come to ${stop}` : 'it must be done'} within ${length || 'no time that is said'}${shown(r, 'schedule') ? ` of ${quotedName(shown(r, 'schedule'))}` : ''}`,
        more: [...(pause ? [`The time stands still while ${pause}.`] : []), ...(reset ? [`It starts again when ${reset}.`] : [])],
      }),
    ]
  },
  sysevent_email_action: (x, r) => {
    const table = field(r, 'collection')
    const condition = x.condition(r, 'condition', table)
    const who = [
      ...field(r, 'recipient_fields').split(',').filter(Boolean).map(name => `whom ${x.field(table, name)} names`),
      ...x.groups(field(r, 'recipient_groups')).map(g => `the ${g}`),
      ...(field(r, 'recipient_users') ? ['named persons'] : []),
      ...(isTrue(r, 'event_parm_1') || isTrue(r, 'event_parm_2') ? ['whom the event names'] : []),
    ]
    const starts = field(r, 'event_name') && !changes(r) ? `the event "${field(r, 'event_name')}" is raised` : `a record of ${x.table(table)} is ${changes(r) || 'changed'}`
    return [
      x.object(r, 'Notification', field(r, 'name'), { table }, {
        when: `${starts}${alsoIf(condition)}`,
        then: `an e-mail goes to ${who.join(', ') || 'nobody that is said'}`,
        message: plainText(field(r, 'subject')),
        code: [{ what: 'Script', text: ownScript(field(r, 'advanced_condition')) }],
      }),
    ]
  },
  sys_script_client: (x, r) => clientScript(x, r, 'Client script', { table: field(r, 'table') }, `a form of ${x.table(field(r, 'table'))}`, x.field(field(r, 'table'), field(r, 'field'))),
  catalog_script_client: (x, r) => {
    const item = shown(r, 'cat_item') || shown(r, 'variable_set')
    return clientScript(x, r, 'Catalog client script', { words: item ? `the catalog item ${item}` : '' }, `the form of ${item ? quotedName(item) : 'the item'}`, shown(r, 'cat_variable') || 'a variable')
  },
  sys_ui_action: (x, r) => {
    const table = field(r, 'table')
    const script = ownScript(field(r, 'script'))
    const condition = field(r, 'condition').trim()
    return [
      x.object(r, 'Button', field(r, 'name'), table && table !== 'global' ? { table } : {}, {
        when: `somebody presses it${condition ? `; it is there only while \`${condition}\` is true` : ''}`,
        ...(script ? { then: 'the script below runs' } : { more: ['It runs no script of its own.'] }),
        code: [{ what: 'Script', text: script }],
      }),
    ]
  },
  sysauto_script: (x, r) => {
    const script = ownScript(field(r, 'script'))
    const often = small(shown(r, 'run_type') || field(r, 'run_type')) || 'at times'
    const at = /(\d\d:\d\d):\d\d$/.exec(field(r, 'run_time'))?.[1]
    const condition = isTrue(r, 'conditional') ? ownScript(field(r, 'condition')) : ''
    return [
      x.object(r, 'Scheduled job', field(r, 'name'), {}, {
        when: `it is time: ${often}${/^period/.test(often) && field(r, 'run_period') ? `, every ${lengthWords(field(r, 'run_period'))}` : ''}${at && !/^period/.test(often) ? ` at ${at}` : ''}${condition ? ', and the condition below says so' : ''}`,
        ...(script ? { then: 'the script below runs' } : { more: ['It does nothing.'] }),
        code: [{ what: 'Condition', text: condition }, { what: 'Script', text: script }],
      }),
    ]
  },
  sys_script_include: (x, r) => [
    x.object(r, 'Script include', field(r, 'api_name') || field(r, 'name'), {}, { more: ['Other rules call this program.'], code: [{ what: 'Script', text: field(r, 'script') }] }),
  ],
  sys_properties: (x, r) => {
    if (/password/i.test(field(r, 'type')) || isTrue(r, 'is_private')) return null
    return [x.object(r, 'Setting', field(r, 'name'), {}, { more: [`${field(r, 'name')} = ${field(r, 'value') || '(empty)'}`, 'Programs read this value.'] })]
  },
  wf_workflow: (x, r) => readWorkflow(x, r),
  sys_hub_flow: (x, r) => readFlow(x, r),
}

const VERBS: Readonly<Record<string, string>> = { read: 'read', write: 'change', create: 'create', delete: 'delete', execute: 'run', list_edit: 'change in a list', report_on: 'report on', report_view: 'see a report on', personalize_choices: 'change the choices of' }

/** What a field asks for by itself, in the table's dictionary; null for a field without a rule. */
function fieldRule(x: ServiceNowExport, r: NowRecord, table: string, on: (name: string) => boolean, text: (name: string) => string): ExportObject[] | null {
  const name = field(r, 'element')
  if (!name || field(r, 'internal_type') === 'collection') return null
  const words = x.field(table, name)
  const computed = on('virtual') ? ownScript(text('calculation')) : ''
  const then = [
    ...(on('mandatory') ? [`${words} must be filled in`] : []),
    ...(on('read_only') ? [`${words} cannot be changed`] : []),
    ...(on('unique') ? [`no two records may have the same ${words}`] : []),
    ...(computed ? [`${words} is worked out by the script below`] : []),
  ]
  if (then.length === 0) return null
  const what = on('mandatory') ? 'Mandatory field' : on('read_only') ? 'Locked field' : on('unique') ? 'Unique field' : 'Computed field'
  const label = words.replace(/ \([^()]*\)$/, '')
  const start = text('default_value')
  return [
    x.object(r, what, label, { table, field: name }, {
      note: field(r, 'comments'),
      when: `a record of ${x.table(table)} is saved`,
      then: then.join('; '),
      more: start ? [`A new record starts with ${x.set(table, name, start)}.`] : [],
      code: [{ what: 'Script', text: computed }],
    }),
  ]
}

function clientScript(x: ServiceNowExport, r: NowRecord, what: string, on: { table?: string; words?: string }, form: string, changed: string): ExportObject[] {
  const script = ownScript(field(r, 'script'))
  const type = field(r, 'type')
  const when = type === 'onLoad' ? `${form} is opened` : type === 'onSubmit' ? `${form} is sent` : type === 'onCellEdit' ? `${changed} is changed in a list` : `${changed} is changed on ${form}`
  return [
    x.object(r, what, field(r, 'name'), on, { when, ...(script ? { then: 'the script below runs' } : { more: ['It does nothing.'] }), code: [{ what: 'Script', text: script }] }),
  ]
}
