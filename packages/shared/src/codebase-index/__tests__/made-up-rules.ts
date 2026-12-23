/** Made-up files of rules (CIX-8): processes, decision tables and rules of a shop and its suppliers. No real company's. */
import { strToU8, zipSync } from 'fflate'

const definitions = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:camunda="http://camunda.org/schema/1.0/bpmn" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" targetNamespace="http://shop.test/processes">
${body}
</bpmn:definitions>
`

/** Two gateways and a timer; its elements stand in the order a modeller saved them in, not in that of the process. */
export const ORDER_APPROVAL = definitions(`  <bpmn:process id="orderApproval" name="Order approval" isExecutable="true">
    <bpmn:documentation>Every order of a new customer goes through here.</bpmn:documentation>
    <bpmn:laneSet id="lanes">
      <bpmn:lane id="lane1" name="Sales">
        <bpmn:flowNodeRef>checkOrder</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="lane2" name="Manager">
        <bpmn:flowNodeRef>askManager</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:endEvent id="shipped" name="Order shipped" />
    <bpmn:endEvent id="refused" name="Order refused" />
    <bpmn:exclusiveGateway id="isApproved" name="Approved?" default="notApproved" />
    <bpmn:userTask id="askManager" name="Ask the manager" camunda:candidateGroups="managers" camunda:dueDate="P5D">
      <bpmn:documentation>The manager sees the last three orders.</bpmn:documentation>
    </bpmn:userTask>
    <bpmn:intermediateCatchEvent id="waitForPayment" name="Time to pay">
      <bpmn:timerEventDefinition>
        <bpmn:timeDuration xsi:type="bpmn:tFormalExpression">P14D</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>
    <bpmn:startEvent id="received" name="Order received" />
    <bpmn:userTask id="checkOrder" name="Check the order" camunda:assignee="\${clerk}" />
    <bpmn:exclusiveGateway id="isLarge" name="Large order?" />
    <bpmn:serviceTask id="ship" name="Ship the order" camunda:delegateExpression="\${shipOrder}" />
    <bpmn:sequenceFlow id="f8" sourceRef="waitForPayment" targetRef="ship" />
    <bpmn:sequenceFlow id="notApproved" name="No" sourceRef="isApproved" targetRef="refused" />
    <bpmn:sequenceFlow id="f7" name="Yes" sourceRef="isApproved" targetRef="waitForPayment">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${approved == true}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="f1" sourceRef="received" targetRef="checkOrder" />
    <bpmn:sequenceFlow id="f2" sourceRef="checkOrder" targetRef="isLarge" />
    <bpmn:sequenceFlow id="f3" name="Yes" sourceRef="isLarge" targetRef="askManager">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression"><![CDATA[\${amount > 25000}]]></bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="f4" name="No" sourceRef="isLarge" targetRef="waitForPayment">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression"><![CDATA[\${amount <= 25000}]]></bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="f5" sourceRef="askManager" targetRef="isApproved" />
    <bpmn:sequenceFlow id="f9" sourceRef="ship" targetRef="shipped" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="diagram"><bpmndi:BPMNPlane id="plane" bpmnElement="orderApproval"><bpmndi:BPMNShape id="drawnOnly" bpmnElement="ship" /></bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`)

/** Goes back until the invoice is right; a timer on the border of a task reminds, another one ends it. */
export const LOOP = definitions(`  <bpmn:process id="invoice" name="Check an invoice">
    <bpmn:startEvent id="start"><bpmn:timerEventDefinition><bpmn:timeCycle>R/PT24H</bpmn:timeCycle></bpmn:timerEventDefinition></bpmn:startEvent>
    <bpmn:exclusiveGateway id="again" />
    <bpmn:userTask id="correct" name="Correct the invoice" />
    <bpmn:boundaryEvent id="remind" attachedToRef="correct" cancelActivity="false"><bpmn:timerEventDefinition><bpmn:timeDuration>PT48H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
    <bpmn:boundaryEvent id="tooLate" name="Too late" attachedToRef="correct"><bpmn:timerEventDefinition><bpmn:timeDuration>P1M</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
    <bpmn:exclusiveGateway id="right" name="Is it right?" />
    <bpmn:sendTask id="mail" name="Remind the supplier" />
    <bpmn:endEvent id="done" />
    <bpmn:endEvent id="given" name="Given up"><bpmn:errorEventDefinition errorRef="err1" /></bpmn:endEvent>
    <bpmn:sequenceFlow id="a" sourceRef="start" targetRef="again" />
    <bpmn:sequenceFlow id="b" sourceRef="again" targetRef="correct" />
    <bpmn:sequenceFlow id="c" sourceRef="correct" targetRef="right" />
    <bpmn:sequenceFlow id="d" name="no" sourceRef="right" targetRef="again" />
    <bpmn:sequenceFlow id="e" name="yes" sourceRef="right" targetRef="done" />
    <bpmn:sequenceFlow id="f" sourceRef="remind" targetRef="mail" />
    <bpmn:sequenceFlow id="g" sourceRef="tooLate" targetRef="given" />
  </bpmn:process>
  <bpmn:error id="err1" name="Not corrected" errorCode="E-17" />`)

/** A subprocess inside a subprocess, one that a message starts at any time, and a call of another process. */
export const SUBPROCESS = definitions(`  <bpmn:message id="m1" name="Order cancelled" />
  <bpmn:process id="delivery" name="Delivery">
    <bpmn:startEvent id="s" />
    <bpmn:subProcess id="pack" name="Pack the parcels">
      <bpmn:multiInstanceLoopCharacteristics isSequential="true" camunda:collection="\${parcels}" />
      <bpmn:startEvent id="ps" />
      <bpmn:task id="wrap" name="Wrap the goods" />
      <bpmn:subProcess id="weigh" name="Weigh the parcel">
        <bpmn:task id="scale" name="Put it on the scale" />
      </bpmn:subProcess>
      <bpmn:endEvent id="pe" />
      <bpmn:sequenceFlow id="p1" sourceRef="ps" targetRef="wrap" />
      <bpmn:sequenceFlow id="p2" sourceRef="wrap" targetRef="weigh" />
      <bpmn:sequenceFlow id="p3" sourceRef="weigh" targetRef="pe" />
    </bpmn:subProcess>
    <bpmn:callActivity id="hand" name="Hand it to the carrier" calledElement="carrierHandover" />
    <bpmn:businessRuleTask id="fee" name="Find the fee" camunda:decisionRef="shippingFee" />
    <bpmn:endEvent id="e" />
    <bpmn:subProcess id="cancelled" name="The order is cancelled" triggeredByEvent="true">
      <bpmn:startEvent id="cs"><bpmn:messageEventDefinition messageRef="m1" /></bpmn:startEvent>
      <bpmn:task id="back" name="Put the goods back" />
      <bpmn:sequenceFlow id="c1" sourceRef="cs" targetRef="back" />
    </bpmn:subProcess>
    <bpmn:sequenceFlow id="d1" sourceRef="s" targetRef="pack" />
    <bpmn:sequenceFlow id="d2" sourceRef="pack" targetRef="fee" />
    <bpmn:sequenceFlow id="d3" sourceRef="fee" targetRef="hand" />
    <bpmn:sequenceFlow id="d4" sourceRef="hand" targetRef="e" />
  </bpmn:process>`)

/** Two processes in one file, which send each other messages. */
export const TWO_PROCESSES = definitions(`  <bpmn:collaboration id="together">
    <bpmn:participant id="p1" name="Shop" processRef="shopSide" />
    <bpmn:participant id="p2" name="Supplier" processRef="supplierSide" />
    <bpmn:messageFlow id="mf" name="Purchase order" sourceRef="order" targetRef="get" />
    <bpmn:textAnnotation id="note1"><bpmn:text>Only suppliers of the list</bpmn:text></bpmn:textAnnotation>
    <bpmn:association id="as1" sourceRef="order" targetRef="note1" />
  </bpmn:collaboration>
  <bpmn:process id="shopSide" isExecutable="false">
    <bpmn:task id="order" name="Order the goods" />
  </bpmn:process>
  <bpmn:process id="supplierSide" name="Supply" isExecutable="false">
    <bpmn:startEvent id="get" name="Order arrives"><bpmn:messageEventDefinition /></bpmn:startEvent>
    <bpmn:task id="supply" name="Supply the goods" />
    <bpmn:sequenceFlow id="x" sourceRef="get" targetRef="supply" />
  </bpmn:process>`)

/** Ways at the same time, a wait for whichever comes first, and a step that nothing leads to. */
export const PARALLEL = definitions(`  <bpmn:process id="onboarding" name="Welcome a supplier">
    <bpmn:startEvent id="s" />
    <bpmn:parallelGateway id="fork" />
    <bpmn:task id="contract" name="Send the contract" />
    <bpmn:scriptTask id="account" name="Open an account" scriptFormat="groovy"><bpmn:script>account = open(supplier)</bpmn:script></bpmn:scriptTask>
    <bpmn:parallelGateway id="join" />
    <bpmn:eventBasedGateway id="first" />
    <bpmn:intermediateCatchEvent id="signed" name="Signed"><bpmn:signalEventDefinition signalRef="sig" /></bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="month" name="A month is over"><bpmn:timerEventDefinition><bpmn:timeDate>2026-12-31T00:00:00</bpmn:timeDate></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="ok" /><bpmn:endEvent id="not" />
    <bpmn:task id="old" name="Fax the contract" />
    <bpmn:task id="older" name="File the fax" />
    <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="fork" />
    <bpmn:sequenceFlow id="f2" sourceRef="fork" targetRef="contract" />
    <bpmn:sequenceFlow id="f3" sourceRef="fork" targetRef="account" />
    <bpmn:sequenceFlow id="f4" sourceRef="contract" targetRef="join" />
    <bpmn:sequenceFlow id="f5" sourceRef="account" targetRef="join" />
    <bpmn:sequenceFlow id="f6" sourceRef="join" targetRef="first" />
    <bpmn:sequenceFlow id="f7" sourceRef="first" targetRef="signed" />
    <bpmn:sequenceFlow id="f8" sourceRef="first" targetRef="month" />
    <bpmn:sequenceFlow id="f9" sourceRef="signed" targetRef="ok" />
    <bpmn:sequenceFlow id="f10" sourceRef="month" targetRef="not" />
    <bpmn:sequenceFlow id="f11" sourceRef="old" targetRef="older" />
  </bpmn:process>
  <bpmn:signal id="sig" name="Contract signed" />`)

/** A process that wants a file of the computer it is read on. */
export const HOSTILE = `<?xml version="1.0"?>
<!DOCTYPE definitions [
  <!ENTITY secret SYSTEM "file:///etc/passwd">
  <!ENTITY remote SYSTEM "http://attacker.test/collect">
]>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <process id="harmless" name="&secret;"><task id="t" name="&remote;" /></process>
</definitions>
`

/** Saved while its disk ran full. */
export const DAMAGED = ORDER_APPROVAL.slice(0, ORDER_APPROVAL.indexOf('<bpmn:exclusiveGateway id="isLarge"') + 20)

const DMN_HEAD = '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="Shop decisions" namespace="http://shop.test/decisions">'

/** The rows of the discount table: amount, level, discount, and why. */
export const DISCOUNT_ROWS: ReadonlyArray<readonly [string, string, string, string]> = [
  ['&lt; 100', '-', '0', ''],
  ['[100..500[', '"new"', '0', ''],
  ['[100..500[', '"silver"', '2', ''],
  ['[100..500[', '"gold"', '3', ''],
  ['[500..1000[', '"new"', '1', ''],
  ['[500..1000[', '"silver"', '4', ''],
  ['[500..1000[', '"gold"', '6', ''],
  ['[1000..5000[', '"new"', '2', ''],
  ['[1000..5000[', '"silver"', '7', ''],
  ['[1000..5000[', '"gold"', '9.5', 'Agreed at the 2024 fair'],
  ['&gt;= 5000', '"platinum"', '17.5', 'Framework contract'],
  ['&gt;= 5000', '-', '12', ''],
]

/** One decision with a table of 12 rows, as Camunda's modeller writes it. */
export const DISCOUNT_TABLE = `<?xml version="1.0" encoding="UTF-8"?>
${DMN_HEAD}
  <inputData id="order" name="Order" />
  <decision id="discount" name="Discount of an order">
    <informationRequirement id="need1">
      <requiredInput href="#order" />
    </informationRequirement>
    <decisionTable id="discountTable" hitPolicy="FIRST">
      <input id="in1" label="Order total">
        <inputExpression id="ex1" typeRef="number">
          <text>order.total</text>
        </inputExpression>
      </input>
      <input id="in2" label="Customer level">
        <inputExpression id="ex2" typeRef="string">
          <text>customer.level</text>
        </inputExpression>
      </input>
      <output id="out1" label="Discount in percent" name="discount" typeRef="number" />
