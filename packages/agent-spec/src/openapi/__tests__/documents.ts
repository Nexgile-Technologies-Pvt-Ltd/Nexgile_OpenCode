/** OpenAPI documents that are right, each with other parts of the standard. */
export const BIG_30 = `openapi: 3.0.3
info:
  title: Orders
  description: What customers have ordered.
  termsOfService: https://acme.test/terms
  contact: { name: Service, url: https://acme.test, email: api@acme.test }
  license: { name: Apache 2.0, url: https://www.apache.org/licenses/LICENSE-2.0 }
  version: 1.2.0
servers:
  - url: https://{region}.acme.test/v1
    description: Production
    variables:
      region: { default: eu, enum: [eu, us], description: Where the data is. }
tags:
  - name: orders
    description: Orders
    externalDocs: { url: https://acme.test/docs }
security:
  - key: []
  - login: [orders.read]
paths:
  /orders:
    summary: All orders
    parameters:
      - $ref: '#/components/parameters/Tenant'
    get:
      tags: [orders]
      operationId: listOrders
      parameters:
        - { name: status, in: query, schema: { type: string, enum: [open, done] }, example: open }
        - { name: ids, in: query, style: form, explode: false, schema: { type: array, items: { type: integer, format: int64 } } }
        - { name: filter, in: query, content: { application/json: { schema: { type: object } } } }
      responses:
        '200':
          description: The orders
          headers:
            X-Total: { schema: { type: integer }, description: How many there are. }
          content:
            application/json:
              schema: { type: array, items: { $ref: '#/components/schemas/Order' } }
              examples:
                one: { summary: One order, value: [{ id: 1, amount: 2.5 }] }
          links:
            order: { operationId: getOrder, parameters: { id: '$response.body#/0/id' } }
        4XX: { $ref: '#/components/responses/Problem' }
        default: { description: Something else }
    post:
      operationId: createOrder
      requestBody:
        required: true
        content:
          application/json: { schema: { $ref: '#/components/schemas/Order' } }
          multipart/form-data:
            schema: { type: object, properties: { file: { type: string, format: binary } } }
            encoding: { file: { contentType: application/pdf, headers: { X-Name: { schema: { type: string } } } } }
      responses:
        '201': { description: Made }
      callbacks:
        shipped:
          '{$request.body#/callbackUrl}':
            post:
              requestBody: { content: { application/json: { schema: { type: object } } } }
              responses: { '200': { description: Heard } }
      deprecated: false
      security: []
      servers: [{ url: https://write.acme.test }]
  /orders/{id}:
    parameters:
      - { name: id, in: path, required: true, style: simple, schema: { type: integer } }
    get:
      operationId: getOrder
      responses:
        '200': { description: One order, content: { application/json: { schema: { $ref: '#/components/schemas/Order' } } } }
    delete:
      responses: { '204': { description: Gone } }
  /orders/{id}/lines/{line}:
    get:
      parameters:
        - { name: id, in: path, required: true, schema: { type: integer } }
        - { name: line, in: path, required: true, schema: { type: integer } }
      responses: { '200': { description: One line } }
components:
  schemas:
    Order:
      type: object
      required: [id, amount]
      properties:
        id: { type: integer, minimum: 1, exclusiveMinimum: false, readOnly: true }
        amount: { type: number, multipleOf: 0.01, maximum: 10000 }
        note: { type: string, nullable: true, maxLength: 200, pattern: '^[^<]*$', default: '' }
        lines: { type: array, minItems: 1, maxItems: 5, uniqueItems: true, items: { $ref: '#/components/schemas/Line' } }
        extra: { type: object, additionalProperties: { type: string }, maxProperties: 3 }
      additionalProperties: false
      externalDocs: { url: https://acme.test/order }
      xml: { name: order, wrapped: false }
      example: { id: 1, amount: 2 }
      x-table: orders
    Line:
      oneOf:
        - { $ref: '#/components/schemas/Goods' }
        - { $ref: '#/components/schemas/Service' }
      discriminator: { propertyName: kind, mapping: { goods: '#/components/schemas/Goods' } }
    Goods: { allOf: [{ type: object }, { type: object, properties: { kind: { type: string } } }] }
    Service: { type: object, not: { type: object, required: [goods] }, anyOf: [{ type: object }] }
    Problem: { type: object, properties: { message: { type: string, writeOnly: false, deprecated: true } } }
  responses:
    Problem: { description: What is wrong, content: { application/json: { schema: { $ref: '#/components/schemas/Problem' }, example: { message: No } } } }
  parameters:
    Tenant: { name: X-Tenant, in: header, required: false, deprecated: true, schema: { type: string } }
  examples:
    order: { externalValue: https://acme.test/order.json }
  requestBodies:
    Order: { description: An order, content: { application/json: {} } }
  headers:
    Total: { description: How many, required: true, schema: { type: integer } }
  securitySchemes:
    key: { type: apiKey, name: X-Key, in: header }
    basic: { type: http, scheme: bearer, bearerFormat: JWT }
    login:
      type: oauth2
      flows:
        authorizationCode: { authorizationUrl: https://acme.test/a, tokenUrl: https://acme.test/t, refreshUrl: https://acme.test/r, scopes: { orders.read: Read orders } }
        clientCredentials: { tokenUrl: https://acme.test/t, scopes: {} }
        implicit: { authorizationUrl: https://acme.test/a, scopes: {} }
        password: { tokenUrl: https://acme.test/t, scopes: {} }
    oidc: { type: openIdConnect, openIdConnectUrl: https://acme.test/.well-known/openid-configuration }
  links:
    order: { operationRef: '#/paths/~1orders~1%7Bid%7D/get', description: The order }
  callbacks:
    shipped: { '{$request.body#/url}': { post: { responses: { '200': { description: Heard } } } } }
externalDocs: { description: More, url: https://acme.test/docs }
x-owner: sales
`

