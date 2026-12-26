/**
 * Two made-up systems for the tests of CIX-7: an order desk on Salesforce, in the project format of its command line and
 * with a few files of the older format, and the same on SAP as abapGit exports it. No line is from a real system.
 */

const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n${body.replace(/^\n/, '')}\n`
const metadata = (root: string, body: string) => xml(`<${root} xmlns="http://soap.sforce.com/2006/04/metadata">\n${body.replace(/^\n|\n\s*$/g, '')}\n</${root}>`)

const SOURCE = 'force-app/main/default'

export const SALESFORCE_FILES: Record<string, string> = {
  'sfdx-project.json': '{\n  "packageDirectories": [{ "path": "force-app", "default": true }],\n  "sourceApiVersion": "58.0"\n}\n',

  // ── objects ─────────────────────────────────────────────────────────────
  [`${SOURCE}/objects/Order__c/Order__c.object-meta.xml`]: metadata('CustomObject', `
    <deploymentStatus>Deployed</deploymentStatus>
    <label>Order</label>
    <nameField>
        <label>Order number</label>
        <type>AutoNumber</type>
    </nameField>
    <pluralLabel>Orders</pluralLabel>
    <sharingModel>Private</sharingModel>`),
  [`${SOURCE}/objects/Order__c/validationRules/Discount_Needs_Reason.validationRule-meta.xml`]: metadata('ValidationRule', `
    <fullName>Discount_Needs_Reason</fullName>
    <active>true</active>
    <errorConditionFormula>AND(
  Discount__c &gt; 0.15,
  ISBLANK(Discount_Reason__c)
)</errorConditionFormula>
    <errorDisplayField>Discount_Reason__c</errorDisplayField>
    <errorMessage>Please say why the customer gets a rebate above fifteen per cent.</errorMessage>`),
  [`${SOURCE}/objects/Order__c/validationRules/Old_Region_Check.validationRule-meta.xml`]: metadata('ValidationRule', `
    <fullName>Old_Region_Check</fullName>
    <active>false</active>
    <errorConditionFormula>ISPICKVAL(Region__c, &quot;LATAM&quot;)</errorConditionFormula>
    <errorMessage>Orders for Latin America go through the partner desk.</errorMessage>`),
  [`${SOURCE}/objects/Order__c/fields/Net_Amount__c.field-meta.xml`]: metadata('CustomField', `
    <fullName>Net_Amount__c</fullName>
    <formula>Amount__c * (1 - Discount__c)</formula>
    <label>Net amount</label>
    <precision>18</precision>
    <scale>2</scale>
    <type>Currency</type>`),
  [`${SOURCE}/objects/Order__c/fields/Status__c.field-meta.xml`]: metadata('CustomField', `
    <fullName>Status__c</fullName>
    <label>Status</label>
    <required>true</required>
    <type>Picklist</type>
    <valueSet>
        <restricted>true</restricted>
        <valueSetDefinition>
            <sorted>false</sorted>
            <value>
                <fullName>Draft</fullName>
                <default>true</default>
                <label>Draft</label>
            </value>
            <value>
                <fullName>WAIT_CREDIT</fullName>
                <default>false</default>
                <label>Waiting for the credit desk</label>
            </value>
            <value>
                <fullName>Telex</fullName>
                <default>false</default>
                <isActive>false</isActive>
                <label>Sent by telex</label>
            </value>
        </valueSetDefinition>
    </valueSet>`),
  [`${SOURCE}/objects/Order__c/fields/Warehouse__c.field-meta.xml`]: metadata('CustomField', `
    <fullName>Warehouse__c</fullName>
    <label>Warehouse</label>
    <lookupFilter>
        <active>true</active>
        <errorMessage>This depot is closed for new orders.</errorMessage>
        <filterItems>
            <field>Warehouse__c.Open__c</field>
            <operation>equals</operation>
            <value>True</value>
        </filterItems>
        <isOptional>false</isOptional>
    </lookupFilter>
    <referenceTo>Warehouse__c</referenceTo>
    <type>Lookup</type>`),
  [`${SOURCE}/objects/Order__c/fields/Note__c.field-meta.xml`]: metadata('CustomField', `
    <fullName>Note__c</fullName>
    <label>Remark for the driver</label>
    <length>255</length>
    <type>Text</type>`),

  // ── what happens by itself ──────────────────────────────────────────────
  [`${SOURCE}/flows/Order_Approval.flow-meta.xml`]: metadata('Flow', `
    <apiVersion>58.0</apiVersion>
    <constants>
        <name>Api_Token</name>
        <dataType>String</dataType>
        <value>
            <stringValue>made-up-token-1234567</stringValue>
        </value>
    </constants>
    <decisions>
        <name>Check_Amount</name>
        <label>Amount greater than 10,000</label>
        <locationX>176</locationX>
        <locationY>287</locationY>
        <defaultConnector>
            <targetReference>Set_Approved</targetReference>
        </defaultConnector>
        <defaultConnectorLabel>Everyday order</defaultConnectorLabel>
        <rules>
            <name>Large</name>
            <conditionLogic>1 AND (2 OR 3)</conditionLogic>
            <conditions>
                <leftValueReference>$Record.Amount__c</leftValueReference>
                <operator>GreaterThan</operator>
                <rightValue>
                    <numberValue>10000.0</numberValue>
                </rightValue>
            </conditions>
            <conditions>
                <leftValueReference>$Record.Region__c</leftValueReference>
                <operator>EqualTo</operator>
                <rightValue>
                    <stringValue>EMEA</stringValue>
                </rightValue>
            </conditions>
            <conditions>
                <leftValueReference>$Record.Approver__c</leftValueReference>
                <operator>IsNull</operator>
                <rightValue>
                    <booleanValue>true</booleanValue>
                </rightValue>
            </conditions>
            <connector>
                <targetReference>Ask_Manager</targetReference>
            </connector>
            <label>Large order</label>
        </rules>
    </decisions>
    <formulas>
        <name>Handling_Fee</name>
        <dataType>Currency</dataType>
        <expression>IF({!$Record.Express__c}, 25, 0)</expression>
    </formulas>
    <label>Order approval</label>
    <processType>AutoLaunchedFlow</processType>
    <start>
        <locationX>50</locationX>
        <locationY>0</locationY>
        <filterLogic>and</filterLogic>
        <filters>
            <field>Status__c</field>
            <operator>EqualTo</operator>
            <value>
                <stringValue>Submitted</stringValue>
            </value>
        </filters>
        <object>Order__c</object>
        <recordTriggerType>CreateAndUpdate</recordTriggerType>
        <triggerType>RecordAfterSave</triggerType>
    </start>
    <status>Active</status>`),
  [`${SOURCE}/workflows/Order__c.workflow-meta.xml`]: metadata('Workflow', `
    <fieldUpdates>
        <fullName>Set_Priority_High</fullName>
        <field>Priority__c</field>
        <literalValue>High</literalValue>
        <name>Set priority to high</name>
        <operation>Literal</operation>
    </fieldUpdates>
    <rules>
        <fullName>Hospital orders first</fullName>
        <actions>
            <name>Set_Priority_High</name>
            <type>FieldUpdate</type>
        </actions>
        <active>true</active>
        <criteriaItems>
            <field>Account.Industry</field>
            <operation>equals</operation>
            <value>Healthcare</value>
        </criteriaItems>
        <triggerType>onCreateOnly</triggerType>
    </rules>`),
  [`${SOURCE}/approvalProcesses/Order__c.Big_Orders.approvalProcess-meta.xml`]: metadata('ApprovalProcess', `
    <active>true</active>
    <approvalStep>
        <assignedApprover>
            <approver>
                <name>Finance_Director</name>
                <type>user</type>
            </approver>
        </assignedApprover>
        <entryCriteria>
            <criteriaItems>
                <field>Order__c.Amount__c</field>
                <operation>greaterOrEqual</operation>
                <value>50000</value>
            </criteriaItems>
        </entryCriteria>
        <ifCriteriaNotMet>ApproveRecord</ifCriteriaNotMet>
        <label>Finance signs</label>
        <name>Finance_signs</name>
    </approvalStep>
    <entryCriteria>
        <formula>ISPICKVAL(Status__c, &quot;Submitted&quot;)</formula>
    </entryCriteria>
    <label>Big orders</label>`),
  [`${SOURCE}/assignmentRules/Case.assignmentRules-meta.xml`]: metadata('AssignmentRules', `
    <assignmentRule>
        <fullName>Complaints</fullName>
        <active>true</active>
        <ruleEntry>
            <assignedTo>Refund_Desk</assignedTo>
            <assignedToType>Queue</assignedToType>
            <criteriaItems>
                <field>Case.Reason</field>
                <operation>equals</operation>
                <value>Broken goods</value>
            </criteriaItems>
        </ruleEntry>
    </assignmentRule>`),
  [`${SOURCE}/duplicateRules/Account.Same_Tax_Number.duplicateRule-meta.xml`]: metadata('DuplicateRule', `
    <actionOnInsert>Block</actionOnInsert>
    <actionOnUpdate>Allow</actionOnUpdate>
    <alertText>We know this company already.</alertText>
    <duplicateRuleMatchRules>
        <matchingRule>Tax_Number</matchingRule>
    </duplicateRuleMatchRules>
    <isActive>true</isActive>
    <masterLabel>Same tax number</masterLabel>`),

  // ── who may do what ─────────────────────────────────────────────────────
  [`${SOURCE}/permissionsets/Order_Clerk.permissionset-meta.xml`]: metadata('PermissionSet', `
    <customPermissions>
        <enabled>true</enabled>
        <name>Waive_Freight</name>
    </customPermissions>
    <description>For the people of the order desk</description>
    <hasActivationRequired>false</hasActivationRequired>
    <label>Order clerk</label>
    <objectPermissions>
        <allowCreate>true</allowCreate>
        <allowDelete>false</allowDelete>
        <allowEdit>true</allowEdit>
        <allowRead>true</allowRead>
        <modifyAllRecords>false</modifyAllRecords>
        <object>Order__c</object>
        <viewAllRecords>false</viewAllRecords>
    </objectPermissions>`),
  [`${SOURCE}/sharingRules/Order__c.sharingRules-meta.xml`]: metadata('SharingRules', `
    <sharingCriteriaRules>
        <fullName>Export_Orders</fullName>
        <accessLevel>Read</accessLevel>
        <label>Export orders</label>
        <sharedTo>
            <role>Customs_Officer</role>
        </sharedTo>
        <criteriaItems>
            <field>Country__c</field>
            <operation>notEqual</operation>
            <value>DE</value>
        </criteriaItems>
    </sharingCriteriaRules>`),

  // ── values and texts that the code reads ────────────────────────────────
  [`${SOURCE}/customMetadata/Limit.Express.md-meta.xml`]: metadata('CustomMetadata', `
    <label>Express delivery</label>
    <protected>false</protected>
    <values>
        <field>Max_Weight__c</field>
        <value xmlns:xsd="http://www.w3.org/2001/XMLSchema" xsi:type="xsd:double">31.5</value>
    </values>
    <values>
        <field>Carrier_Api_Key__c</field>
        <value xsi:type="xsd:string">made-up-key-7654321</value>
    </values>`),
  [`${SOURCE}/labels/CustomLabels.labels-meta.xml`]: metadata('CustomLabels', `
    <labels>
        <fullName>Credit_Exhausted</fullName>
        <language>en_US</language>
        <protected>true</protected>
        <shortDescription>Credit exhausted</shortDescription>
        <value>The credit line of this customer is used up.</value>
    </labels>`),

  // ── code ────────────────────────────────────────────────────────────────
  [`${SOURCE}/classes/OrderService.cls`]: `/**
 * Prices and approvals of an order.
 */
