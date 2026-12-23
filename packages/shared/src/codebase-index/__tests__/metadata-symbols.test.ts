/** CIX-7: what each kind of metadata file says of its rules, and which files hold none. The common ones are in platform-index.test.ts. */
import { describe, expect, it, test } from 'bun:test'
import { classifyPath, indexedMaxBytes, INDEXED_FILE_MAX_BYTES, leftOutLabel, METADATA_LABEL, SOURCE_FILE_MAX_BYTES } from '../file-rules.ts'
import { isMetadataWithoutRules, metadataPlatform, metadataSymbols, metadataWords } from '../metadata-symbols.ts'
import { extractSymbols } from '../symbols.ts'
import { ABAPGIT_FILES, SALESFORCE_FILES } from './made-up-platforms.ts'

const file = (root: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://soap.sforce.com/2006/04/metadata">\n${body}\n</${root}>\n`
const rules = (path: string, root: string, body: string) =>
  extractSymbols(path, file(root, body).split('\n')).map(s => `${s.kind} ${s.name}${s.of ? ` (${s.of})` : ''}${s.text ? `: ${s.text}` : ''}`)

describe('the rules of Salesforce', () => {
  test.each<[string, string, string, string[]]>([
    ['objects/Order__c/recordTypes/Export.recordType-meta.xml', 'RecordType',
      '<fullName>Export</fullName><active>false</active><label>Export order</label><picklistValues><picklist>Status__c</picklist><values><fullName>Draft</fullName><default>true</default></values><values><fullName>Customs</fullName><default>false</default></values></picklistValues>',
      ['rule Export (Order__c): Export order; Status__c: Draft (preset), Customs (not active)']],
    ['objects/Case/businessProcesses/Refund.businessProcess-meta.xml', 'BusinessProcess', '<isActive>true</isActive><values><fullName>New</fullName></values><values><fullName>Paid</fullName></values>', ['rule Refund (Case): New, Paid']],
    ['globalValueSets/Regions.globalValueSet-meta.xml', 'GlobalValueSet', '<customValue><fullName>N</fullName><default>false</default><label>North</label></customValue><masterLabel>Sales regions</masterLabel>', ['rule Regions: Sales regions: North (N)']],
    ['standardValueSets/CaseOrigin.standardValueSet-meta.xml', 'StandardValueSet', '<sorted>false</sorted><standardValue><fullName>Phone</fullName></standardValue><standardValue><fullName>Shop &amp; counter</fullName></standardValue>', ['rule CaseOrigin: Phone, Shop & counter']],
    ['escalationRules/Case.escalationRules-meta.xml', 'EscalationRules',
      '<escalationRule><fullName>Hospital first</fullName><active>false</active><ruleEntry><formula>Account.Vip__c</formula><escalationAction><assignedTo>Lead</assignedTo><minutesToEscalation>120</minutesToEscalation></escalationAction></ruleEntry><ruleEntry><escalationAction><minutesToEscalation>480</minutesToEscalation></escalationAction></ruleEntry></escalationRule>',
      ['rule Hospital first 1 (Case): Account.Vip__c → after 120 minutes to Lead (not active)', 'rule Hospital first 2 (Case): after 480 minutes (not active)']],
    ['matchingRules/Account.matchingRule-meta.xml', 'MatchingRules',
      '<matchingRules><fullName>Tax</fullName><booleanFilter>1 OR (2 AND 3)</booleanFilter><label>Same tax number</label><matchingRuleItems><fieldName>Tax__c</fieldName><matchingMethod>Exact</matchingMethod></matchingRuleItems><matchingRuleItems><fieldName>Name</fieldName><matchingMethod>CompanyName</matchingMethod></matchingRuleItems><matchingRuleItems><fieldName>City__c</fieldName><matchingMethod>Exact</matchingMethod></matchingRuleItems></matchingRules>',
      ['rule Same tax number (Account): Tax__c exact or (Name company name and City__c exact)']],
    ['restrictionRules/Own.restrictionRule-meta.xml', 'RestrictionRule', '<active>true</active><description>Own region only</description><masterLabel>Own orders</masterLabel><recordFilter>Region__c = $User.Region__c</recordFilter><targetEntity>Order__c</targetEntity><userCriteria>$User.IsActive = true</userCriteria>', ['rule Own orders (Order__c): Own region only; for $User.IsActive = true; only Region__c = $User.Region__c']],
    ['entitlementProcesses/gold.entitlementProcess-meta.xml', 'EntitlementProcess', '<name>Gold service</name><milestones><milestoneName>First answer</milestoneName><minutesToComplete>60</minutesToComplete><milestoneCriteriaFilterItems><field>Case.Priority</field><operation>equals</operation><value>High</value></milestoneCriteriaFilterItems></milestones>', ['rule First answer (Gold service): within 60 minutes; Case.Priority = High']],
    ['permissionsetgroups/Desk.permissionsetgroup-meta.xml', 'PermissionSetGroup', '<label>Order desk</label><permissionSets>Order_Clerk</permissionSets><permissionSets>Refunds</permissionSets>', ['rule Order desk: Order_Clerk, Refunds']],
    ['customPermissions/Waive_Freight.customPermission-meta.xml', 'CustomPermission', '<description>May waive the freight</description><label>Waive freight</label>', ['rule Waive_Freight: Waive freight; May waive the freight']],
    ['sharingRules/Lead.sharingRules-meta.xml', 'SharingRules', '<sharingOwnerRules><fullName>Partners</fullName><accessLevel>Edit</accessLevel><sharedTo><group>Partners</group></sharedTo><sharedFrom><roleAndSubordinates>Sales</roleAndSubordinates></sharedFrom></sharingOwnerRules>', ['rule Partners (Lead): of role and subordinates Sales; Edit for group Partners']],
    ['decisionTables/Freight.decisionTable-meta.xml', 'DecisionTable', '<description>Freight by weight</description><setupName>x</setupName>', ['rule Freight: Freight by weight']],
    ['objects/Old__c.object', 'CustomObject', '<fields><fullName>Size__c</fullName><label>Size</label><picklist><picklistValues><fullName>Big</fullName><default>false</default></picklistValues></picklist><unique>true</unique></fields><fields><fullName>Sum__c</fullName><label>Sum</label><summarizedField>Item__c.Price__c</summarizedField><summaryOperation>sum</summaryOperation></fields><recordTypes><fullName>A</fullName></recordTypes>',
      ['type Old__c', 'rule Size__c (Old__c): Size: one of Big; unique', 'rule Sum__c (Old__c): Sum: = sum of Item__c.Price__c', 'rule A (Old__c)']],
    ['customMetadata/Limit.Express.md', 'CustomMetadata', '<label>Express</label><values><field>Days__c</field><value>2.0</value></values><values><field>Empty__c</field><value/></values>', ['setting Limit.Express: Express: Days__c = 2']],
  ])('%s', (path, root, body, expected) => {
    expect(rules(path, root, body)).toEqual(expected)
  })

  it('a flow: what its screens check, its own errors, and that it is off; a start without a condition', () => {
    expect(rules('flows/Entry.flow-meta.xml', 'Flow', [
      '<customErrors><name>Stop</name><label>Too late</label><customErrorMessages><errorMessage>The day is closed.</errorMessage></customErrorMessages></customErrors>',
      '<decisions><name>Which</name><label>Which way</label><rules><name>A</name><conditionLogic>or</conditionLogic><conditions><leftValueReference>x</leftValueReference><operator>IsBlank</operator><rightValue><booleanValue>false</booleanValue></rightValue></conditions><conditions><leftValueReference>y</leftValueReference><operator>LessThanOrEqualTo</operator><rightValue><elementReference>limit</elementReference></rightValue></conditions><label>Which way</label></rules></decisions>',
      '<screens><name>S</name><fields><name>Discount</name><validationRule><errorMessage>At most 5 %</errorMessage><formulaExpression>{!Discount} &lt;= 0.05</formulaExpression></validationRule></fields><fields><name>Reason</name><visibilityRule><conditionLogic>and</conditionLogic><conditions><leftValueReference>Discount</leftValueReference><operator>GreaterThan</operator><rightValue><numberValue>0.0</numberValue></rightValue></conditions></visibilityRule></fields><fields><name>Plain</name></fields></screens>',
      '<label>Entry of orders</label><status>Obsolete</status>',
    ].join('\n'))).toEqual([
      'function Entry: Entry of orders (not active)', 'rule Too late (Entry): "The day is closed."', 'rule Which way (Entry): x is not empty or y <= limit',
      'rule Discount (Entry): {!Discount} <= 0.05 → "At most 5 %"', 'rule Reason (Entry): shown only if Discount > 0',
    ])
  })

  it('a decision of a flow says what each outcome leads to, by its label, or by its name when it has none or is not there', () => {
    const goTo = (name: string) => `<connector><targetReference>${name}</targetReference></connector>`
    const outcome = (label: string, to: string) => `<rules><name>${label}</name><conditionLogic>and</conditionLogic><conditions><leftValueReference>x</leftValueReference><operator>EqualTo</operator><rightValue><stringValue>${label}</stringValue></rightValue></conditions>${to}<label>${label}</label></rules>`
    const decision = (body: string) => `<decisions><name>D</name><label>Way</label>${body}</decisions>`
    const steps = '<recordCreates><name>Ask</name><label>Ask the manager</label></recordCreates><recordUpdates><name>Set</name></recordUpdates>'
    const said = (body: string) => rules('flows/F.flow-meta.xml', 'Flow', `${decision(body)}${steps}<label>Entry</label>`)[1]
    expect(said(`<defaultConnector><targetReference>Set</targetReference></defaultConnector><defaultConnectorLabel>Default Outcome</defaultConnectorLabel>${outcome('A', goTo('Ask'))}${outcome('B', goTo('Gone'))}${outcome('C', '')}`))
      .toBe("rule Way (F): A: x = 'A' → Ask the manager; B: x = 'B' → Gone; C: x = 'C'; otherwise → Set")
    expect(said(`<defaultConnectorLabel>Rest</defaultConnectorLabel>${outcome('A', '')}`)).toBe("rule Way (F): A: x = 'A'; otherwise Rest")
  })

  it('cuts a long formula, so that its message still fits, and never half a character', () => {
    const [text] = rules('objects/A/validationRules/B.validationRule-meta.xml', 'ValidationRule', `<errorConditionFormula>${'😀'.repeat(400)}</errorConditionFormula><errorMessage>${'m'.repeat(255)}</errorMessage>`)
    expect(text!.length).toBeLessThan(560)
    expect(text).toEndWith(`… → "${'m'.repeat(255)}"`)
    expect(text).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
  })

  it('names at most forty values of a list and says how many more there are', () => {
    const [text] = rules('globalValueSets/All.globalValueSet-meta.xml', 'GlobalValueSet', Array.from({ length: 60 }, (_, i) => `<customValue><fullName>V${i}</fullName></customValue>`).join(''))
    expect(text).toContain('V39, and 20 more')
    expect(text).not.toContain('V40')
  })

  it('an empty or broken file has no rule, and never fails', () => {
    for (const text of ['', '<?xml version="1.0"?>', '<?xml version="1.0"?>\n<Flow xmlns="http://soap.sforce.com/2006/04/metadata">', file('ValidationRule', '<errorMessage>never closed')]) {
      expect(() => extractSymbols('flows/A.flow-meta.xml', text.split('\n'))).not.toThrow()
    }
    expect(rules('profiles/100% own.profile', 'Profile', '')).toEqual(['rule 100% own'])
  })

  it('takes a profile of 4 MB in less than three seconds', () => {
    const one = '    <objectPermissions>\n        <allowCreate>true</allowCreate>\n        <object>Order__c</object>\n    </objectPermissions>\n'
    const lines = file('Profile', one.repeat(Math.ceil((4 * 1024 * 1024) / one.length))).split('\n')
    const at = performance.now()
    expect(extractSymbols('profiles/Admin.profile-meta.xml', lines).length).toBeGreaterThan(30_000)
    expect(metadataWords(lines).length).toBe(lines.length)
    expect(performance.now() - at).toBeLessThan(3_000)
  })
})

describe('which files are metadata', () => {
  it('is said by their first lines, not by their name alone', () => {
    for (const [path, text] of Object.entries(SALESFORCE_FILES)) {
      if (/-meta\.xml$|\.(?:object|profile|layout)$/.test(path)) expect({ path, is: metadataPlatform(path, text.split('\n')) }).toEqual({ path, is: 'salesforce' })
    }
    for (const [path, text] of Object.entries(ABAPGIT_FILES)) if (path.endsWith('.xml')) expect(metadataPlatform(path, text.split('\n'))).toBe('abapgit')
    // a page of SAP's own web pages is called as a view of the dictionary is
    expect(metadataPlatform('webapp/view/Main.view.xml', ['<mvc:View xmlns:mvc="sap.ui.core.mvc">', '</mvc:View>'])).toBeUndefined()
    expect(metadataPlatform('pom.xml', ['<project xmlns="http://maven.apache.org/POM/4.0.0">'])).toBeUndefined()
    expect(metadataPlatform('docs/salesforce.md', ['# Notes', 'xmlns="http://soap.sforce.com/2006/04/metadata"'])).toBeUndefined()
    expect(metadataPlatform('src/Order.java', ['<Flow xmlns="http://soap.sforce.com/2006/04/metadata">'])).toBeUndefined()
    expect(metadataPlatform('a.flow', [])).toBeUndefined()
  })

  it('that hold a rule are counted; layouts, translations and the lines beside code are not', () => {
    const counted = ['object', 'field', 'validationRule', 'recordType', 'flow', 'workflow', 'approvalProcess', 'permissionset', 'profile', 'customPermission', 'sharingRules', 'globalValueSet', 'md', 'labels', 'duplicateRule']
    const not = ['layout', 'flexipage', 'objectTranslation', 'translation', 'cls', 'trigger', 'page', 'component', 'js', 'cmp', 'tab', 'app', 'report', 'dashboard', 'listView', 'compactLayout', 'staticresource', 'quickAction', 'email', 'resource', 'somethingNew']
    for (const type of counted) expect({ type, verdict: classifyPath(`a/X.${type}-meta.xml`, 10) }).toEqual({ type, verdict: 'indexed' })
    for (const type of not) {
      const path = `a/X.${type}-meta.xml`
      expect({ type, verdict: classifyPath(path, 10), label: leftOutLabel(path, 'ignored') }).toEqual({ type, verdict: 'ignored', label: METADATA_LABEL })
    }
    // in the older format, whose endings are shorter
    expect(classifyPath('src/objects/Order__c.object', 10)).toBe('indexed')
    expect(classifyPath('src/layouts/Order__c-A.layout', 10)).toBe('ignored')
    // no ending of Salesforce's: plain XML, and a name that only looks like one
    expect(isMetadataWithoutRules('build-meta.xml')).toBe(false)
    expect(classifyPath('a/build-meta.xml', 10)).toBe('indexed')
    expect(classifyPath('a/order.xml', 10)).toBe('indexed')
    // tools of a repository keep their reason without a label
    expect([classifyPath('a/.gitignore', 10), leftOutLabel('a/.gitignore', 'ignored')]).toEqual(['ignored', null])
  })

  it('have the limit of source code: one file can hold an object with all its rules', () => {
    expect(indexedMaxBytes('src/objects/Account.object')).toBe(SOURCE_FILE_MAX_BYTES)
    expect(indexedMaxBytes('profiles/Admin.profile-meta.xml')).toBe(SOURCE_FILE_MAX_BYTES)
    expect(indexedMaxBytes('config/beans.xml')).toBe(INDEXED_FILE_MAX_BYTES)
  })
})

it('the words of a file are what stands in its elements, line by line', () => {
  expect(metadataWords(['<a', '  b="fullName">', 'one &amp; two<!-- note --></a>', null, '<![CDATA[x < y]]>']).map(line => line.trim().replace(/\s+/g, ' '))).toEqual(['', '', 'one & two note', '', 'x < y'])
})

it('symbols come in the order of their lines', () => {
  const lines = Object.entries(SALESFORCE_FILES).flatMap(([path, text]) => [metadataSymbols(path, text.split('\n'), 'salesforce').map(s => s.line)])
  for (const of of lines) expect(of).toEqual([...of].sort((a, b) => a - b))
})
