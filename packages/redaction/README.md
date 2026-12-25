# @nexgile/redaction

**Product:** all of them

Takes credentials out of headers, objects, web addresses and texts before they reach a log, an audit row or an error
report: `redactSecretsInText`, `redactSensitiveValues`, `redactSensitiveHeaders`, `redactUrlForLog` and the others of
`src/index.ts`.

It imports nothing, no package and no `node:` module, and it stays so (`src/__tests__/imports-nothing.test.ts`). That is
why it is a package: `@nexgile/db` needs it, and the Runtime that uses `@nexgile/db` at a customer must not bring
`@nexgile/shared` with it ([ADR 0033](../../docs/adr/0033-studio-runtime-and-adk.md)). Code that has
`@nexgile/shared` anyway goes on importing `@nexgile/shared/utils/redaction`, which passes the same functions on.