public with sharing class OrderService {
    public static final Decimal MAX_CLERK_DISCOUNT = 0.05;

    @AuraEnabled(cacheable=true)
    public static List<Order__c> openOrders(Id accountId) {
        return [SELECT Id FROM Order__c WHERE Account__c = :accountId WITH SECURITY_ENFORCED];
    }

    public void approve(Order__c order) {
        if (order.Discount__c > MAX_CLERK_DISCOUNT && !FeatureManagement.checkPermission('Approve_Rebate')) {
            throw new OrderException('Only the rebate desk may approve this order');
        }
        order.Status__c = 'Approved';
    }

    public class OrderException extends Exception {}
}
`,
  [`${SOURCE}/classes/OrderService.cls-meta.xml`]: metadata('ApexClass', '    <apiVersion>58.0</apiVersion>\n    <status>Active</status>'),
  [`${SOURCE}/triggers/OrderTrigger.trigger`]: `trigger OrderTrigger on Order__c (before insert, before update) {
    for (Order__c order : Trigger.new) {
        if (order.Amount__c < 0) order.addError('An order cannot be negative');
    }
}
`,
  [`${SOURCE}/pages/OrderApproval.page`]: `<apex:page standardController="Order__c" extensions="OrderApprovalController">
    <apex:form id="approval">
        <apex:inputField value="{!Order__c.Discount__c}"/>
        <apex:commandButton value="Approve" action="{!approve}" rendered="{!$Permission.Approve_Rebate}"/>
    </apex:form>
