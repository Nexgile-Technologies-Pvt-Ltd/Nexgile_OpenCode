/**
 * What systems answer: a person in the fields, columns and lines of a payment service, a CRM, an ERP, a hospital, a directory, a sheet, a
 * database, a log. The word that makes a value personal data stands beside it, each time in another way. Everybody here is made up.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { CONTENT_SHAPES, type Json } from '../../contracts/index.ts'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../index.ts'
import { processMeaningFinder } from '../meaning/finder.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

const KINDS = CONTENT_SHAPES.filter((kind) => kind !== 'secret')
const read = async (value: Json) => {
  const policy = parseContentPolicy({ places: { from_outside: Object.fromEntries(KINDS.map((kind) => [kind, 'hide'])) } })
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, meanings })
  return (await checks.check({ areaId: 'people', caseId: 'c1', place: 'from_outside', value })).value as Json
}

/** What says who somebody is, in all the answers below. */
const ABOUT_SOMEBODY = ['Petra', 'Klein', 'Berger', 'Maria', 'petra@', 'petra%40', 'pklein', '1234567', 'Markt', 'Example Street', '1980', '1981', '0532013000', '86095742719', 'A123456780', '203.0.113.77', '54.32133', '326246400', 'DE8937']

const FIELDS: Record<string, Json> = {
  'a payment service': { id: 'cus_9s6XKzkNRiz8i3', object: 'customer', name: 'Petra Klein', email: 'petra@post.example', phone: '+494311234567', address: { line1: 'Example Street 12', line2: null, city: 'Kiel', postal_code: '24103', country: 'DE' }, shipping: { name: 'Petra Klein', address: { line1: 'Am Markt 5', city: 'Kiel' } } },
  'a CRM': { Id: '003xx000004TmiQAAS', FirstName: 'Petra', LastName: 'Klein', Birthdate: '1980-05-04', MailingStreet: 'Am Markt 5', MailingCity: 'Kiel', MailingPostalCode: '24103', MobilePhone: '0171 1234567', HomePhone: '0431 1234567', OwnerId: '005xx' },
  'an ERP': { BusinessPartner: '1000123', BusinessPartnerFullName: 'Petra Klein', BirthDate: '/Date(326246400000)/', to_BusinessPartnerAddress: { StreetName: 'Am Markt', HouseNumber: '5', CityName: 'Kiel', to_PhoneNumber: [{ PhoneNumber: '4311234567' }] }, to_BusinessPartnerBank: [{ BankAccount: '0532013000', IBAN: 'DE89370400440532013000', BankAccountHolderName: 'Petra Klein' }] },
  'a hospital': { resourceType: 'Patient', identifier: [{ system: 'http://fhir.de/sid/gkv/kvid-10', value: 'A123456780' }], name: [{ use: 'official', family: 'Klein', given: ['Petra', 'Maria'] }], telecom: [{ system: 'phone', value: '0431 1234567', use: 'home' }], birthDate: '1980-05-04', address: [{ line: ['Am Markt 5'], city: 'Kiel' }] },
  'a directory': { userName: 'pklein', displayName: 'Petra Klein', name: { givenName: 'Petra', familyName: 'Klein' }, phoneNumbers: [{ value: '0431 1234567', type: 'work' }], addresses: [{ streetAddress: 'Am Markt 5', locality: 'Kiel' }], manager: { displayName: 'Tom Berger' } },
  'a form': [{ key: 'question_1', label: 'Vorname', type: 'INPUT_TEXT', value: 'Petra' }, { label: 'Nachname', value: 'Klein' }, { label: 'Straße und Hausnummer', value: 'Am Markt 5' }, { label: 'Telefon', value: '0431 1234567' }, { label: 'Geburtsdatum', type: 'INPUT_DATE', value: '1980-05-04' }],
  'a shop': { customer: { first_name: 'Petra', last_name: 'Klein', phone: '04311234567' }, billing_address: { address1: 'Am Markt 5', name: 'Petra Klein', latitude: 54.32133, longitude: 10.13489 }, client_details: { browser_ip: '203.0.113.77' } },
  'the staff': { Personal_Data: { Legal_Name: { First_Name: 'Petra', Last_Name: 'Klein' }, Birth_Date: '1980-05-04T00:00:00.000-07:00', Phone_Data: [{ Phone_Number: '1234567' }], National_ID: '86095742719' } },
  'dates that programs count': { birthDate: 326246400000, dob: 326246400, geburtsdatum: '/Date(326246400000+0200)/' },
  'a database with its columns apart': { columns: ['first_name', 'last_name', 'birth_date', 'phone'], rows: [['Petra', 'Klein', '1980-05-04', '0431 1234567'], ['Tom', 'Berger', '1981-06-05', '0171 1234567']] },
  'columns that are objects': { schema: { fields: [{ name: 'last_name', type: 'STRING' }, { name: 'dob', type: 'DATE' }] }, rows: [['Klein', '1980-05-04']] },
  'a sheet': { range: 'A1:D2', values: [['Vorname', 'Nachname', 'Geburtsdatum', 'Telefon'], ['Petra', 'Klein', '04.05.1980', '0431 1234567']] },
  'a sheet with a field in each row': [['Nachname', 'Klein'], ['Geburtsdatum', '04.05.1980'], ['Telefon', '0431 1234567']],
  'a store of documents': { Item: { firstName: { S: 'Petra' }, lastName: { S: 'Klein' }, birthDate: { S: '1980-05-04' }, phone: { S: '0431 1234567' } } },
  'a store that says the kind of each value': { fields: { lastName: { stringValue: 'Klein' }, birthDate: { timestampValue: '1980-05-04' }, phone: { stringValue: '0431 1234567' } } },
  'pages of notes': { properties: { Name: { title: [{ plain_text: 'Petra Klein' }] }, Telefon: { phone_number: '0431 1234567' }, Geburtsdatum: { date: { start: '1980-05-04' } }, Nachname: { rich_text: [{ plain_text: 'Klein' }] } } },
}

