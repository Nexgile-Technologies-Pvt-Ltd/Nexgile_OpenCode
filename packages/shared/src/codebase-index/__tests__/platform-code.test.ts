/** CIX-7: the code of SAP and Salesforce: which language a `.cls` file is, and what each defines. */
import { describe, expect, it, test } from 'bun:test'
// The list of readers first: it and the readers of a platform import each other
import { extractSymbols, isReadByLine } from '../symbols.ts'
import { isPlatformFile, languageOfClass } from '../platform-code.ts'
import { CLASS_SAMPLES, OTHER_CLASSES } from './made-up-platforms.ts'

const defined = (path: string, text: string) => extractSymbols(path, text.split('\n')).map(s => `${s.line} ${s.kind} ${s.name}${s.of ? ` of ${s.of}` : ''}`)

describe('which language a .cls file is', () => {
  it('has ten samples of each', () => {
    expect(CLASS_SAMPLES.filter(s => s.language === 'Apex').length).toBe(10)
    expect(CLASS_SAMPLES.filter(s => s.language === 'Visual Basic 6').length).toBe(10)
  })
  test.each(CLASS_SAMPLES.map(s => [s.language, s.about, s.text] as const))('%s: %s', (language, _about, text) => {
    expect(languageOfClass(text.split('\n'))).toBe(language)
    expect(languageOfClass(text.replace(/\r/g, '').split('\n'))).toBe(language)
    expect(languageOfClass(`\uFEFF${text}`.split('\n'))).toBe(language)
  })
  test.each(OTHER_CLASSES.map(text => [text.slice(0, 40), text] as const))('neither: %s', (_start, text) => {
    expect(languageOfClass(text.split('\n'))).toBeUndefined()
    expect(isPlatformFile('Apex or Visual Basic 6', text.split('\n'))).toBe(false)
  })
})

it('a file is what its ending says where no other program uses it', () => {
  expect(isPlatformFile('ABAP', [''])).toBe(true)
  expect(isPlatformFile('TypeScript', ['x'])).toBe(true)
  expect(isPlatformFile('', ['x'])).toBe(true)
  // the snippets of anonymous Apex have no class around them
  expect(isPlatformFile('Apex', ["Order__c o = new Order__c();", 'insert o;'])).toBe(true)
  expect(isPlatformFile('Apex', ['{ "trigger": 1 }'])).toBe(false)
  // a tab of Salesforce's older format, and a table
  expect(isPlatformFile('SQL', ['<?xml version="1.0"?>', '<CustomTab xmlns="http://soap.sforce.com/2006/04/metadata">'])).toBe(false)
  expect(isPlatformFile('SQL', ['create table orders (id number);'])).toBe(true)
})

describe('Apex', () => {
  it('names classes, triggers with their object, methods and constants, whatever their case', () => {
    expect(defined('a/OrderBatch.cls', [
      '@isTest(SeeAllData=false)',
      'PUBLIC without SHARING class OrderBatch implements Database.Batchable<sObject> {',
      '    private static final Integer SIZE = 200; // the most of one run',
      '    @InvocableMethod(label=\'Release\') global static void release(List<Id> ids) {',
      '        String text = String.valueOf(ids.size());',
      '        return;',
      '    }',
      '    public Map<Id, List<Order__c>> byAccount(Set<Id> ids) {',
      '    static testMethod void saves() {',
      '    public enum Speed { SLOW, FAST }',
      '    // public void notThis() {',
      '    public Decimal amount { get; set; }',
      '    if (order.isOpen(1)) {',
      '    interface Priced {',
      '}',
    ].join('\n'))).toEqual([
      '2 class OrderBatch', '3 variable SIZE', '4 method release', '8 method byAccount', '9 method saves', '10 enum Speed', '14 interface Priced',
    ])
    expect(defined('a/x.trigger', 'trigger OrderLock on Order__c(after update) {\n}')).toEqual(['1 trigger OrderLock of Order__c'])
  })
})

describe('Visual Basic 6', () => {
  it('names the class, its routines, and the controls of a form', () => {
    expect(defined('a/COrder.cls', CLASS_SAMPLES[0]!.text.replace(/\r/g, ''))).toEqual(['5 class COrder', '9 method Total'])
    expect(defined('a/frmOrder.frm', [
      'VERSION 5.00', 'Begin VB.Form frmOrder', '   Caption         =   "Orders"', '   Begin VB.CommandButton cmdApprove', '      Caption = "Approve"', '   End', 'End',
      'Attribute VB_Name = "frmOrder"', 'Private Sub cmdApprove_Click()', '    If Not gManager Then MsgBox "Only managers"', 'End Sub',
    ].join('\n'))).toEqual(['4 control cmdApprove', '8 class frmOrder', '9 method cmdApprove_Click'])
    expect(defined('a/modTax.bas', 'Attribute VB_Name = "modTax"\nPublic Const RATE = 0.19\nFunction TaxOf(Amount As Currency) As Currency\n')).toEqual(['1 class modTax', '3 method TaxOf'])
  })

  it('names a property once, by its name, though it is read and written in routines of their own', () => {
    expect(defined('a/COrder.cls', [
      'VERSION 1.0 CLASS', 'Attribute VB_Name = "COrder"', 'Public Property Get Amount() As Currency', 'End Property', 'Public Property Let Amount(ByVal Value As Currency)', 'End Property',
      'Friend Property Set Owner(ByVal Value As Object)', 'End Property', "' Property Get Old()",
    ].join('\n'))).toEqual(['2 class COrder', '3 method Amount', '7 method Owner'])
  })
})