</apex:page>
`,
  [`${SOURCE}/aura/OrderPanel/OrderPanel.cmp`]: `<aura:component controller="OrderService">
    <aura:attribute name="order" type="Order__c"/>
    <aura:method name="refresh" action="{!c.doRefresh}"/>
    <aura:if isTrue="{!v.order.Amount__c > 10000}">
        <lightning:button label="Ask the manager" onclick="{!c.askManager}" disabled="{!not(v.canApprove)}"/>
    </aura:if>
</aura:component>
`,

  // ── what holds no rule ──────────────────────────────────────────────────
  [`${SOURCE}/layouts/Order__c-Order Layout.layout-meta.xml`]: metadata('Layout', `
    <layoutSections>
        <label>Freight paperwork</label>
    </layoutSections>`),
  [`${SOURCE}/objectTranslations/Order__c-de/Order__c-de.objectTranslation-meta.xml`]: metadata('CustomObjectTranslation', `
    <caseValues>
        <plural>false</plural>
        <value>Auftrag</value>
    </caseValues>`),
  [`${SOURCE}/translations/de.translation-meta.xml`]: metadata('Translations', '    <label>Frachtpapiere</label>'),

  // ── the older format ────────────────────────────────────────────────────
  'src/objects/Invoice__c.object': metadata('CustomObject', `
    <fields>
        <fullName>Due_Date__c</fullName>
        <defaultValue>TODAY() + 30</defaultValue>
        <label>Due date</label>
        <type>Date</type>
    </fields>
    <label>Invoice</label>
    <validationRules>
        <fullName>Paid_Is_Final</fullName>
        <active>true</active>
        <errorConditionFormula>ISCHANGED(Amount__c) &amp;&amp; PRIORVALUE(Paid__c)</errorConditionFormula>
        <errorMessage>A settled bill cannot be changed.</errorMessage>
    </validationRules>`),
  'src/profiles/Sales %26 Service.profile': metadata('Profile', `
    <custom>true</custom>
    <objectPermissions>
        <allowCreate>false</allowCreate>
        <allowDelete>true</allowDelete>
        <allowEdit>false</allowEdit>
        <allowRead>true</allowRead>
        <modifyAllRecords>false</modifyAllRecords>
        <object>Invoice__c</object>
        <viewAllRecords>true</viewAllRecords>
    </objectPermissions>
    <userPermissions>
        <enabled>true</enabled>
        <name>ExportReport</name>
    </userPermissions>`),
  'src/layouts/Invoice__c-Invoice Layout.layout': metadata('Layout', '    <showEmailCheckbox>false</showEmailCheckbox>'),
}

export const abapGit = (serializer: string, body: string) =>
  xml(`<abapGit version="v1.0.0" serializer="LCL_OBJECT_${serializer}" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
