import { describe, expect, test } from 'bun:test'
import { apiCallsIn, apiVersionState, comparableIn, factsOf, foundIn, notedNames, placeOf, SALESFORCE_API_VERSIONS, saidAbout, verdictOf, verdictOfCalls, type InventoryPlatform } from '../index.ts'
import { namesNoted, usesIn, withoutComments } from '../names.ts'

const uses = (path: string, text: string) => factsOf(path, placeOf(path)!, text).uses ?? []
const noted = (platform: InventoryPlatform, ...texts: string[]) => notedNames(platform, texts.map((text, ordinal) => ({ file: 'notes', ordinal, heading: '', text })))

const FEED = `public class FeedPoster {
  public void post(Id order) {
    ConnectApi.ChatterFeeds.postFeedElement(Network.getNetworkId(), order, ConnectApi.FeedElementType.FeedItem, 'Shipped');
  }
}`
const PRINT = `public class PrintController {
  // getContentAsPDF is called below
  public Blob print(PageReference page) {
    return page.getContentAsPDF();
  }
}`

describe('names in the code of Salesforce', () => {
  test('a call of the platform is known by its whole name and by its class', () => {
    expect(uses('classes/FeedPoster.cls', FEED)).toEqual(expect.arrayContaining(['connectapi.chatterfeeds.postfeedelement', 'connectapi.chatterfeeds', 'network.getnetworkid']))
  })
  test('a method on a variable, with the type of the variable', () => {
    expect(uses('classes/PrintController.cls', PRINT)).toEqual(expect.arrayContaining(['pagereference', 'getcontentaspdf']))
  })
  test('tags and modules of pages', () => {
    expect(uses('lwc/tile/tile.html', '<template><lightning-record-edit-form></lightning-record-edit-form><!-- <lightning-old-thing> --></template>')).toEqual(['lightning-record-edit-form'])
    expect(uses('lwc/tile/tile.js', "import { getRecord } from 'lightning/uiRecordApi'")).toContain('lightning/uirecordapi')
  })
  test('names of the team and local variables are none, and a word of the language is a weak one', () => {
    const found = uses('classes/A.cls', 'public class A {\n  void a() { Decimal orderTotal = 0; for (Order__c o : [SELECT Id, Total__c FROM Order__c]) orderTotal += o.Total__c; Account x; }\n}')
    expect(found).toContain('~account')
    expect(found.filter(n => /ordertotal|__c/.test(n))).toEqual([])
  })
})

describe('names in the code of SAP', () => {
  const ABAP = `REPORT zorder_entry.
* CALL FUNCTION 'BAPI_IN_COMMENT'
TABLES: vbak.
DATA lo_grid TYPE REF TO cl_gui_alv_grid. " cl_in_comment
DATA lt_items TYPE STANDARD TABLE OF bapisditm.
CALL FUNCTION 'BAPI_SALESORDER_CREATEFROMDAT1'
  EXPORTING text = 'say "hello"'.
SELECT * FROM vbap INTO TABLE @lt_items.
SUBMIT rvkred77.
PERFORM check(sapmv45a).
cl_abap_typedescr=>describe_by_name( 'X' ).`
  test('what is called, read and included, and nothing of a comment', () => {
    const found = uses('src/zorder_entry.prog.abap', ABAP)
    expect(found).toEqual(expect.arrayContaining(['vbak', 'cl_gui_alv_grid', 'bapisditm', 'bapi_salesorder_createfromdat1', 'vbap', 'rvkred77', 'sapmv45a', 'cl_abap_typedescr']))
    expect(found.filter(n => n.includes('comment') || n === 'table')).toEqual([])
  })
  test('each of a chain, not the first alone', () => {
    const found = uses('src/zfee.prog.abap', 'REPORT zfee.\nTABLES: bseg,\n  mara, " materials\n  /acme/log.\nINTERFACES: if_salv_events, if_serializable_object.\nINCLUDE: zfee_top, zfee_f01.\nWRITE: lv_a, lv_b.')
    expect(found).toEqual(['/acme/log', 'bseg', 'if_salv_events', 'if_serializable_object', 'mara', 'zfee_f01', 'zfee_top'])
  })
  test('the fields of the tables of SAP that it names, and not those of its own', () => {
    const found = uses('src/zfee.prog.abap', 'REPORT zfee.\nTABLES: mara, zfee_rows.\nSELECT-OPTIONS s_matnr FOR mara-matnr.\nDATA: ls_row TYPE zfee_rows, lv_day TYPE vbak-erdat.\nls_row-status = zfee_rows-remark.\nlv_a = lv_b - lv_c.')
    expect(found).toEqual(expect.arrayContaining(['mara', 'matnr', 'vbak', 'erdat']))
    expect(found.filter(n => ['status', 'remark', 'lv_c', 's_matnr', 'options'].includes(n))).toEqual([])
  })
  test('a comment after a text with a quotation mark', () => {
    expect(withoutComments(`WRITE 'say "x"'. " it's a comment`, 'abap')).toBe(`WRITE 'say "x"'. `)
  })
  test('an element of a table that has a standard type', () => {
    expect(usesIn('sap', '<DD03P><FIELDNAME>KUNNR</FIELDNAME><ROLLNAME>KUNNR</ROLLNAME><CHECKTABLE>KNA1</CHECKTABLE></DD03P>', true)).toEqual(['kna1', 'kunnr'])
  })
})

