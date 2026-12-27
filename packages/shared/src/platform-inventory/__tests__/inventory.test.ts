import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { abapGit, SALESFORCE_FILES, ABAPGIT_FILES } from '../../codebase-index/__tests__/made-up-platforms.ts'
import { factsOf, inventoryOf, placeOf, type PlatformObject } from '../index.ts'
import { KNOWN_SALESFORCE, KNOWN_SAP } from './made-up-components.ts'

const print = (parts: readonly string[]) => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16)
const sha = (text: string) => createHash('sha1').update(text).digest('hex')

/** As the job reads them: the path says what is read. */
export function inventory(files: Readonly<Record<string, string>>) {
  return inventoryOf(
    Object.entries(files).map(([path, text]) => {
      const file = placeOf(path)
      return { path, sha: sha(text), facts: file && file.read !== 'no' ? factsOf(path, file, text) : null }
    }),
    print,
  )
}
const byName = (objects: readonly PlatformObject[]) => new Map(objects.map(o => [`${o.type} ${o.name}`, o]))

describe('the classes of 40 components', () => {
  const known = [...KNOWN_SALESFORCE, ...KNOWN_SAP]
  test('there are 40, of both platforms and all three classes', () => {
    expect(known).toHaveLength(40)
    expect(new Set(known.map(k => k.class))).toEqual(new Set(['standard', 'configured', 'custom']))
  })

  for (const k of known) {
    test(`${k.object}: ${k.class}, ${k.way}`, () => {
      const { objects } = inventory(k.files)
      expect(objects.map(o => ({ object: `${o.type} ${o.name}`, class: o.class, way: o.way, of: o.of }))).toEqual([{ object: k.object, class: k.class, way: k.way, of: k.of ?? null }])
      expect(objects[0]!.files).toEqual(Object.keys(k.files).sort())
    })
  }
})