${body.replace(/^\n|\n\s*$/g, '')}
  </asx:values>
 </asx:abap>
</abapGit>`)

export const ABAPGIT_FILES: Record<string, string> = {
  'src/zorder/package.devc.xml': abapGit('DEVC', `
   <DEVC>
    <CTEXT>Order desk of the trading company</CTEXT>
   </DEVC>`),
  'src/zorder/zcl_order.clas.abap': `CLASS zcl_order DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC .

  PUBLIC SECTION.
    INTERFACES zif_order .
    METHODS check_credit
      IMPORTING !iv_amount TYPE zorder-netwr
      RAISING   zcx_order .
ENDCLASS.



CLASS zcl_order IMPLEMENTATION.


  METHOD check_credit.
* only the credit desk may go over the limit
    AUTHORITY-CHECK OBJECT 'Z_ORDER'
      ID 'ACTVT' FIELD '02'.
    IF sy-subrc <> 0 AND iv_amount > 25000.
      MESSAGE e017(zorder) INTO DATA(lv_dummy).
      RAISE EXCEPTION TYPE zcx_order.
    ENDIF.
  ENDMETHOD.


  METHOD zif_order~release.
    UPDATE zorder SET status = 'R' WHERE vbeln = @mv_order.
  ENDMETHOD.
