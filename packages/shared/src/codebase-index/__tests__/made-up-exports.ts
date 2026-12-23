/**
 * Made-up exports of platforms (DBR-9): the purchasing of a company that does not exist, as an administrator would export it
 * from ServiceNow, from Power Platform and from SAP. The people in them are made up too, with addresses in `.test`: none of
 * their names may be in what is made of a file.
 */
import { strToU8, zipSync, type Zippable } from 'fflate'

/** Who created and changed everything in the exports. */
export const PEOPLE = ['mara.lindqvist', 'Mara Lindqvist', 'tom.okafor', 'Tom Okafor', 'LINDQVISTM', 'mara.lindqvist@northwind-mills.test'] as const

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** An id of 32 signs, always the same for a name. */
export const idOf = (name: string): string => {
  let [a, b] = [0x811c9dc5, 0x1000193]
  for (const c of name) {
    a = Math.imul(a ^ c.codePointAt(0)!, 0x01000193) >>> 0
    b = Math.imul(b + c.codePointAt(0)!, 0x85ebca6b) >>> 0
  }
  return [a, b, a ^ b, Math.imul(a, 31) >>> 0].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('')
}

// ── ServiceNow ──────────────────────────────────────────────────────────────

type Value = string | boolean | number | { value: string; shown: string }
/** A record as ServiceNow writes it, with who made it. `id`: the name that its id is made of. */
export function record(table: string, id: string, fields: Record<string, Value>, action = 'INSERT_OR_UPDATE'): string {
  const all: Record<string, Value> = {
    ...fields,
    sys_class_name: table,
    sys_created_by: 'mara.lindqvist',
    sys_created_on: '2026-10-02 08:14:09',
    sys_id: idOf(id),
    sys_name: String(typeof fields.name === 'string' ? fields.name : id),
    ...(fields.sys_scope === undefined ? { sys_scope: { value: 'global', shown: 'Global' } } : {}),
    sys_updated_by: 'tom.okafor',
    sys_updated_on: '2026-11-02 16:40:51',
  }
  const lines = Object.entries(all).map(([name, value]) => (typeof value === 'object' ? `<${name} display_value="${escape(value.shown)}"${name === 'sys_scope' || name === 'sys_package' ? ` source="${escape(value.value)}"` : ''}>${escape(value.value)}</${name}>` : `<${name}>${escape(String(value))}</${name}>`))
  return `<${table} action="${action}">${lines.join('')}</${table}>`
}