export const BIG_31 = `openapi: 3.1.1
info: { title: Orders, summary: Orders of customers, version: 2.0.0, license: { name: Apache 2.0, identifier: Apache-2.0 } }
jsonSchemaDialect: https://spec.openapis.org/oas/3.1/dialect/base
servers: [{ url: / }]
paths:
  /orders/{id}:
    $ref: '#/components/pathItems/Order'
  /search:
    get:
      parameters:
        - { name: q, in: query, schema: { type: [string, 'null'], examples: [a, b] } }
      responses:
        '200':
          description: Found
          content:
            application/json:
              schema:
                type: array
                prefixItems: [{ type: string }, true]
                items: false
                contains: { const: a }
                minContains: 1
webhooks:
  orderPaid:
    post:
      requestBody: { $ref: '#/components/requestBodies/Paid', description: What was paid }
      responses: { '200': { description: Heard } }
components:
  schemas:
    Order:
      $id: https://acme.test/schemas/order
      $defs: { line: { type: object } }
      type: object
      properties: { id: { type: integer, exclusiveMinimum: 0 }, photo: { type: string, contentEncoding: base64, contentMediaType: image/png } }
      patternProperties: { '^x-': true }
      dependentRequired: { a: [b] }
      if: { properties: { id: { const: 1 } } }
      then: { required: [id] }
      else: {}
      unevaluatedProperties: false
      ownWord: 5
    Anything: true
  pathItems:
    Order: { get: { responses: { '200': { description: One } } } }
  requestBodies:
    Paid: { content: { application/json: { schema: { $ref: '#/components/schemas/Order' } } } }
  securitySchemes:
    mutual: { type: mutualTLS }
`

export const BIG_32 = `openapi: 3.2.0
$self: https://acme.test/openapi.yaml
info: { title: Orders, version: '3' }
servers: [{ url: https://acme.test, name: production }]
tags:
  - { name: orders, summary: Orders, kind: nav }
  - { name: open, parent: orders }
paths:
  /orders:
    query:
      parameters: [{ name: q, in: querystring, content: { application/x-www-form-urlencoded: { schema: { type: object } } } }]
      responses: { '200': { summary: Found, content: { application/jsonl: { itemSchema: { type: object } } } } }
    additionalOperations:
      COPY: { responses: { '201': { description: Copied } } }
components:
  mediaTypes:
    json: { schema: { type: object } }
  examples:
    one: { dataValue: { id: 1 }, serializedValue: '{"id":1}' }
  securitySchemes:
    device:
      type: oauth2
      deprecated: true
      oauth2MetadataUrl: https://acme.test/.well-known/oauth
      flows: { deviceAuthorization: { deviceAuthorizationUrl: https://acme.test/d, tokenUrl: https://acme.test/t, scopes: {} } }
`