describe('names in the vendor\'s notes', () => {
  const goes = (platform: InventoryPlatform, text: string) => Object.fromEntries(namesNoted(platform, text).map(n => [n.name, n.goes]))
  test('what goes away, and what takes its place', () => {
    expect(goes('salesforce', "The ConnectApi.ChatterFeeds.postFeedElement method is retired in Spring '27. Use ConnectApi.FeedItems.post instead.")).toMatchObject({ 'connectapi.chatterfeeds.postfeedelement': true, 'connectapi.feeditems.post': false })
    expect(goes('salesforce', 'Use ConnectApi.FeedItems instead of ConnectApi.ChatterFeeds, which was removed.')).toMatchObject({ 'connectapi.feeditems': false, 'connectapi.chatterfeeds': true })
    expect(goes('sap', 'Der Funktionsbaustein BAPI_SALESORDER_CREATEFROMDAT1 wird nicht mehr unterstützt, verwenden Sie BAPI_SALESORDER_CREATEFROMDAT2.')).toEqual({ bapi_salesorder_createfromdat1: true, bapi_salesorder_createfromdat2: false })
  })
  test('"no longer" says that a thing goes away only with what is over: one that has changed is still there', () => {
    expect(goes('sap', 'The data element NETWR has 23 digits and no longer 15.')).toEqual({ netwr: false })
    expect(goes('sap', 'Das Datenelement NETWR hat nicht mehr 15 Stellen.\nTransaktion ME21 ist nicht mehr verfügbar.')).toMatchObject({ netwr: false, me21: true })
    expect(goes('salesforce', 'A call of HttpRequest.setEndpoint no longer needs a remote site.')).toMatchObject({ 'httprequest.setendpoint': false })
    for (const over of ['is no longer supported', 'will no longer be available', 'is no longer part of the product', 'is no longer officially supported', 'no longer works', 'can no longer be used'])
      expect(goes('salesforce', `The clause WITH SECURITY_ENFORCED ${over} in version 67.0.`)).toMatchObject({ security_enforced: true })
  })
  test('SAP writes "eliminated", "not available" and "replaced by"', () => {
    expect(goes('sap', 'The tables VBUK and VBUP are eliminated. Read the status from VBAK.')).toEqual({ vbuk: true, vbup: true, vbak: false })
    expect(goes('sap', 'Elimination of the VBUK and VBUP status tables')).toEqual({ vbuk: true, vbup: true })
    expect(goes('sap', 'Transaction FD32 is not available in SAP S/4HANA.')).toMatchObject({ fd32: true })
    expect(goes('sap', 'The transactions MB01 and MB1A will not be available.')).toEqual({ mb01: true, mb1a: true })
    expect(goes('sap', 'Transaktion FD32 ist nicht verfügbar, die Tabelle VBUK steht nicht mehr zur Verfügung.')).toEqual({ fd32: true, vbuk: true })
    expect(goes('sap', 'The table KONV has been replaced by PRCD_ELEMENTS.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'PRCD_ELEMENTS now replaces table KONV.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'Die Tabelle KONV wird durch PRCD_ELEMENTS ersetzt.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'PRCD_ELEMENTS ersetzt die Tabelle KONV.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'PRCD_ELEMENTS ersetzt KONV.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'KONV wurde ersetzt und entfernt.')).toEqual({ konv: true })
    expect(goes('sap', 'KONV is obsolete, and PRCD_ELEMENTS replaces it.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'PRCD_ELEMENTS, which replaces KONV, has more fields.')).toEqual({ konv: true, prcd_elements: false })
    expect(goes('sap', 'KONV is no longer filled.\nVBOX is no longer updated.')).toEqual({ konv: true, vbox: true })
    expect(goes('sap', 'VBUK is eliminated, and its fields were moved to VBAK and LIKP.')).toEqual({ vbuk: true, vbak: false, likp: false })
  })
  test('for Salesforce "not available" is a limit of a new thing, and a thing that is replaced goes away', () => {
    expect(goes('salesforce', 'The ConnectApi.FeedItems class is not available in Government Cloud.')).toMatchObject({ 'connectapi.feeditems': false })
    expect(goes('salesforce', 'ConnectApi.ChatterFeeds is replaced with ConnectApi.FeedItems.')).toMatchObject({ 'connectapi.chatterfeeds': true, 'connectapi.feeditems': false })
  })
  test('a word of the language counts only when the object is meant', () => {
    expect(goes('salesforce', 'Order your upgrade early. The Account object has a new field. Case studies are online.')).toEqual({ '~account': false })
    expect(goes('salesforce', 'In case of an account without `Contact` records, nothing changes.')).toEqual({ '~contact': false })
  })
  test('a sentence of its own says nothing about the next one', () => {
    expect(goes('sap', 'Table VBUK is removed.\nTable VBAK has a new index.')).toEqual({ vbuk: true, vbak: false })
  })
  test('numbers, addresses and abbreviations are no names', () => {
    expect(namesNoted('salesforce', 'See e.g. https://example.test/a.b and version 58.0 (i.e. the last one).').map(n => n.name).filter(n => /^(?:e\.g|i\.e|58)/.test(n))).toEqual([])
  })
})

describe('an inventory against the notes', () => {
  const notes = noted('salesforce', "The getContentAsPDF method of the PageReference class changes its fonts.", "The ConnectApi.ChatterFeeds class is retired in Spring '27.")
  test('what uses a thing that goes away is touched, what uses a thing that is spoken of may be', () => {
    expect(foundIn(uses('classes/FeedPoster.cls', FEED), notes)).toMatchObject({ verdict: 'touched', names: [{ name: 'connectapi.chatterfeeds', shown: 'ConnectApi.ChatterFeeds', ordinal: 1, goes: true }] })
    expect(foundIn(uses('classes/PrintController.cls', PRINT), notes)).toMatchObject({ verdict: 'maybe' })
  })
  test('of one that the notes do not name, nothing is said', () => {
    expect(foundIn(uses('classes/B.cls', 'public class B { void b() { Schema.describeTabs(); } }'), notes)).toBeNull()
  })
  test('a method that goes away is not another method of the same class', () => {
    const method = noted('salesforce', 'The method ConnectApi.ChatterFeeds.deleteLike is removed.')
    expect(foundIn(uses('classes/FeedPoster.cls', FEED), method)).toBeNull()
  })
})

describe('what counts', () => {
  const said = (verdict: 'touched' | 'maybe' | 'nothing_to_do', o: { agent?: boolean; outdated?: boolean } = {}) => ({ verdict, agent: false, outdated: false, ...o })

  test('what a person says, whatever was found', () => {
    for (const found of ['touched', 'maybe', null] as const) for (const verdict of ['touched', 'maybe', 'nothing_to_do'] as const) expect(verdictOf(found, said(verdict))).toBe(verdict)
    expect([verdictOf('touched', null), verdictOf(null, null)]).toEqual(['touched', null])
  })

  test('the agent only adds', () => {
    expect(verdictOf('touched', said('maybe', { agent: true }))).toBe('touched')
    expect(verdictOf('maybe', said('touched', { agent: true }))).toBe('touched')
    expect(verdictOf(null, said('maybe', { agent: true }))).toBe('maybe')
    // it cannot say so; if it was written anyway, it does not count
    expect(verdictOf('touched', said('nothing_to_do', { agent: true }))).toBe('touched')
  })

  test('"nothing to do" of a component that changed does not count any more, and a warning stays', () => {
    expect(verdictOf(null, said('nothing_to_do', { outdated: true }))).toBeNull()
    expect(verdictOf('touched', said('nothing_to_do', { outdated: true }))).toBe('touched')
    expect(verdictOf(null, said('touched', { outdated: true }))).toBe('touched')
    expect(verdictOf('touched', said('maybe', { outdated: true }))).toBe('touched')
  })

  test('it was said about something else when the component changed, or the notes name something else of it', () => {
    const names = [{ name: 'a.b', goes: false }, { name: 'c', goes: true }]
    const about = saidAbout('1', names)
    // the order and the number of places do not matter
    expect(saidAbout('1', [names[1]!, names[0]!, names[0]!])).toBe(about)
    expect([saidAbout('2', names), saidAbout('1', names.slice(1)), saidAbout('1', [names[1]!, { name: 'a.b', goes: true }])].includes(about)).toBe(false)
  })

  test('a call to a version of the API that is gone, or will be', () => {
    expect([[], [{ version: 60 }], [{ version: 60 }, { version: 35 }], [{ version: 35 }, { version: 30 }]].map(verdictOfCalls)).toEqual([null, null, 'maybe', 'touched'])
  })

  test('new and gone are only said of repositories that were listed whole', () => {
    const r = (id: string, listed = true) => ({ id, name: `acme/${id}`, listed })
    expect(comparableIn([r('a'), r('b'), r('c', false), r('new')], [r('a'), r('b', false), r('c'), r('left')])).toEqual({ newIn: ['a', 'c', 'new'], goneIn: ['a', 'b', 'left'], unknown: ['acme/c', 'acme/b'] })
  })
})

describe('versions of the API of Salesforce', () => {
  test('the table', () => {
    const state = (v: number) => apiVersionState(v)
    expect(state(6)).toEqual({ state: 'retired', since: "Summer '22" })
    expect(state(20)).toEqual({ state: 'retired', since: "Summer '22" })
    expect(state(30)).toEqual({ state: 'retired', since: "Summer '25" })
    expect(state(31)).toEqual({ state: 'ending', since: "Summer '28" })
    expect(state(40)).toEqual({ state: 'ending', since: "Summer '28" })
    expect(state(41)).toEqual({ state: 'supported', since: null })
    expect(state(SALESFORCE_API_VERSIONS.newest + 1)).toEqual({ state: 'unknown', since: null })
  })
  test('its ranges follow each other without a gap, with a source and a day', () => {
    SALESFORCE_API_VERSIONS.ranges.forEach((r, i, all) => expect(i === 0 || r.from === all[i - 1]!.to + 1).toBe(true))
    expect(SALESFORCE_API_VERSIONS.source).toStartWith('https://developer.salesforce.com/')
    expect(SALESFORCE_API_VERSIONS.checkedOn).toMatch(/^20\d\d-\d\d-\d\d$/)
  })
  test('calls with a version, each version once with its line', () => {
    expect(apiCallsIn(["url = base + '/services/data/v30.0/query';", "  '/services/data/v30.0/sobjects'", "'/services/Soap/u/28.0/' + org", '<script src="/soap/ajax/41.0/connection.js">', "'/services/async/29.0/job'", "'/services/apexrest/v2/orders'"])).toEqual([
      { version: 28, line: 3 },
      { version: 29, line: 5 },
      { version: 30, line: 1 },
      { version: 41, line: 4 },
    ])
  })
})