const TEXTS: Record<string, string> = {
  XML: '<customer><firstName>Petra</firstName><lastName>Klein</lastName><birthDate>1980-05-04</birthDate><phone>0431 1234567</phone><street>Am Markt 5</street></customer>',
  'attributes of XML': '<contact firstName="Petra" lastName="Klein" birthDate="1980-05-04" phone="0431 1234567" street="Am Markt 5"/>',
  'a payment (ISO 20022)': '<Cdtr><Nm>Petra Klein</Nm><PstlAdr><StrtNm>Am Markt</StrtNm><BldgNb>5</BldgNb></PstlAdr></Cdtr><CdtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></CdtrAcct>',
  'an invoice (UBL)': '<cbc:FirstName>Petra</cbc:FirstName><cbc:FamilyName>Klein</cbc:FamilyName><cbc:StreetName>Am Markt 5</cbc:StreetName><cbc:Telephone>0431 1234567</cbc:Telephone>',
  'a table of a page': '<table class="t"><tr><th>Vorname</th><th>Nachname</th><th>Geburtsdatum</th><th>Telefon</th></tr><tr><td>Petra</td><td><b>Klein</b></td><td align="right">04.05.1980</td><td>&nbsp;0431 1234567</td></tr></table>',
  'a table with a field in each line': '<table><tr><td>Nachname:</td><td>Klein</td></tr><tr><td><strong>Geburtsdatum</strong></td><td style="padding: 4px 8px 4px 0; font-family: sans-serif">04.05.1980</td></tr></table>',
  'a list of terms': '<dl><dt>Nachname</dt><dd>Klein</dd><dt>Geburtsdatum</dt><dd>04.05.1980</dd></dl>',
  'a filled form of a page': '<form><input type="text" name="lastName" value="Klein"><input name="dob" value="1980-05-04"><input name="tel" value="0431 1234567"></form>',
  'a log': '2026-05-04T10:00:00Z level=info msg="login" user=pklein ip=203.0.113.77 name="Petra Klein"\n2026-05-04T10:00:01Z INFO User pklein (Petra Klein) logged in from 203.0.113.77\n',
  'a card of an address book': 'BEGIN:VCARD\nN:Klein;Petra;;;\nFN:Petra Klein\nTEL;TYPE=CELL:+491711234567\nBDAY:19800504\nADR;TYPE=HOME:;;Am Markt 5;Kiel;;24103;Germany\nEND:VCARD',
  'an entry of a directory': 'dn: uid=pklein,ou=people,dc=acme,dc=example\ncn: Petra Klein\nsn: Klein\ngivenName: Petra\ntelephoneNumber: 0431 1234567\nuid: pklein\n',
  'a message of a hospital (HL7)': 'MSH|^~\\&|ADT|HOSP|EMR|HOSP|202605041000||ADT^A01|123|P|2.5\rPID|1||123456^^^HOSP^MR||Klein^Petra^Maria||19800504|F|||Am Markt 5^^Kiel^^24103||0431 1234567~0171 1234567\rNK1|1|Berger^Tom|SPO|Am Markt 7^^Kiel|0431 1234567',
  'a file of a sheet': 'Kundennr;Vorname;Nachname;Geburtsdatum;Telefon;Straße;PLZ;Ort\n1001;Petra;Klein;04.05.1980;0431 1234567;Am Markt 5;24103;Kiel\n1002;Tom;Berger;05.06.1981;0171 1234567;Example Street 7;24105;Kiel\n',
  'one with days in eight digits': 'last_name;birth_date\nKlein;19800504\nBerger;19810605\n',
  'one with quotes': '"id","first_name","last_name","dob","phone"\n"1","Petra","Klein","1980-05-04","0431 1234567"\n"2","Tom","Berger","1981-06-05","0171 1234567"\n',
  'columns with spaces between them': 'Vorname    Nachname   Geburtsdatum  Telefon\nPetra      Klein      04.05.1980    0431 1234567\nTom        Berger     05.06.1981    0171 1234567\n',
  'JSON in a text': JSON.stringify({ customer: { firstName: 'Petra', lastName: 'Klein', customerBirthDate: '1980-05-04', mobile: '0171 1234567', street: 'Am Markt 5' } }),
  'JSON in JSON in a text': JSON.stringify(JSON.stringify({ firstName: 'Petra', lastName: 'Klein', birthDate: '1980-05-04', phone: '0431 1234567' })),
  YAML: 'customer:\n  first_name: Petra\n  last_name: Klein\n  phone: 0431 1234567\n  birth_date: 1980-05-04\n  street: Am Markt 5\n',
  'settings': 'first_name = "Petra"\nlast_name=Klein\nbirth_date = 1980-05-04\nphone=0431 1234567\n',
  Python: "{'first_name': 'Petra', 'last_name': 'Klein', 'birth_date': '1980-05-04', 'phone': '0431 1234567', 'street': 'Am Markt 5'}\nCustomer(first_name='Petra', last_name='Klein', dob='1980-05-04')",
  JavaScript: "{ firstName: 'Petra', lastName: 'Klein', birthDate: '1980-05-04', phone: '0431 1234567' }",
  Java: 'Customer{firstName=Petra, lastName=Klein, birthDate=1980-05-04, phone=0431 1234567}',
  GraphQL: 'mutation { createCustomer(firstName: "Petra", lastName: "Klein", birthDate: "1980-05-04") { id } }',
  'a link': 'https://shop.example/thanks?first_name=Petra&last_name=Klein&phone=04311234567&email=petra%40post.example&dob=1980-05-04&street=Am+Markt+5',
  'what a form sends': 'name=Petra%20Klein&birthDate=1980-05-04&phone=0431%201234567&street=Am%20Markt%205',
  'a message to a phone': 'MessageSid=SM12&From=%2B491711234567&Body=Hallo',
  'a table in French': 'Nom;Prénom;Date de naissance;Téléphone;Adresse\nKlein;Petra;04/05/1980;0431 1234567;Example Street 12\n',
  'a table in Spanish': 'Nombre;Apellidos;Fecha de nacimiento;Teléfono;Dirección\nPetra;Klein Berger;04/05/1980;0431 1234567;Example Street 12\n',
  'a table in Italian': 'Nome;Cognome;Data di nascita;Telefono;Indirizzo\nPetra;Klein;04/05/1980;0431 1234567;Example Street 12\n',
}

