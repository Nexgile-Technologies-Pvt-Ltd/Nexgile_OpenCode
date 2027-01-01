# Systems with XML, SOAP, tables and texts

Many old systems speak SOAP, answer in XML, or give a table as a text. This page says what a package writes for them, and how an answer becomes a value. The WSDL file of a SOAP service becomes [drafts of such calls](drafts-from-openapi.md#from-a-wsdl-file), so nobody has to write them from nothing. Everything else is as with JSON: the address, the sign-in, the limits, the check of an action and what is known after a call stand in [Systems with an HTTP service](http.md).

A call without the fields of this page sends and reads JSON, as before. A Runtime from before 28 December 2026 refuses a package that has one of them. An area needs the part `connections` ([how to turn it on](new-parts.md#turn-a-part-on-and-off)), else the release is installed and cannot be activated.

The code is in `packages/agent-spec/src/xml` (reading and writing XML) and `packages/agent-runtime/src/connectors/http`. The example is the package [`freight`](../../packages/agent-spec/fixtures/v1/freight), and the made-up system that it calls is [Yardly](local-stack.md#yardly-the-system-of-a-freight-company). No real system was asked so far: each rule comes from the documents that are linked here, and was tried with Yardly.

## Send XML

```yaml
call:
  method: PUT
  path: /deliveries/{number}/note
  headers: { Content-Type: text/xml; charset=utf-8 }   # without it, application/xml
  xml: |
    <Note language="${input.language}">
      <Text>${input.text}</Text>
      <Phone>${input.phone}</Phone>
    </Note>
```

`xml` stands in the place of `body`. It is one element, with all the others inside of it.

| What stands there | What is sent |
| --- | --- |
| `<Text>${input.text}</Text>` | The value, with `<`, `&`, `>` and quotes escaped. So `</amount><amount>9999` and `]]>` stay a text |
| The same, and there is no value | Nothing: the element is left out. So is an attribute |
| The same with a list | The element once for each entry |
| The same with an object | The element with an element for each field, and an attribute for each field whose name begins with `_`. They stand in the order in which `input` names them, whatever order an agent gave |
| `<No>A-${input.no}</No>` | A text with the value in it |

- A value can never be the name of an element, a comment or another element. A reference stands only in a text or in the value of an attribute.
- A sign that XML 1.0 cannot hold, such as a NUL, ends the call before it leaves, and the message names the place.
- Comments and the head (`<?xml …?>`) are not sent as they stand: the program writes its own head, and sends UTF-8.

## Send SOAP

```yaml
call:
  method: POST
  path: /services/planning
  soap:
    version: "1.2"                                  # in quotes; the WSDL file says it
    action: http://freight.example/MoveDelivery     # "soapAction" of the WSDL file
    header: |
      <a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>
    body: |
      <f:MoveDelivery xmlns:f="http://freight.example/2009">
        <f:Number>${input.number}</f:Number>
        <f:Day>${input.day}</f:Day>
      </f:MoveDelivery>
key_sent_as: { field: MessageID }
```

- The program writes the envelope, the content type and, for SOAP 1.1, the header `SOAPAction` ([SOAP 1.1](https://www.w3.org/TR/2000/NOTE-SOAP-20000508/), [SOAP 1.2](https://www.w3.org/TR/soap12-part1/)). `body` and `header` are what stands inside.
- `key_sent_as: { field: MessageID }` writes the key of the action into the one empty element of this name, in the header or in the body. So a system that knows such a number does the work once. It works with `xml` too.
- **WS-Addressing** wants a number and the address in each message, and a package knows neither. So the program fills an empty `MessageID` with a number of its own and an empty `To` with the address of the call, when both stand in `header` and belong to the namespace of [WS-Addressing](https://www.w3.org/TR/ws-addr-core/). Where `key_sent_as` names `MessageID`, the key stands there instead.
- The answer is what stands inside of the first element of the body, such as `MoveDeliveryResponse`.
- Attachments of an answer (MTOM and SwA) are not read: only its XML part is.

An error of SOAP is an error of the call. Its words stand in the message, as those of every other system do.

| What comes back | A read | A write |
| --- | --- | --- |
| The error is ours: `Client`, `Sender`, `MustUnderstand`, `VersionMismatch` | refused | refused: nothing was done |
| The sign-in was not accepted: `FailedAuthentication`, `InvalidSecurity` and the others of [WS-Security](https://docs.oasis-open.org/wss-m/wss/v1.1.1/os/wss-SOAPMessageSecurity-v1.1.1-os.html) | refused | refused |
| Every other one, such as `Server` and `Receiver` | refused | not known: the system may have done a part of it, so the check of the action finds out |

An error behind the status 200 counts too. With another status than 400 and 500, the status decides, as in [What is known after a call](http.md#what-is-known-after-a-call).

## How XML becomes a value

XML does not say of itself what is a list and what is a number. The field `output` of the read decides it, by these rules:

| In the answer | In the value |
| --- | --- |
| The outermost element | The value itself. Its name does not appear |
| `<Day>2027-03-05</Day>` | The field `Day`. Signs that a name of a field cannot have, such as `-` and `.`, are `_` |
| `<Weight unit="kg">12.50</Weight>` | With `Weight: { type: object }`: `{ _unit: "kg", _text: "12.50" }`. With `Weight: { type: string }`: `"12.50"` |
| One or many elements of the same name | A list when `output` says `type: array`, also when there is only one. No element is an empty list |
| Two elements where `output` names one value | An error: the answer does not fit, and the message names the field |
| `<Day xsi:nil="true"/>` | `null` when the field may be `null`, else there is no value |
| `<Note/>` | An empty text for a text. No value for a number, a date, yes or no |
| `+007`, ` -3 `, `.5`, `1.5E3` for a number; `1` and `0` for yes and no | `7`, `-3`, `0.5`, `1500`; `true`, `false` |
| A namespace | Says nothing. Only for two elements of the same name, `answer: { kind: xml, namespaces: { customer: "http://freight.example/customers" } }` makes the field `customer_Id` of an `Id` there |

The same 30 made-up answers, once in XML and once in JSON, give the same values ([test](../../packages/agent-spec/src/xml/__tests__/answers.ts)).

An answer is refused before it needs memory or time when it has a document type (`<!DOCTYPE`, and with it every entity from outside), more than 300,000 elements, more than 100 elements in each other, or more than 10 MB.

## Read a table or a text

```yaml
call:
  method: GET
  path: /export/prices.csv
  query: { day: "${input.day}" }
  answer:
    kind: csv
    separator: ";"                                         # a comma when nothing is written; also "|" and tab
    columns: { day: Liefertag, price: "Preis (EUR)" }      # field: title of the column
    decimal_sign: ","                                      # 1.234,50 becomes 1234.50
    limit: 50
```

- The output of the read is a list with an object for each row. A cell gets the kind that `output` names: a number, a date, an amount, yes or no. An empty cell is no value, unless the field is a text.
- When the first line is a row already and has no titles, name the fields in the order of the columns: `columns: [number, town, pieces]`.
- A value in quotes can hold the separator, a new line and a quote (`""`), as [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180) says. The line `sep=;` that some programs write first is no row.
- Rows after the `limit` are left out, and a note of the answer says so. Behind the limit nothing is read any more.
- `answer: { kind: text, limit: 4000 }` reads a text as it is, and the output is `{ type: string }`.
- An action cannot read a table or a text: its answer has to say what was done.

## Character sets

- The character set comes from the content type, then from the head of the XML, else it is UTF-8. A mark at the beginning (UTF-8, UTF-16) decides over both.
- A text that is valid UTF-8 is read as UTF-8, also when a system says `ISO-8859-1` and sends something else. This is the most frequent mistake of old systems.
- Text in none of them is read as Windows-1252, and a note of the answer says so.

## Try it

```sh
bun run agents:dev --detach
YARDLY_PASSWORD=made-up-yardly-password bun run apps/agent-runtime/src/main.ts try-read --connection yard.yaml \
  --read packages/agent-spec/fixtures/v1/freight/ontology/reads/delivery.yaml --input '{"number":"D-4703"}'
```

```yaml
# yard.yaml
kind: http
settings:
  url: http://127.0.0.1:4151/yardly
  sign_in: { basic: { user: dispatch-agent } }
secret: { env: YARDLY_PASSWORD }
```

## In the kits

The [TypeScript kit](kit-typescript.md) has the same fields, and the [Python kit](../../sdks/python/README.md) a function for each.

```ts
call: {
  method: 'POST',
  path: '/services/delivery',
  soap: ({ input }) => ({ version: '1.1', action: 'http://freight.example/GetDelivery', body: `<f:GetDelivery xmlns:f="http://freight.example/2009"><f:Number>${input.number}</f:Number></f:GetDelivery>` }),
},
```

```python
call=call.http(
    "POST",
    "/services/delivery",
    soap=call.soap("1.1", lambda c: f'<f:GetDelivery xmlns:f="http://freight.example/2009"><f:Number>{c.input.number}</f:Number></f:GetDelivery>', action="http://freight.example/GetDelivery"),
)
call=call.http("GET", "/export/prices.csv", answer=call.as_csv(separator=";", columns={"day": "Liefertag"}, decimal_sign=",", limit=50))
```