describe('the inventory of a repository', () => {
  test('every file is in one component or counted beside them: Salesforce', () => {
    const { objects, files, others } = inventory(SALESFORCE_FILES)
    const paths = Object.keys(SALESFORCE_FILES)
    expect(files + others).toBe(paths.length)
    expect(objects.flatMap(o => o.files).sort()).toEqual(paths.filter(p => p !== 'sfdx-project.json').sort())
    expect(others).toBe(1)
    const count = (re: RegExp) => paths.filter(p => re.test(p)).length
    const of = (type: string) => objects.filter(o => o.type === type).length
    expect(of('ApexClass')).toBe(count(/\.cls$/))
    expect(of('ApexTrigger')).toBe(count(/\.trigger$/))
    expect(of('Flow')).toBe(count(/\.flow-meta\.xml$/))
    expect(of('CustomField')).toBe(count(/\.field-meta\.xml$/))
  })

  test('every file is in one component or counted beside them: SAP', () => {
    const { objects, files, others } = inventory(ABAPGIT_FILES)
    expect(files + others).toBe(Object.keys(ABAPGIT_FILES).length)
    const group = byName(objects).get('FUGR ZORDER_TOOLS')!
    expect(group.files.length).toBeGreaterThan(1)
    expect(byName(objects).get('CLAS /ACME/CL_LOG')).toMatchObject({ class: 'custom', way: 'program' })
  })

  test('a package is the team\'s, whatever its folder is called, and has the name of the packages above it', () => {
    const text = abapGit('DEVC', '<CTEXT>Orders</CTEXT>')
    const { objects } = inventory(
      Object.fromEntries(['src', 'src/ui', 'src/ui/core', 'src/objects/core', 'src/zorder', 'src/zorder/ui', 'src/#acme#order', 'tools/src/aunit', 'zlogs'].map(folder => [`${folder}/package.devc.xml`, text])),
    )
    expect(new Set(objects.map(o => o.way))).toEqual(new Set(['settings']))
    expect(objects.map(o => o.name).sort()).toEqual(['/ACME/ORDER', 'AUNIT', 'OBJECTS_CORE', 'SRC', 'UI', 'UI_CORE', 'ZLOGS', 'ZORDER', 'ZORDER_UI'])
    // nothing a vendor says of an object `UI` or `CORE` is about it
    expect(objects.flatMap(o => o.uses)).toEqual([])
  })

  test('two classes of one name in two packages are two, and each is known by its folder', () => {
    const text = 'public class Log {\n}\n'
    const { objects } = inventory({ 'core/classes/Log.cls': text, 'sales/classes/Log.cls': text })
    expect(objects.map(o => o.key)).toEqual(['salesforce apexclass:log core/classes', 'salesforce apexclass:log sales/classes'])
  })

  test('an object of the team in front of a name is no package', () => {
    const { objects } = inventory({
      'src/flexipages/Order__c_Record_Page.flexipage-meta.xml': '<FlexiPage/>',
      'src/layouts/billing__Invoice__c-billing__Invoice Layout.layout-meta.xml': '<Layout/>',
    })
    expect(objects.map(o => [o.name, o.way])).toEqual([['Order__c_Record_Page', 'settings'], ['billing__Invoice__c-billing__Invoice Layout', 'package']])
  })

  test('a class of an installed package is one, although Salesforce gives its name without its code', () => {
    const meta = (tag: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<${tag} xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>45.0</apiVersion></${tag}>\n`
    const { objects, others } = inventory({
      'src/classes/csx__Billing.cls': '(hidden)',
      'src/classes/csx__Billing.cls-meta.xml': meta('ApexClass'),
      'src/triggers/csx__OnBill.trigger': '(hidden)\n',
      'src/triggers/csx__OnBill.trigger-meta.xml': meta('ApexTrigger'),
    })
    expect(objects.map(o => [o.name, o.way, o.files.length])).toEqual([['csx__Billing', 'package', 2], ['csx__OnBill', 'package', 2]])
    expect(others).toBe(0)
  })

  test('files of other programs are no components', () => {
    const { objects, others } = inventory({
      'letters/desk.cls': '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{desk}\n',
      'client/COrder.cls': 'VERSION 1.0 CLASS\nAttribute VB_Name = "COrder"\n',
      'web/index.page': '<html></html>',
      'src/lwc/readme/notes.js': 'export const a = 1\n',
      'config/objects/a.object': '{"a": 1}',
      'a.test.xml': '<suite/>',
    })
    expect(objects).toEqual([])
    expect(others).toBe(6)
  })

  test('a component is another one when one of its files is', () => {
    const files = { 'classes/A.cls': 'public class A {\n}\n', 'classes/A.cls-meta.xml': '<?xml version="1.0"?>\n<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata">\n<apiVersion>58.0</apiVersion>\n</ApexClass>' }
    const before = inventory(files).objects[0]!
    expect(inventory(files).objects[0]!.print).toBe(before.print)
    expect(inventory({ ...files, 'classes/A.cls-meta.xml': files['classes/A.cls-meta.xml'].replace('58.0', '61.0') }).objects[0]!.print).not.toBe(before.print)
    expect(before.apiVersion).toBe(58)
  })

  test("what the vendor's notes say of its own object reaches the team's settings in it, too", () => {
    const own = (files: Record<string, string>) => inventory(files).objects.flatMap(o => o.uses.filter(use => use.replace('~', '') === o.name.toLowerCase()))
    const object = (name: string) => ({ [`src/objects/${name}.object`]: `<?xml version="1.0"?>\n<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata">\n<fields><fullName>Nickname__c</fullName></fields>\n</CustomObject>` })
    expect(own({ 'src/t052.tabu.json': '[]' })).toEqual(['t052'])
    expect(own({ 'src/zlimits.tabu.json': '[]' })).toEqual([])
    expect(own(object('Contact'))).toEqual(['~contact'])
    expect(own(object('OpportunityLineItem'))).toEqual(['opportunitylineitem'])
    expect(own(object('Order__c'))).toEqual([])
  })

  test("what the vendor's notes say of its program reaches an enhancement in it and a copy of it, too", () => {
    const hook = (body: string) => inventory({ 'src/zhook.enho.xml': abapGit('ENHO', `<TOOL>HOOK_IMPL</TOOL><ORIGINAL_OBJECT><PGMID>R3TR</PGMID>${body}</ORIGINAL_OBJECT>`) }).objects[0]!
    const include = hook('<ORG_OBJ_TYPE>PROG</ORG_OBJ_TYPE><ORG_OBJ_NAME>MV45AF0B</ORG_OBJ_NAME><ORG_MAIN_TYPE>PROG</ORG_MAIN_TYPE><ORG_MAIN_NAME>SAPMV45A</ORG_MAIN_NAME><PROGRAMNAME>SAPMV45A</PROGRAMNAME>')
    expect({ of: include.of, uses: include.uses }).toEqual({ of: 'SAPMV45A', uses: ['sapmv45a', 'mv45af0b'] })
    // a class is a program with a name of SAP's making
    const inClass = hook('<ORG_OBJ_TYPE>CLAS</ORG_OBJ_TYPE><ORG_OBJ_NAME>CL_SALV_TABLE</ORG_OBJ_NAME><PROGRAMNAME>CL_SALV_TABLE=================CP</PROGRAMNAME>')
    expect({ of: inClass.of, uses: inClass.uses }).toEqual({ of: 'CL_SALV_TABLE', uses: ['cl_salv_table'] })
    const copies = inventory({ 'src/zsapmv45a.prog.abap': 'PROGRAM zsapmv45a.\n', 'src/zorder_print.prog.abap': '*& Copy of standard program RVADOR01\nREPORT zorder_print.\n' })
    expect(copies.objects.map(o => o.uses)).toEqual([['rvador01'], ['sapmv45a']])
    expect(byName(inventory({ 'src/zx_salesorder.ddls.asddls': 'extend view I_SalesOrder with ZX_SalesOrder {\n  vbak.zzdepot\n}\n' }).objects).get('DDLS ZX_SALESORDER')!.uses).toContain('i_salesorder')
  })

  test('no secret and no comment becomes a name', () => {
    const key = ['sk', 'live', 'Abcdef0123456789Abcdef01'].join('_')
    const { objects } = inventory({ 'classes/A.cls': `public class A {\n  // ConnectApi.Secret.inComment\n  static final String API_KEY = '${key}';\n  void a() { ConnectApi.ChatterFeeds.postFeedElement(null, 'me'); }\n}\n` })
    expect(objects[0]!.uses).toContain('connectapi.chatterfeeds.postfeedelement')
    expect(JSON.stringify(objects)).not.toContain('Abcdef0123456789'.toLowerCase())
    expect(JSON.stringify(objects).toLowerCase()).not.toContain('incomment')
  })
})