ENDCLASS.
`,
  'src/zorder/zcl_order.clas.xml': abapGit('CLAS', `
   <VSEOCLASS>
    <CLSNAME>ZCL_ORDER</CLSNAME>
    <LANGU>E</LANGU>
    <DESCRIPT>Sales order with its credit check</DESCRIPT>
    <STATE>1</STATE>
    <CLSCCINCL>X</CLSCCINCL>
   </VSEOCLASS>`),
  'src/zorder/zorder_entry.prog.abap': `*&---------------------------------------------------------------------*
*& Report ZORDER_ENTRY
*&---------------------------------------------------------------------*
REPORT zorder_entry.

PARAMETERS p_vbeln TYPE vbeln OBLIGATORY.

AT SELECTION-SCREEN ON p_vbeln.
  PERFORM check_open_order.

START-OF-SELECTION.
  WRITE text-001.

FORM check_open_order.
  SELECT SINGLE status FROM zorder INTO @DATA(lv_status) WHERE vbeln = @p_vbeln.
ENDFORM.
`,
  'src/zorder/zorder_entry.prog.xml': abapGit('PROG', `
   <PROGDIR>
    <NAME>ZORDER_ENTRY</NAME>
    <SUBC>1</SUBC>
   </PROGDIR>
   <TPOOL>
    <item>
     <ID>I</ID>
     <KEY>001</KEY>
     <ENTRY>Goods leave the yard on the next working day</ENTRY>
     <LENGTH>60</LENGTH>
    </item>
    <item>
     <ID>R</ID>
     <ENTRY>Entry of telephone orders</ENTRY>
     <LENGTH>25</LENGTH>
    </item>
   </TPOOL>`),
  'src/zorder/zorder.tabl.xml': abapGit('TABL', `
   <DD02V>
    <TABNAME>ZORDER</TABNAME>
    <DDLANGUAGE>E</DDLANGUAGE>
    <TABCLASS>TRANSP</TABCLASS>
    <DDTEXT>Order headers</DDTEXT>
   </DD02V>
   <DD03P_TABLE>
    <DD03P>
     <FIELDNAME>VBELN</FIELDNAME>
     <KEYFLAG>X</KEYFLAG>
     <ROLLNAME>VBELN_VA</ROLLNAME>
    </DD03P>
    <DD03P>
     <FIELDNAME>DEPOT</FIELDNAME>
     <CHECKTABLE>ZDEPOT</CHECKTABLE>
     <DDTEXT>Depot the goods leave from</DDTEXT>
    </DD03P>
    <DD03P>
     <FIELDNAME>.INCLUDE</FIELDNAME>
     <PRECFIELD>ZADMIN</PRECFIELD>
    </DD03P>
   </DD03P_TABLE>`),
  'src/zorder/zorder_status.doma.xml': abapGit('DOMA', `
   <DD01V>
    <DOMNAME>ZORDER_STATUS</DOMNAME>
    <DATATYPE>CHAR</DATATYPE>
    <LENG>000001</LENG>
    <DDTEXT>State of an order</DDTEXT>
   </DD01V>
   <DD07V_TAB>
    <DD07V>
     <VALPOS>0001</VALPOS>
     <DOMVALUE_L>R</DOMVALUE_L>
     <DDTEXT>Released to the yard</DDTEXT>
    </DD07V>
    <DD07V>
     <VALPOS>0002</VALPOS>
     <DOMVALUE_L>S</DOMVALUE_L>
     <DDTEXT>Stopped by the credit desk</DDTEXT>
    </DD07V>
   </DD07V_TAB>
   <DD07_TEXTS>
    <item>
     <DDTEXT>Vom Kreditwesen angehalten</DDTEXT>
    </item>
   </DD07_TEXTS>`),
  'src/zorder/zorder.msag.xml': abapGit('MSAG', `
   <T100A>
    <ARBGB>ZORDER</ARBGB>
    <MASTERLANG>E</MASTERLANG>
    <STEXT>Messages of the order desk</STEXT>
   </T100A>
   <T100>
    <T100>
     <SPRSL>E</SPRSL>
     <ARBGB>ZORDER</ARBGB>
     <MSGNR>017</MSGNR>
     <TEXT>Ask the credit desk before you go over the limit</TEXT>
    </T100>
   </T100>`),
  'src/zorder/zorder_tools.fugr.xml': abapGit('FUGR', `
   <AREAT>Tools of the order desk</AREAT>
   <FUNCTIONS>
    <item>
     <FUNCNAME>Z_ORDER_FREIGHT</FUNCNAME>
     <SHORT_TEXT>Freight charge by weight and zone</SHORT_TEXT>
    </item>
   </FUNCTIONS>`),
  'src/zorder/zorder_tools.fugr.z_order_freight.abap': 'FUNCTION z_order_freight.\n*"----------------------------------------------------------------------\n*"  IMPORTING\n*"     REFERENCE(IV_WEIGHT) TYPE  BRGEW\n*"----------------------------------------------------------------------\n  ev_charge = iv_weight * 3.\nENDFUNCTION.\n',
  'src/zorder/zi_order.ddls.asddls': "@AbapCatalog.viewEnhancementCategory: [#NONE]\n@EndUserText.label: 'Orders for the credit desk'\ndefine root view entity ZI_Order\n  as select from zorder\n{\n  key vbeln as OrderId,\n      netwr as NetAmount\n}\nwhere status <> 'S'\n",
  'src/zorder/zi_order.dcls.asdcls': "@MappingRole: true\ndefine role ZI_ORDER {\n  grant select on ZI_Order\n    where ( Depot ) = aspect pfcg_auth( Z_ORDER, DEPOT, ACTVT = '03' );\n}\n",
  'src/zorder/zi_order.bdef.asbdef': 'managed;\n\ndefine behavior for ZI_Order alias Order\nlock master\n{\n  create; update;\n  validation checkCreditLimit on save { field NetAmount; }\n  determination setDepot on modify { create; }\n  action release result [1] $self;\n}\n',
  'src/#acme#tools/#acme#cl_log.clas.xml': abapGit('CLAS', `
   <VSEOCLASS>
    <CLSNAME>/ACME/CL_LOG</CLSNAME>
    <DESCRIPT>Log of the freight interface</DESCRIPT>
   </VSEOCLASS>`),
}

/** Ten classes of Visual Basic 6 and ten of Apex, each as somebody could have written or exported it. */
export const CLASS_SAMPLES: ReadonlyArray<{ language: 'Apex' | 'Visual Basic 6'; about: string; text: string }> = [
  { language: 'Visual Basic 6', about: 'as Visual Basic saves it', text: 'VERSION 1.0 CLASS\r\nBEGIN\r\n  MultiUse = -1  \'True\r\nEND\r\nAttribute VB_Name = "COrder"\r\nAttribute VB_Creatable = True\r\nOption Explicit\r\n\r\nPublic Function Total() As Currency\r\nEnd Function\r\n' },
  { language: 'Visual Basic 6', about: 'with only its attributes', text: 'Attribute VB_Name = "CInvoice"\nAttribute VB_GlobalNameSpace = False\nPrivate mTotal As Currency\n' },
  { language: 'Visual Basic 6', about: 'without a head', text: 'Option Explicit\n\nPrivate mName As String\n\nPublic Property Get Name() As String\n    Name = mName\nEnd Property\n' },
  { language: 'Visual Basic 6', about: 'that starts with comments', text: "' ======================\n' Class of the order desk\n' ======================\n\nPublic Sub Save()\n    If Total > 1000 Then Err.Raise 5\nEnd Sub\n" },
  { language: 'Visual Basic 6', about: 'without Option Explicit', text: 'Private WithEvents mTimer As Timer\n\nPrivate Sub mTimer_Tick()\nEnd Sub\n' },
  { language: 'Visual Basic 6', about: 'that implements an interface', text: 'VERSION 1.0 CLASS\nBEGIN\n  MultiUse = -1\nEND\nImplements IOrder\n\nPrivate Function IOrder_Total() As Double\nEnd Function\n' },
  { language: 'Visual Basic 6', about: 'with only fields', text: 'Public CustomerName As String\nPublic Amount As Currency\n' },
  { language: 'Visual Basic 6', about: 'that speaks of a class { in a comment', text: "' was: public class Order {\nOption Explicit\nPublic Function Check() As Boolean\nEnd Function\n" },
  { language: 'Visual Basic 6', about: 'in small letters', text: 'version 1.0 class\nbegin\n  multiuse = -1\nend\nattribute vb_name = "corder"\npublic sub approve()\nend sub\n' },
  { language: 'Visual Basic 6', about: 'with a German word and a long licence', text: `${"' Lizenz: nur für den eigenen Gebrauch\n".repeat(60)}Option Explicit\nPrivate Größe As Long\nPublic Function Prüfen() As Boolean\nEnd Function\nPublic Sub Save()\nEnd Sub\n` },
  { language: 'Apex', about: 'with sharing', text: 'public with sharing class OrderService {\n    public void save() {}\n}\n' },
  { language: 'Apex', about: 'a test', text: "@isTest(SeeAllData=false)\nprivate class OrderServiceTest {\n    @isTest static void saves() { System.assertEquals(1, 1, 'Sub Save()'); }\n}\n" },
  { language: 'Apex', about: 'global, with a comment above it', text: '/**\n * Option Explicit was the rule in the old program.\n * Public Function Total() As Currency\n */\nglobal without sharing class OrderApi {\n    global static String get() { return null; }\n}\n' },
  { language: 'Apex', about: 'an interface', text: 'public interface Pricing {\n    Decimal priceOf(Order__c order);\n}\n' },
  { language: 'Apex', about: 'an enumeration', text: 'public enum Season { WINTER, SPRING }\n' },
  { language: 'Apex', about: 'that extends and implements', text: 'public inherited sharing class NightlyBatch extends Base.Job implements Database.Batchable<SObject>, Schedulable\n{\n}\n' },
  { language: 'Apex', about: 'with the brace on the next line and tabs', text: '\n\n\tPUBLIC VIRTUAL CLASS Tax\n\t{\n\t}\n' },
  { language: 'Apex', about: 'with several annotations', text: "@RestResource(urlMapping='/orders/*')\n@NamespaceAccessible\nglobal with sharing class OrderResource {\n}\n" },
  { language: 'Apex', about: 'an abstract one with line comments', text: '// Attribute of the order: VB_Name is not one\npublic abstract class Handler {\n    protected abstract void run();\n}\n' },
  { language: 'Apex', about: 'without a modifier', text: 'class Helper { Integer i = 0; }\n' },
]

/** Files of other languages that end in `.cls` too. */
export const OTHER_CLASSES: readonly string[] = [
  '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{report}[2020/01/01 A class]\n\\LoadClass{article}\n',
  '%% a class for letters\n\\DeclareOption*{\\PassOptionsToClass{\\CurrentOption}{letter}}\n',
  'Class Demo.Order Extends %Persistent\n{\n\nProperty Amount As %Numeric;\n\nMethod Total() As %Numeric\n{\n}\n\n}\n',
  'USING Progress.Lang.*.\n\nCLASS app.Order INHERITS app.Base:\n  METHOD PUBLIC VOID Save():\n  END METHOD.\nEND CLASS.\n',
  '',
]
