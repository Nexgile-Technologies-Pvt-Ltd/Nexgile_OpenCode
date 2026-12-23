/** Forty components of two made-up systems, each with the files it is made of and what it is. No line is from a real system. */
import type { InventoryWay } from '../ways.ts'

interface Known {
  object: string
  class: 'standard' | 'configured' | 'custom'
  way: InventoryWay
  of?: string
  files: Record<string, string>
}

const meta = (root: string, body = '') => `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://soap.sforce.com/2006/04/metadata">\n${body}\n</${root}>\n`
const F = 'force-app/main/default'

export const KNOWN_SALESFORCE: Known[] = [
  { object: 'CustomObject Account', class: 'standard', way: 'standard', files: { [`${F}/objects/Account/Account.object-meta.xml`]: meta('CustomObject', '<enableFeeds>true</enableFeeds>') } },
  { object: 'CustomField Account.Industry', class: 'standard', way: 'standard', files: { [`${F}/objects/Account/fields/Industry.field-meta.xml`]: meta('CustomField', '<fullName>Industry</fullName>') } },
  { object: 'StandardValueSet LeadSource', class: 'standard', way: 'standard', files: { [`${F}/standardValueSets/LeadSource.standardValueSet-meta.xml`]: meta('StandardValueSet') } },
  { object: 'CustomApplication standard__Sales', class: 'standard', way: 'standard', files: { [`${F}/applications/standard__Sales.app-meta.xml`]: meta('CustomApplication') } },
  { object: 'CustomField Account.billing__Terms__c', class: 'standard', way: 'package', files: { [`${F}/objects/Account/fields/billing__Terms__c.field-meta.xml`]: meta('CustomField') } },
  { object: 'InstalledPackage billing', class: 'standard', way: 'package', files: { 'src/installedPackages/billing.installedPackage': meta('InstalledPackage', '<versionNumber>4.2</versionNumber>') } },
  { object: 'CustomObject Order__c', class: 'configured', way: 'settings', files: { [`${F}/objects/Order__c/Order__c.object-meta.xml`]: meta('CustomObject', '<label>Order</label>') } },
  { object: 'CustomField Account.Tax_Number__c', class: 'configured', way: 'settings', files: { [`${F}/objects/Account/fields/Tax_Number__c.field-meta.xml`]: meta('CustomField') } },
  // in the older format the team's fields are in the file of the standard object
  { object: 'CustomObject Contact', class: 'configured', way: 'settings', files: { 'src/objects/Contact.object': meta('CustomObject', '<fields><fullName>Nickname__c</fullName></fields>') } },
  { object: 'ValidationRule Order__c.Needs_Reason', class: 'configured', way: 'settings', files: { [`${F}/objects/Order__c/validationRules/Needs_Reason.validationRule-meta.xml`]: meta('ValidationRule') } },
  { object: 'Layout Order__c-Order Layout', class: 'configured', way: 'settings', files: { [`${F}/layouts/Order__c-Order Layout.layout-meta.xml`]: meta('Layout') } },
  { object: 'PermissionSet Order_Clerk', class: 'configured', way: 'settings', files: { [`${F}/permissionsets/Order_Clerk.permissionset-meta.xml`]: meta('PermissionSet') } },
  { object: 'CustomMetadata Limit.Express', class: 'configured', way: 'settings', files: { [`${F}/customMetadata/Limit.Express.md-meta.xml`]: meta('CustomMetadata') } },
  { object: 'ApexClass OrderService', class: 'custom', way: 'apex', files: { [`${F}/classes/OrderService.cls`]: 'public with sharing class OrderService {\n}\n', [`${F}/classes/OrderService.cls-meta.xml`]: meta('ApexClass', '<apiVersion>58.0</apiVersion>') } },
  { object: 'ApexTrigger OrderTrigger', class: 'custom', way: 'trigger', files: { [`${F}/triggers/OrderTrigger.trigger`]: 'trigger OrderTrigger on Order__c (before insert) {\n}\n', [`${F}/triggers/OrderTrigger.trigger-meta.xml`]: meta('ApexTrigger', '<apiVersion>58.0</apiVersion>') } },
  { object: 'Flow Order_Approval', class: 'custom', way: 'flow', files: { [`${F}/flows/Order_Approval.flow-meta.xml`]: meta('Flow', '<processType>AutoLaunchedFlow</processType>') } },
  { object: 'Flow Order_Mail', class: 'custom', way: 'old_automation', files: { [`${F}/flows/Order_Mail.flow-meta.xml`]: meta('Flow', '<processType>Workflow</processType>') } },
  { object: 'Workflow Case', class: 'custom', way: 'old_automation', files: { [`${F}/workflows/Case.workflow-meta.xml`]: meta('Workflow', '<rules><fullName>Late</fullName></rules>') } },
  { object: 'ApexPage OrderPrint', class: 'custom', way: 'page', files: { [`${F}/pages/OrderPrint.page`]: '<apex:page standardController="Order__c">\n</apex:page>\n', [`${F}/pages/OrderPrint.page-meta.xml`]: meta('ApexPage') } },
  { object: 'AuraDefinitionBundle OrderPanel', class: 'custom', way: 'page', files: { [`${F}/aura/OrderPanel/OrderPanel.cmp`]: '<aura:component/>', [`${F}/aura/OrderPanel/OrderPanelController.js`]: '({ a: function(c) {} })' } },
  {
    object: 'LightningComponentBundle orderTile', class: 'custom', way: 'page',
    files: { [`${F}/lwc/orderTile/orderTile.html`]: '<template></template>', [`${F}/lwc/orderTile/orderTile.js`]: 'export default class OrderTile {}', [`${F}/lwc/orderTile/orderTile.js-meta.xml`]: meta('LightningComponentBundle', '<apiVersion>61.0</apiVersion>') },
  },
  { object: 'StaticResource Charts', class: 'custom', way: 'page', files: { [`${F}/staticresources/Charts.resource-meta.xml`]: meta('StaticResource'), [`${F}/staticresources/Charts/chart.js`]: 'var a = 1', [`${F}/staticresources/Charts/css/chart.css`]: 'a{}' } },
]

