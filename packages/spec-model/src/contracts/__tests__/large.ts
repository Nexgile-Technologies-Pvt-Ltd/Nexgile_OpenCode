const HEAD = 'openapi: 3.1.0\ninfo: {title: Orders, version: "1"}\n';

/** A valid file of `routes` routes, each with a parameter, a body and answers. */
export function largeContract(routes: number): string {
  let paths = '';
  let schemas = '';
  for (let i = 0; i < routes; i++) {
    paths += `  /orders${i}/{id}:
    get:
      operationId: readOrder${i}
      summary: Read order ${i}
      parameters:
        - name: id
          in: path
          required: true
          schema: {type: string}
      responses:
        "200":
          description: The order
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Order${i}"
        "404":
          description: No such order
`;
    schemas += `    Order${i}:
      type: object
      required: [id]
      properties:
        id: {type: string}
        state: {type: string, enum: [open, paid]}
        lines:
          type: array
          items: {type: object, properties: {sku: {type: string, maxLength: 40}, count: {type: integer, minimum: 1}}}
`;
  }
  return `${HEAD}paths:\n${paths}components:\n  schemas:\n${schemas}`;
}