${DISCOUNT_ROWS.map(([amount, level, discount, why], i) => `      <rule id="row${i + 1}">${why ? `
        <description>${why}</description>` : ''}
        <inputEntry id="a${i + 1}">
          <text>${amount}</text>
        </inputEntry>
        <inputEntry id="b${i + 1}">
          <text>${level}</text>
        </inputEntry>
        <outputEntry id="c${i + 1}">
          <text>${discount}</text>
        </outputEntry>
      </rule>`).join('\n')}
    </decisionTable>
  </decision>
</definitions>
`

export const EMPTY_TABLE = `${DMN_HEAD}
  <decision id="later" name="To be decided"><decisionTable id="t"><input id="i"><inputExpression><text>x</text></inputExpression></input><output id="o" name="y" /></decisionTable></decision>
</definitions>`

/** Every other way to write a decision, and what values can be. */
export const EXPRESSIONS = `${DMN_HEAD}
  <itemDefinition id="level" name="tLevel"><typeRef>string</typeRef><allowedValues><text>"new","silver","gold"</text></allowedValues></itemDefinition>
  <businessKnowledgeModel id="vatOf" name="VAT of">
    <encapsulatedLogic><formalParameter name="net" /><formalParameter name="country" /><literalExpression><text>if country = "DE" then net * 0.19 else 0</text></literalExpression></encapsulatedLogic>
  </businessKnowledgeModel>
  <knowledgeSource id="law" name="VAT law of 2025" />
  <decision id="gross" name="Gross price">
    <question>What does the customer pay?</question>
    <knowledgeRequirement><requiredKnowledge href="#vatOf" /></knowledgeRequirement>
    <authorityRequirement><requiredAuthority href="#law" /></authorityRequirement>
    <context>
      <contextEntry><variable name="shipping" /><literalExpression><text>if net &gt; 50 then 0 else 4.9</text></literalExpression></contextEntry>
      <contextEntry><literalExpression><text>net + shipping</text></literalExpression></contextEntry>
    </context>
  </decision>
  <decision id="risk" name="Risk points">
    <decisionTable hitPolicy="COLLECT" aggregation="SUM">
      <input label="Late payments"><inputExpression><text>late</text></inputExpression><inputValues><text>0,1,2,"more"</text></inputValues></input>
      <output name="points"><defaultOutputEntry><text>5</text></defaultOutputEntry></output>
      <output name="note" />
      <annotation name="Since" />
      <rule><inputEntry><text>2</text></inputEntry><outputEntry><text>30</text></outputEntry><outputEntry><text>"a | b"</text></outputEntry><annotationEntry><text>2019</text></annotationEntry></rule>
    </decisionTable>
  </decision>
  <decision id="season" name="Season"><variable name="season" /><literalExpression><text>if month &gt; 5
