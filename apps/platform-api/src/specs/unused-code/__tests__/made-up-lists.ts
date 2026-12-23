/** DBR-8: made-up files that say what production called, of the made-up system in packages/code-graph (`UNUSED_SYSTEM`). */

const b64 = (content: string | Uint8Array) => Buffer.from(content as string).toString('base64')
export const listFile = (content: string | Uint8Array, name = 'calls.csv') => ({ name, content: b64(content) })
export const bytesOf = (content: string) => new Uint8Array(Buffer.from(content))

/** A mainframe's usage records: OLDPROG did not run, YEAREND ran once in twelve months. */
export const PROGRAMS = 'PROGRAM;RUNS\nPAYROLL;365\nTAXCALC;12\nYEAREND;1\nOLDPROG;0\n'

/** A gateway's report, with addresses of customers in it. */
export const ROUTES = `"Report of the gateway",,
Method,Path,Requests,Last seen
GET,https://shop.example/api/orders/4711?token=abc,"1,204",2026-12-01
GET,/api/orders/4712,30,2026-12-02
GET,/api/orders/8f14e45f-ceea-467f-a0e6-0b1c2d3e4f50,1,2026-12-02
POST,/api/orders/new,7,2026-12-02
GET,/customers/jane.miller@example.com/orders,3,2026-12-03
`

/** The statistics of a database, by package. */
export const ROUTINES = 'OBJECT_NAME,PROCEDURE_NAME,CALLS\nOLD_API,RUN_JOBS,52\nOLD_API,NEVER_CALLED,0\nREPORTS_API,YEARLY,1\n'

export const LCOV = `TN:
SF:/home/jane/shop/api/orders.ts
FN:1,showOrder
FN:9,oldReport
FNDA:41,showOrder
FNDA:0,oldReport
FNF:2
FNH:1
DA:1,41
DA:2,41
DA:9,0
end_of_record
SF:/home/jane/shop/api/island.ts
FN:1,alone
FNDA:0,alone
DA:1,0
DA:2,0
end_of_record
`

/** As LCOV 2.2 and later write it. */
export const LCOV_NEW = `TN:
SF:src/api/orders.ts
FNL:0,1,3
FNA:0,41,showOrder
FNL:1,9,12
FNA:1,0,oldReport
FNF:2
FNH:1
DA:1,41
DA:9,0
end_of_record
`

export const COBERTURA = `<?xml version="1.0" ?>
<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">
<coverage line-rate="0.5" version="1.9" timestamp="1764547200">
  <sources><source>/app</source></sources>
  <packages><package name="Shop"><classes>
    <class name="Shop.Orders" filename="src\\Orders.cs" line-rate="0.5"><methods>
      <method name="Show" signature="(int)" line-rate="1"><lines><line number="3" hits="12"/><line number="4" hits="11"/></lines></method>
      <method name="Old" signature="()" line-rate="0"><lines><line number="9" hits="0"/></lines></method>
      <method name=".ctor" signature="()" line-rate="1"><lines><line number="1" hits="12"/></lines></method>
    </methods><lines><line number="3" hits="12"/><line number="9" hits="0"/></lines></class>
    <class name="Shop.Orders/&lt;LoadAsync&gt;d__4" filename="src\\Orders.cs"><methods>
      <method name="MoveNext" signature="()" line-rate="1"><lines><line number="20" hits="5"/></lines></method>
    </methods><lines><line number="20" hits="5"/></lines></class>
    <class name="Shop.Attic" filename="src\\Attic.cs"><methods/><lines><line number="1" hits="0"/></lines></class>
  </classes></package></packages>
</coverage>
`

export const JACOCO = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd"><report name="shop">
<sessioninfo id="app-1" start="1733011200000" dump="1764547200000"/>
<package name="shop"><class name="shop/Old" sourcefilename="Old.java">
<method name="&lt;init&gt;" desc="()V" line="2"><counter type="INSTRUCTION" missed="0" covered="3"/><counter type="METHOD" missed="0" covered="1"/></method>
<method name="unusedPrivate" desc="()V" line="4"><counter type="INSTRUCTION" missed="9" covered="0"/><counter type="METHOD" missed="1" covered="0"/></method>
<method name="total" desc="(I)I" line="8"><counter type="METHOD" missed="1" covered="0"/></method>
<method name="total" desc="(J)J" line="12"><counter type="METHOD" missed="0" covered="1"/></method>
<counter type="METHOD" missed="2" covered="2"/></class>
<sourcefile name="Old.java"><line nr="2" mi="0" ci="3" mb="0" cb="0"/><counter type="INSTRUCTION" missed="9" covered="8"/></sourcefile></package>
<group name="attic"><package name="shop/attic"><sourcefile name="Attic.java"><counter type="INSTRUCTION" missed="9" covered="0"/></sourcefile></package></group>
</report>
`
