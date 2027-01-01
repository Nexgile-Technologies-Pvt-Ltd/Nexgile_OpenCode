/** `name`: as it is meant, without the signs of JSON around it. */
export interface JsonField {
  name: string
  value: JsonNode
}
/** `raw`: as it stands in the file, a text with its quotes. `isCut`: the file has more here than was read. */
export type JsonNode =
  | { kind: 'object'; fields: JsonField[]; isCut: boolean }
  | { kind: 'list'; entries: JsonNode[]; isCut: boolean }
  | { kind: 'text' | 'number' | 'yes_no' | 'null'; raw: string }