/** An update set as "Export to XML" saves it: each record in a payload of its own. */
export function updateSet(name: string, records: readonly string[], day = '2026-11-03 09:12:44'): string {
  const updates = records.map((r, i) => {
    const payload = `<?xml version="1.0" encoding="UTF-8"?><record_update table="${/^<(\w+)/.exec(r)![1]}">${r}</record_update>`
    return `<sys_update_xml action="INSERT_OR_UPDATE"><action>${/action="DELETE"/.test(r) ? 'DELETE' : 'INSERT_OR_UPDATE'}</action><category>customer</category><comments/><name>update_${i}</name><payload><![CDATA[${payload}]]></payload><sys_created_by>mara.lindqvist</sys_created_by><sys_id>${idOf(`update ${i}`)}</sys_id><sys_updated_by>tom.okafor</sys_updated_by><target_name>${i}</target_name></sys_update_xml>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?><unload unload_date="${day}">
<sys_remote_update_set action="INSERT_OR_UPDATE"><application display_value="Global">global</application><description>What purchasing asked for in October.</description><name>${escape(name)}</name><state>loaded</state><sys_created_by>mara.lindqvist</sys_created_by><sys_id>${idOf(name)}</sys_id><sys_updated_by>tom.okafor</sys_updated_by></sys_remote_update_set>
${updates.join('\n')}
</unload>
`
}

const T = 'u_purchase_request'
/** Labels of the table and its fields, which ServiceNow delivers with each of them. */
export const LABELS: readonly string[] = [
  record('sys_documentation', 'label table', { name: T, element: 'NULL', language: 'en', label: 'Purchase request' }),
  record('sys_documentation', 'label amount', { name: T, element: 'u_amount', language: 'en', label: 'Amount' }),
  record('sys_documentation', 'label center', { name: T, element: 'u_cost_center', language: 'en', label: 'Cost center' }),
  record('sys_choice', 'choice 3', { name: T, element: 'state', language: 'en', label: 'Waits for approval', value: '3' }),
]
/** What a page looks like and what it says in another language: no rule. */
export const LAYOUT_AND_TRANSLATIONS: readonly string[] = [
  record('sys_ui_section', 'section', { name: T, view: { value: idOf('default view'), shown: 'Default view' }, caption: 'Purchase request' }),
  record('sys_ui_element', 'element 1', { element: 'u_amount', position: '0', sys_ui_section: idOf('section'), type: '' }),
  record('sys_ui_element', 'element 2', { element: 'u_cost_center', position: '1', sys_ui_section: idOf('section'), type: '' }),
  record('sys_ui_list', 'list', { name: T, view: 'Default view' }),
  record('sys_documentation', 'label amount de', { name: T, element: 'u_amount', language: 'de', label: 'Betrag' }),
  record('sys_translated_text', 'translated', { tablename: T, fieldname: 'u_cost_center', language: 'de', value: 'Pflichtfeld: Kostenstelle' }),
  record('sys_ui_message', 'message de', { key: 'Amount is mandatory', language: 'de', message: 'Betrag muss angegeben werden' }),
  record('sys_user', 'mara', { user_name: 'mara.lindqvist', name: 'Mara Lindqvist', email: 'mara.lindqvist@northwind-mills.test' }),
]

export const APPROVAL_WORKFLOW: readonly string[] = [
  record('wf_workflow', 'workflow', { name: 'Purchase approval', description: 'Every purchase request is approved once.', table: T }),
  record('wf_workflow_version', 'version', { name: 'Purchase approval', workflow: idOf('workflow'), table: T, published: true, active: true, checked_out_by: { value: idOf('mara'), shown: 'Mara Lindqvist' } }),
  record('wf_activity', 'begin', { name: 'Begin', workflow_version: idOf('version'), activity_definition: { value: idOf('def begin'), shown: 'Begin' } }),
  record('wf_activity', 'approve', { name: 'Ask the buyers', workflow_version: idOf('version'), activity_definition: { value: idOf('def approval'), shown: 'Approval - Group' } }),
  record('sys_variable_value', 'approve groups', { document: 'wf_activity', document_key: idOf('approve'), variable: { value: idOf('var groups'), shown: 'Groups' }, value: idOf('buyers') }),
  record('sys_variable_value', 'approve user', { document: 'wf_activity', document_key: idOf('approve'), variable: { value: idOf('var user'), shown: 'Users' }, value: idOf('mara') }),
  record('sys_user_group', 'buyers', { name: 'Buyers', manager: { value: idOf('mara'), shown: 'Mara Lindqvist' } }),
  record('wf_activity', 'finish', { name: 'End', workflow_version: idOf('version'), activity_definition: { value: idOf('def end'), shown: 'End' } }),
  record('wf_transition', 't1', { from: idOf('begin'), to: idOf('approve') }),
  record('wf_transition', 't2', { from: idOf('approve'), to: idOf('finish') }),
]
export const CONDITION = record('sys_script', 'amount limit', {
  name: 'Stop large requests without a cost center', collection: T, when: 'before', active: true, advanced: false, action_insert: true, action_update: true, action_delete: false,
  filter_condition: 'u_amount>10000^u_cost_centerISEMPTY^EQ', abort_action: true, add_message: true, message: '<p>Above 10,000 a cost center is needed. Ask <a href="mailto:mara.lindqvist@northwind-mills.test">mara.lindqvist@northwind-mills.test</a>.</p>',
})
export const MANDATORY = record('sys_dictionary', 'cost center', { name: T, element: 'u_cost_center', column_label: 'Cost center', internal_type: { value: 'string', shown: 'String' }, mandatory: true, read_only: false, unique: false, active: true, max_length: 40 })
const PLAIN_FIELD = record('sys_dictionary', 'amount', { name: T, element: 'u_amount', column_label: 'Amount', internal_type: { value: 'decimal', shown: 'Decimal' }, mandatory: false, read_only: false, unique: false, active: true })

/** A workflow, a condition and a field that must be filled in; and layout, translations and people. */
export const THREE_RULES = updateSet('Purchasing 4.2', [...APPROVAL_WORKFLOW, CONDITION, MANDATORY, PLAIN_FIELD, ...LABELS, ...LAYOUT_AND_TRANSLATIONS])

// ── Power Platform ──────────────────────────────────────────────────────────

const labels = (list: string, item: string, label: string, other = ''): string => `<${list}><${item} description="${escape(label)}" languagecode="1033" />${other ? `<${item} description="${escape(other)}" languagecode="1031" />` : ''}</${list}>`

export function column(name: string, label: string, required: 'none' | 'recommended' | 'required' | 'systemrequired', inside = ''): string {
  return `<attribute PhysicalName="${name}"><Type>nvarchar</Type><Name>${name}</Name><LogicalName>${name}</LogicalName><RequiredLevel>${required}</RequiredLevel><IsCustomField>1</IsCustomField>${inside}${labels('displaynames', 'displayname', label, `${label} (de)`)}${labels('Descriptions', 'Description', '')}</attribute>`
}
export const table = (name: string, label: string, columns: string, more = '', own = ''): string => `<Entity><Name LocalizedName="${escape(label)}" OriginalName="${escape(label)}">${name}</Name><EntityInfo><entity Name="${name}"${own}>${labels('LocalizedNames', 'LocalizedName', label)}<attributes>${columns}</attributes></entity></EntityInfo>${more}</Entity>`

export interface Automation {
  name: string
  category: '0' | '2' | '3' | '4' | '5' | '6'
  /** The file with its steps, and what is in it. */
  file: string
  text: string
  fields?: string
}
export const automation = (a: Automation): string => `<Workflow WorkflowId="{${idOf(a.name).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}}" Name="${escape(a.name)}">${a.file.endsWith('.json') ? `<JsonFileName>/Workflows/${a.file}</JsonFileName>` : `<XamlFileName>/Workflows/${a.file}</XamlFileName>`}<Type>1</Type><Subprocess>0</Subprocess><Category>${a.category}</Category><Mode>0</Mode><Scope>4</Scope><StateCode>1</StateCode><StatusCode>2</StatusCode>${a.fields ?? ''}<IntroducedVersion>1.0</IntroducedVersion>${labels('LocalizedNames', 'LocalizedName', a.name)}</Workflow>`

/** The package of a solution, as "Export" in Power Apps makes it. */
export function solution(of: { entities: string; automations?: readonly Automation[]; more?: string; managed?: boolean; day?: string; files?: Record<string, string> }): Uint8Array {
  const manifest = `<ImportExportXml version="9.2.24104.00186" SolutionPackageVersion="9.2" languagecode="1033" generatedBy="CrmLive" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><SolutionManifest><UniqueName>Purchasing</UniqueName>${labels('LocalizedNames', 'LocalizedName', 'Purchasing')}<Descriptions /><Version>1.2.0.5</Version><Managed>${of.managed ? 1 : 0}</Managed><Publisher><UniqueName>northwindmills</UniqueName>${labels('LocalizedNames', 'LocalizedName', 'Northwind Mills')}<EMailAddress>mara.lindqvist@northwind-mills.test</EMailAddress><CustomizationPrefix>nwm</CustomizationPrefix></Publisher><RootComponents><RootComponent type="1" schemaName="nwm_purchaserequest" behavior="0" /></RootComponents></SolutionManifest></ImportExportXml>`
  const customizations = `<ImportExportXml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Entities>${of.entities}</Entities><Roles></Roles><Workflows>${(of.automations ?? []).map(automation).join('')}</Workflows>${of.more ?? ''}<Languages><Language>1033</Language><Language>1031</Language></Languages></ImportExportXml>`
  const files: Zippable = { '[Content_Types].xml': strToU8('<Types />'), 'solution.xml': strToU8(manifest), 'customizations.xml': strToU8(customizations) }
  for (const a of of.automations ?? []) files[`Workflows/${a.file}`] = strToU8(a.text)
  for (const [name, text] of Object.entries(of.files ?? {})) files[name] = strToU8(text)
  return zipSync(files, { mtime: new Date(`${of.day ?? '2026-11-03'}T09:12:44`) })
}

export const FORMS_AND_VIEWS = `<FormXml><forms type="main"><systemform><formid>{1}</formid><form><tabs><tab><labels><label description="Mandatory data" languagecode="1033" /></labels><columns><column><sections><section><rows><row><cell><control id="nwm_amount" datafieldname="nwm_amount" /></cell></row></rows></section></sections></column></columns></tab></tabs></form></systemform></forms></FormXml><SavedQueries><savedqueries><savedquery><fetchxml><fetch><entity name="nwm_purchaserequest"><filter><condition attribute="nwm_state" operator="eq" value="2" /></filter></entity></fetch></fetchxml></savedquery></savedqueries></SavedQueries>`

const CHOICES = `<optionset Name="nwm_state"><OptionSetType>picklist</OptionSetType><options><option value="1">${labels('labels', 'label', 'Draft')}</option><option value="2">${labels('labels', 'label', 'Waits for approval')}</option></options></optionset>`
export const REQUEST_TABLE = table(
  'nwm_purchaserequest', 'Purchase request',
  [
    column('nwm_purchaserequestid', 'Purchase request', 'systemrequired'),
    column('nwm_amount', 'Amount', 'none'),
    column('nwm_costcenter', 'Cost center', 'required'),
    column('nwm_supplier', 'Supplier', 'recommended'),
    column('nwm_state', 'State', 'none', CHOICES),
  ].join(''),
  FORMS_AND_VIEWS,
)

/** A cloud flow with a decision, as Power Automate keeps it. */
export const APPROVAL_FLOW: Automation = {
  name: 'Approve large purchase requests', category: '5', file: 'Approvelargepurchaserequests-5B0C2E4A-0000-4000-8000-00155D000001.json',
  text: JSON.stringify({
    properties: {
      connectionReferences: { shared_commondataserviceforapps: { api: { name: 'shared_commondataserviceforapps' } } },
      definition: {
        $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
        parameters: { $authentication: { defaultValue: {}, type: 'SecureObject' } },
        triggers: {
          When_a_request_is_added: {
            type: 'OpenApiConnectionWebhook',
            inputs: {
              host: { connectionName: 'shared_commondataserviceforapps', operationId: 'SubscribeWebhookTrigger', apiId: '/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps' },
              parameters: { 'subscriptionRequest/message': 1, 'subscriptionRequest/entityname': 'nwm_purchaserequest', 'subscriptionRequest/scope': 4 },
              authentication: "@parameters('$authentication')",
            },
          },
        },
        actions: {
          Is_it_a_large_request: {
            type: 'If',
            expression: { and: [{ greater: ["@triggerOutputs()?['body/nwm_amount']", 10000] }, { equals: ["@triggerOutputs()?['body/nwm_state']", 2] }] },
            actions: {
              Ask_the_manager: {
                type: 'OpenApiConnectionWebhook',
                inputs: {
                  host: { connectionName: 'shared_approvals', operationId: 'StartAndWaitForAnApproval', apiId: '/providers/Microsoft.PowerApps/apis/shared_approvals' },
                  parameters: { approvalType: 'Basic', 'WebhookApprovalCreationInput/title': "Request @{triggerOutputs()?['body/nwm_name']}", 'WebhookApprovalCreationInput/assignedTo': 'mara.lindqvist@northwind-mills.test' },
                },
                runAfter: {},
              },
            },
            else: {
              actions: {
                Approve_it: {
                  type: 'OpenApiConnection',
                  inputs: {
                    host: { connectionName: 'shared_commondataserviceforapps', operationId: 'UpdateRecord', apiId: '/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps' },
                    parameters: { entityName: 'nwm_purchaserequests', recordId: "@triggerOutputs()?['body/nwm_purchaserequestid']", 'item/nwm_state': 1 },
                  },
                  runAfter: {},
                },
              },
            },
            runAfter: {},
          },
        },
      },
    },
    schemaVersion: '1.0.0.0',
  }),
}

const activity = (type: string, name: string, args: Record<string, string>, properties = ''): string => {
  const assembly = `Microsoft.Crm.Workflow.Activities.${type}, Microsoft.Crm.Workflow, Version=9.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35`
  return `<mxswa:ActivityReference AssemblyQualifiedName="${assembly}" DisplayName="${escape(name)}"><mxswa:ActivityReference.Arguments>${Object.entries(args).map(([key, value]) => `<InArgument x:TypeArguments="x:Object" x:Key="${key}">${escape(value)}</InArgument>`).join('')}</mxswa:ActivityReference.Arguments>${properties ? `<mxswa:ActivityReference.Properties>${properties}</mxswa:ActivityReference.Properties>` : ''}</mxswa:ActivityReference>`
}
const xaml = (body: string): string => `<?xml version="1.0" encoding="utf-16"?><Activity x:Class="XrmWorkflow0" xmlns="http://schemas.microsoft.com/netfx/2009/xaml/activities" xmlns:mcwb="clr-namespace:Microsoft.Crm.Workflow.BusinessRules;assembly=Microsoft.Crm.Workflow" xmlns:mcwc="clr-namespace:Microsoft.Crm.Workflow.ClientActivities;assembly=Microsoft.Crm.Workflow" xmlns:mxs="clr-namespace:Microsoft.Xrm.Sdk;assembly=Microsoft.Xrm.Sdk" xmlns:mxswa="clr-namespace:Microsoft.Xrm.Sdk.Workflow.Activities;assembly=Microsoft.Xrm.Sdk.Workflow" xmlns:scg="clr-namespace:System.Collections.Generic;assembly=mscorlib" xmlns:sco="clr-namespace:System.Collections.ObjectModel;assembly=mscorlib" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"><x:Members><x:Property Name="InputEntities" Type="InArgument(scg:IDictionary(x:String, mxs:Entity))" /></x:Members><mxswa:Workflow>${body}</mxswa:Workflow></Activity>`
/** A comparison as a business rule writes it: the column is taken, the value is made, both are compared. */
const compared = (step: string, col: string, operator: string, value: string, type: string): string => [
  `<mxswa:GetEntityProperty Attribute="${col}" Entity="[InputEntities(&quot;primaryEntity&quot;)]" EntityName="nwm_purchaserequest" Value="[${step}_2]"><mxswa:GetEntityProperty.TargetType><InArgument x:TypeArguments="s:Type" /></mxswa:GetEntityProperty.TargetType></mxswa:GetEntityProperty>`,
  activity('EvaluateExpression', 'EvaluateExpression', { ExpressionOperator: 'CreateCrmType', Parameters: `[New Object() { Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.${type}, "${value}", "${type}" }]`, Result: `[${step}_3]` }),
  activity('EvaluateCondition', 'EvaluateCondition', { ConditionOperator: operator, Parameters: `[New Object() { ${step}_3 }]`, Operand: `[${step}_2]`, Result: `[${step}_condition]` }),
].join('')

/** "If the amount is above 10,000, the reason must be filled in and is shown." */
export const REASON_RULE: Automation = {
  name: 'Ask for a reason', category: '2', file: 'Askforareason-5B0C2E4A-0000-4000-8000-00155D000002.xaml', fields: '<PrimaryEntity>nwm_purchaserequest</PrimaryEntity><ProcessTriggerScope>1</ProcessTriggerScope>',
  text: xaml(activity('ConditionSequence', 'ConditionStep1: Above the limit', { Wait: 'False' }, [
    `<sco:Collection x:TypeArguments="Variable" x:Key="Variables"><Variable x:TypeArguments="x:Boolean" Default="False" Name="ConditionBranchStep2_condition" /></sco:Collection>`,
    `<sco:Collection x:TypeArguments="Activity" x:Key="Activities">${compared('ConditionBranchStep2', 'nwm_amount', 'GreaterThan', '10000', 'Money')}${activity('ConditionBranch', 'ConditionBranchStep2', { Condition: '[ConditionBranchStep2_condition]' }, [
      `<mxswa:ActivityReference x:Key="Then" AssemblyQualifiedName="Microsoft.Crm.Workflow.Activities.Composite, Microsoft.Crm.Workflow, Version=9.0.0.0" DisplayName="ConditionBranchStep2"><mxswa:ActivityReference.Properties><sco:Collection x:TypeArguments="Activity" x:Key="Activities"><Sequence DisplayName="SetFieldRequiredLevelStep3"><mcwc:SetFieldRequiredLevel ControlId="nwm_supplier" ControlType="standard" Entity="[InputEntities(&quot;primaryEntity&quot;)]" EntityName="nwm_purchaserequest" RequiredLevel="Required" /></Sequence><Sequence DisplayName="SetVisibilityStep4"><mcwc:SetVisibility ControlId="nwm_supplier" ControlType="standard" EntityName="nwm_purchaserequest" IsVisible="True" /></Sequence></sco:Collection></mxswa:ActivityReference.Properties></mxswa:ActivityReference>`,
      `<x:Null x:Key="Else" />`,
    ].join(''))}</sco:Collection>`,
    `<x:Boolean x:Key="ContainsElseBranch">False</x:Boolean>`,
  ].join(''))),
}

export const PURCHASING_SOLUTION = (): Uint8Array => solution({ entities: REQUEST_TABLE, automations: [APPROVAL_FLOW, REASON_RULE] })

// ── SAP ─────────────────────────────────────────────────────────────────────

/** Tolerances of invoice verification as abapGit writes the rows of a table. */
export const TOLERANCES_JSON = `${JSON.stringify([
  { MANDT: '100', BUKRS: '1000', TOLSL: 'PP', WAERS: 'EUR', WERT1: '0.00', XW1JA: '', XW1NE: 'X', WERT2: '50.00', XW2JA: 'X', XW2NE: '', PROZ1: '0.00', XP1JA: '', XP1NE: 'X', PROZ2: '5.00', XP2JA: 'X', XP2NE: '' },
  { MANDT: '100', BUKRS: '1000', TOLSL: 'ST', WAERS: 'EUR', WERT1: '0.00', XW1JA: '', XW1NE: 'X', WERT2: '10.00', XW2JA: 'X', XW2NE: '', PROZ1: '0.00', XP1JA: '', XP1NE: 'X', PROZ2: '0.00', XP2JA: '', XP2NE: 'X' },
], null, 2)}\n`
/** A table of the company's own: what its fields mean stands in a program. */
export const LIMITS_JSON = `${JSON.stringify([
  { MANDT: '100', WERKS: '1000', LIMIT_EUR: '10000.00', RELEASE_CODE: 'M1', AENAM: 'LINDQVISTM', AEDAT: '20261102' },
  { MANDT: '100', WERKS: '2000', LIMIT_EUR: '2500.00', RELEASE_CODE: 'M2', AENAM: 'LINDQVISTM', AEDAT: '20261102' },
], null, 2)}\n`