const git = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n<abapGit version="v1.0.0" serializer="LCL_OBJECT" serializer_version="v1.0.0">\n <asx:abap><asx:values>${body}</asx:values></asx:abap>\n</abapGit>\n`

export const KNOWN_SAP: Known[] = [
  { object: 'PROG RVKRED01', class: 'standard', way: 'standard', files: { 'src/rvkred01.prog.abap': 'REPORT rvkred01.\n', 'src/rvkred01.prog.xml': git('<PROGDIR><NAME>RVKRED01</NAME></PROGDIR>') } },
  { object: 'DOMA ZRISK', class: 'configured', way: 'settings', files: { 'src/zrisk.doma.xml': git('<DD01V><DOMNAME>ZRISK</DOMNAME></DD01V>') } },
  { object: 'TABL ZORDER', class: 'configured', way: 'settings', files: { 'src/zorder.tabl.xml': git('<DD02V><TABNAME>ZORDER</TABNAME><TABCLASS>TRANSP</TABCLASS></DD02V>') } },
  { object: 'MSAG ZORDER', class: 'configured', way: 'settings', files: { 'src/zorder.msag.xml': git('<T100A/>') } },
  { object: 'TABU T052', class: 'configured', way: 'settings', files: { 'src/t052.tabu.json': '[]' } },
  { object: 'ENHO ZCREDIT_BADI', class: 'custom', way: 'extension', of: 'BADI_SD_CREDIT', files: { 'src/zcredit_badi.enho.xml': git('<TOOL>BADI_IMPL</TOOL><SPOT_NAME>BADI_SD_CREDIT</SPOT_NAME>') } },
  { object: 'TABL ZAVBAK', class: 'custom', way: 'extension', of: 'VBAK', files: { 'src/zavbak.tabl.xml': git('<DD02V><TABNAME>ZAVBAK</TABNAME><TABCLASS>APPEND</TABCLASS><SQLTAB>VBAK</SQLTAB></DD02V>') } },
  { object: 'DDLS ZX_SALESORDER', class: 'custom', way: 'extension', of: 'I_SALESORDER', files: { 'src/zx_salesorder.ddls.asddls': "@AbapCatalog.sqlViewAppendName: 'ZXSO'\nextend view I_SalesOrder with ZX_SalesOrder {\n  vbak.zzdepot\n}\n" } },
  { object: 'CMOD ZCREDIT', class: 'custom', way: 'exit', files: { 'src/zcredit.cmod.xml': git('<MODATTR/>') } },
  { object: 'PROG ZXVVAU01', class: 'custom', way: 'exit', files: { 'src/zxvvau01.prog.abap': '*& Include ZXVVAU01\n' } },
  { object: 'PROG MV45AFZZ', class: 'custom', way: 'exit', files: { 'src/mv45afzz.prog.abap': 'FORM userexit_save_document_prepare.\nENDFORM.\n' } },
  { object: 'ENHO ZCREDIT_HOOK', class: 'custom', way: 'enhancement', of: 'SAPMV45A', files: { 'src/zcredit_hook.enho.xml': git('<TOOL>HOOK_IMPL</TOOL><ORIGINAL_OBJECT><PGMNA>SAPMV45A</PGMNA></ORIGINAL_OBJECT>'), 'src/zcredit_hook.enho.1a2b3c4d.abap': 'ENHANCEMENT 1 zcredit_hook.\nENDENHANCEMENT.\n' } },
  { object: 'PROG RVORDER1', class: 'custom', way: 'modification', files: { 'src/rvorder1.prog.abap': 'REPORT rvorder1.\n*{   INSERT         D01K900012                                        1\nPERFORM z_check.\n*}   INSERT\n' } },
  { object: 'PROG ZORDER_PRINT', class: 'custom', way: 'copy', of: 'RVADOR01', files: { 'src/zorder_print.prog.abap': '*&-----------------------------------*\n*& Report ZORDER_PRINT\n*& Copy of standard program RVADOR01\nREPORT zorder_print.\n' } },
  { object: 'PROG ZSAPMV45A', class: 'custom', way: 'copy', of: 'SAPMV45A', files: { 'src/zsapmv45a.prog.abap': 'PROGRAM zsapmv45a.\n' } },
  { object: 'CLAS ZCL_CREDIT', class: 'custom', way: 'program', files: { 'src/zcl_credit.clas.abap': 'CLASS zcl_credit DEFINITION PUBLIC.\nENDCLASS.\n', 'src/zcl_credit.clas.testclasses.abap': 'CLASS ltc DEFINITION FOR TESTING.\nENDCLASS.\n', 'src/zcl_credit.clas.xml': git('<VSEOCLASS/>') } },
  { object: 'FUGR ZCREDIT_TOOLS', class: 'custom', way: 'program', files: { 'src/zcredit_tools.fugr.xml': git('<AREAT>Tools</AREAT>'), 'src/zcredit_tools.fugr.z_credit_limit.abap': 'FUNCTION z_credit_limit.\nENDFUNCTION.\n' } },
  // a report whose name only begins like one of SAP's
  { object: 'PROG ZREPORT01', class: 'custom', way: 'program', files: { 'src/zreport01.prog.abap': '* copy to the new client is done by hand\nREPORT zreport01.\n' } },
]