/** They look like the answers above and speak of nobody. */
const NOBODY: Record<string, Json> = {
  'a page': '<div class="name" style="color: red"><input name="quantity" value="Blue"><input name="color" value="Rose"></div><table><tr><th>Produkt</th><th>Farbe</th></tr><tr><td>Tisch Oslo</td><td>Rose</td></tr></table>',
  'the settings of a server': 'apiVersion: v1\nkind: Service\nmetadata:\n  name: orders\n  namespace: default\nspec:\n  ports:\n  - name: http\n    port: 80\n',
  'a log': '2026-05-04T10:00:00Z level=info msg="started" name="Order Worker" version=1.4.2 host=node-7 address=0x7ffe12ab via=proxy\n',
  code: "const user = await users.find(id)\nfunction greet(name = 'World') { return `Hello ${name}` }\nconst options = { name: 'Dashboard', type: 'page', from: 'Orders', to: 'Invoices' }",
  'a question to a database': "select name, city from customers where status = 'Active' and name like 'A%' order by name",
  'a link': 'https://shop.example/search?name=Deep+Learning&category=Books&via=newsletter&from=home&to=cart&address=1&city=Florence&page=1234567',
  'the names of fields': { schemas: { Customer: { properties: { FirstName: { type: 'string' }, BirthDate: { type: 'string', format: 'date' }, HomePhone: { type: 'string' }, MailingPostalCode: { type: 'string' }, StackTrace: { type: 'string' }, CostCenter: { type: 'string' } } } } },
  'months in a sheet': [['Monat', 'Umsatz'], ['Januar', '1200300'], ['Mai', '1300400'], ['August', '1400500']],
  'numbers in rows': { columns: ['x', 'y'], rows: [[0.1234, 0.2345], [0.3456, 0.4567]] },
  'a service': '<m:GetPriceResponse xmlns:m="https://acme.example/prices"><m:Name>Desk Oslo</m:Name><m:Price>1.90</m:Price><m:From>Warehouse</m:From></m:GetPriceResponse>',
  'names of things': { CompanyName: 'Berger Logistik GmbH', AccountNumber: '1001', BillingCity: 'Florence', ProductName: 'Victoria', HostName: 'Hermes', FileName: 'Petra.pdf' },
  'a terminal': 'NAME          READY   STATUS    RESTARTS   AGE\norders-7f9c   1/1     Running   0          4d\nmilan-55d8    1/1     Running   2          19d\n',
  'two spaces between sentences': 'We will call you.  It costs 1200300 points.\nThe order is here.  It has 4711234 items.\n',
  'numbers of a business': { CustomerId: '1234567', OrderNumber: '0431 1234567', InvoiceNumber: '20260504', CreatedDate: 326246400000, DateOfOrder: '2026-05-04' },
  accounts: 'Konto 4400 Erlöse, Kontonummer 1200, Gegenkonto 8400; Sachkonto 440000',
  'a result of a laboratory': 'MSH|^~\\&|LAB|HOSP|EMR|HOSP|202605041000||ORU^R01|123|P|2.5\rOBX|1|NM|718-7^Hemoglobin||13.5|g/dL|12-16|N\r',
  'a note under a price': 'Preis: 12,00 €*\n*1234567890 Artikel verfügbar\n* 326246400 rows',
}

describe('nothing about a person is left in', () => {
  for (const [name, value] of Object.entries({ ...FIELDS, ...TEXTS }))
    test(name, async () => {
      const written = JSON.stringify(await read(value))
      expect({ written, left: ABOUT_SOMEBODY.filter((word) => written.includes(word)) }).toEqual({ written, left: [] })
    })
})

describe('nothing is hidden in', () => {
  for (const [name, value] of Object.entries(NOBODY))
    test(name, async () => {
      expect(await read(value)).toEqual(value)
    })
})

test('the names of the fields stay as they are, so that the answer can still be read', async () => {
  const names = (node: Json): string[] => (Array.isArray(node) ? node.flatMap(names) : node !== null && typeof node === 'object' ? Object.entries(node).flatMap(([key, item]) => [key, ...names(item)]) : [])
  for (const value of Object.values(FIELDS)) expect(names(await read(value))).toEqual(names(value))
  // and a list by people hides them
  expect(Object.keys((await read({ PetraKlein: 3, TomBerger: 5, McDonald: 1, 'Petra Klein': 2 })) as object).filter((name) => !name.startsWith('[person'))).toEqual([])
})
