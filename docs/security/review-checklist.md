# Security review checklist

Status: Draft, waiting for Aryan's review (OPS-05, #481)
Last changed: 2026-11-29

Use this list for every pull request that touches authentication, authorisation, the gateway, the runner boundary, secrets, database migrations, infrastructure or CI. Those paths are listed in [`.github/CODEOWNERS`](../../.github/CODEOWNERS), so GitHub asks a security owner to review them once the owners are named. Copy the list into the pull request description and tick each item, or write why it does not apply.

## The checklist

1. **Authorisation on every new route.** Each new or changed route in `apps/platform-api` declares the rule that decides who may call it (PLT-04's one check per endpoint), and the route-wide isolation suite covers it. A runner channel that a platform service may call is in `PLATFORM_SERVICES` (PLT-15) and checked again by the runner (RUN-01).
2. **Input validated with the shared schemas.** Request bodies, query parameters and RPC payloads are parsed with the schemas in `packages/platform-client/src/schemas` before use, and an id from a request is never used to build an object storage key, a SQL string or a shell command.
3. **No secrets in logs.** Tokens, keys, passwords and cookies are never passed to a logger, an error message, an audit event's details or telemetry; values go through `packages/shared/src/utils/redaction.ts` where logging is unavoidable. The `custom-rules` job of `security.yml` catches logger calls with an object named `token`, `secret`, `password` or `apiKey`.
4. **Egress and SSRF.** A new outbound request from platform-api goes only to the hosts its feature names, never to a URL taken from a request; a URL a person or an agent supplies is fetched only from a runner, behind its egress denials for private, link-local and internal addresses (RUN-09, OPS-11).
5. **Rate limit set.** A new entry point (route, socket, MCP tool, form) has a request limit in its own issue (`apps/platform-api/src/http/middleware/rate-limit.ts`, PLT-08, HND-01, SPC-02) and a row in OPS-13's limits catalogue.
6. **Tenant-isolation tests updated.** OPS-12's suites ([tenant-isolation-tests.md](tenant-isolation-tests.md)) cover the new route, channel or stored object with another organisation's credentials, and the change's own tests include the refused case.

## Also in the same pull request

- A new component, trust boundary or threat is added to the [threat model](threat-model.md) (components, STRIDE row, threats table).
- A new security-relevant folder gets its line in [`.github/CODEOWNERS`](../../.github/CODEOWNERS).
- A new finding that cannot be fixed now is recorded as [vulnerability management](vulnerability-management.md) says.
- A provider SDK added to `apps/platform-api`, `apps/cloud-runner` or `apps/web` `package.json`, or any new third party
  that receives customer data, gets its row in the [subprocessor register](../privacy/subprocessors.md) (OPS-07 step 9;
  `scripts/__tests__/subprocessors.test.ts` checks the known provider packages).