then "summer"
else "winter"</text></literalExpression></decision>
</definitions>`

/** Rules as text: a comment with the reason, attributes, and the words `rule`, `when` and `end` where they are none. */
export const RULES_DRL = `package shop.pricing;

import shop.Order;
global java.util.List notes;

declare Bonus
  points : int
end

/*
 * Agreed with the works council in 2023.
 */
rule "Night surcharge" extends "Surcharges"
  salience 10
  agenda-group "pay"
  when
    $s : Shift( hour >= 22, label != "rule \\"when\\" end" )
    not Holiday( ) // then it is another rule
  then
    // the end of the shift counts
    $s.setSurcharge( 25 );
    update( $s );
end

rule Audit @author(finance) when then notes.add("ran"); end

query "late shifts" ( int from )
  Shift( hour >= from )
end
`

/** The same kind of rules in a table, as people keep it in Excel and save it as text. */
export const DECISION_CSV = `,RuleSet,shop.pricing
,Import,shop.Order
,,,,
,"RuleTable Freight",,,
,CONDITION,CONDITION,ACTION,DESCRIPTION
,$o : Order...,$o : Order...,$o,
,weight >= $param,"country == ""$param""",setFreight($param);,
,Weight from,Country,Freight,Why
,30,CH,89.5,"Customs,
two days"
,30,,45,
,,,,
,0,,4.9,
`

type Cell = string | number | null

/** An Excel workbook with one sheet; `merged` are ranges such as `C6:D6`. */
export function workbook(rows: ReadonlyArray<readonly Cell[]>, merged: readonly string[] = [], more: Record<string, string> = {}): Uint8Array {
  const strings: string[] = []
  const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const cells = rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => {
    if (cell === null) return ''
    const ref = `${String.fromCharCode(65 + c)}${r + 1}`
    return typeof cell === 'number' ? `<c r="${ref}"><v>${cell}</v></c>` : `<c r="${ref}" t="s"><v>${strings.push(cell) - 1}</v></c>`
  }).join('')}</row>`).join('')
  const parts = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Rules" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${cells}</sheetData>${merged.length > 0 ? `<mergeCells>${merged.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : ''}</worksheet>`,
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>RuleTable of another sheet</t></is></c></row></sheetData></worksheet>',
    'xl/sharedStrings.xml': `<sst>${strings.map(s => `<si><t>${xml(s)}</t></si>`).join('')}</sst>`,
    ...more,
  }
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, text]) => [name, strToU8(text)])))
}

/** A decision table as Drools' documentation lays it out, with one object above two conditions. */
export const DECISION_WORKBOOK = (): Uint8Array =>
  workbook([
    [null, 'RuleSet', 'shop.returns'],
    [null, 'Import', 'shop.Return'],
    [],
    [null, 'RuleTable Returns'],
    [null, 'NAME', 'CONDITION', 'CONDITION', 'ACTION', 'PRIORITY'],
    [null, null, '$r : Return', null, '$r'],
    [null, null, 'days <= $param', 'reason == "$param"', 'setRefund($param);'],
    [null, 'Name', 'Days since the sale', 'Reason', 'Refund in percent', 'Priority'],
    [null, 'Broken', 730, 'broken', 100, 5],
    [null, 'Changed mind', 14, null, 100, 1],
    [null, 'Late', 30, null, 62.5, 1],
  ], ['B4:F4', 'C6:D6'])