describe('ABAP', () => {
  it('names classes, methods with their class, forms, function modules, screens and macros, and no comment', () => {
    expect(defined('src/zcl_a.clas.abap', [
      '* CLASS zcl_old DEFINITION.', 'class /ACME/CL_ORDER definition public final.', 'ENDCLASS.', 'CLASS lcl_help DEFINITION DEFERRED.', 'CLASS cl_gui DEFINITION LOAD.',
      'class /ACME/CL_ORDER implementation.', '  method check. "the credit', '  endmethod.', '  METHOD /acme/if_order~release.', '  METHOD get_text BY KERNEL MODULE abKmText.', 'endclass.',
      'INTERFACE zif_order PUBLIC.', '  METHODS release', '  CLASS-METHODS create RETURNING VALUE(ro) TYPE REF TO zif_order.', 'ENDINTERFACE.',
    ].join('\n'))).toEqual([
      '2 class /ACME/CL_ORDER', '6 class /ACME/CL_ORDER', '7 method check of /ACME/CL_ORDER', '9 method /acme/if_order~release of /ACME/CL_ORDER', '10 method get_text of /ACME/CL_ORDER',
      '12 interface zif_order', '13 method release of zif_order', '14 method create of zif_order',
    ])
    expect(defined('src/z.prog.abap', [
      'REPORT zorder_entry NO STANDARD PAGE HEADING.', 'INITIALIZATION.', 'AT SELECTION-SCREEN  ON   p_vbeln.', 'AT SELECTION-SCREEN.', 'START-OF-SELECTION.', '  PERFORM check USING p_vbeln.',
      'FORM check USING iv_vbeln.', 'MODULE status_0100 OUTPUT.', 'DEFINE add_line.', 'FUNCTION z_order_freight.', 'FUNCTION-POOL zorder.', '  CALL FUNCTION \'Z_ORDER\'.', '  method = 1.',
    ].join('\n'))).toEqual([
      '1 module zorder_entry', '2 function INITIALIZATION', '3 function AT SELECTION-SCREEN ON p_vbeln', '4 function AT SELECTION-SCREEN', '5 function START-OF-SELECTION',
      '7 function check', '8 function status_0100', '9 function add_line', '10 function z_order_freight', '11 module zorder',
    ])
  })

  it('names what a data model defines and checks', () => {
    expect(defined('src/z.bdef.asbdef', [
      '// validation old on save', 'define behavior for ZI_Order alias Order', '  validation checkCreditLimit on save { create; }', '  static action ( features : instance ) import result [1] $self;', '  internal action recalc;',
      '  determination setDepot on modify { create; }', '  field ( readonly ) OrderId;', '  create;',
    ].join('\n'))).toEqual(['2 type ZI_Order', '3 function checkCreditLimit', '4 function import', '5 function recalc', '6 function setDepot'])
    expect(defined('src/z.ddls.asddls', '@AbapCatalog.sqlViewName: \'ZV\'\ndefine view Z_Orders as select from zorder {\nextend view entity Z_More with ZX {\ndefine table function ZF_Rates')).toEqual(['2 type Z_Orders', '3 type Z_More', '4 type ZF_Rates'])
  })

  it('takes 4 MB in less than two seconds', () => {
    const one = 'FORM check_order USING iv_vbeln TYPE vbeln.\n* only the credit desk\n  SELECT SINGLE status FROM zorder INTO lv_status WHERE vbeln = iv_vbeln.\n  IF sy-subrc <> 0. MESSAGE e017(zorder). ENDIF.\nENDFORM.\n\n'
    const lines = one.repeat(Math.ceil((4 * 1024 * 1024) / one.length)).split('\n')
    const at = performance.now()
    expect(extractSymbols('src/z.prog.abap', lines).length).toBeGreaterThan(15_000)
    expect(performance.now() - at).toBeLessThan(2_000)
    // it is read whole: a method belongs to the class above it
    expect(isReadByLine('src/z.prog.abap')).toBe(false)
    expect(isReadByLine('a/b.cls')).toBe(false)
    expect(isReadByLine('a/b.trigger')).toBe(true)
  })
})
