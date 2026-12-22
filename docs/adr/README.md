# Architecture Decision Records

An Architecture Decision Record (ADR) writes down one decision that shapes the code: the context with evidence from the repository, the options and what each costs, the recommendation, the decision once it is made, and what follows from it. Each ADR also says which issues wait on it and what to build until it is accepted, so work can start before the owner answers. To add one, copy [`TEMPLATE.md`](TEMPLATE.md) to `NNNN-short-name.md` with the next free number, fill every section (at most 150 lines, no em-dashes, no secrets), add a row to the table below, and run `bun test ./scripts/__tests__/adr-index.test.ts`. A proposed ADR becomes `Accepted` when the person named under `Decided by` answers in an issue comment: set `Status`, `Decided by` and `Decision record` (the link to that comment), fill `## Decision` and update this table. An accepted ADR is never rewritten; a changed decision gets a new ADR, and the old one becomes `Superseded by NNNN`.

The decisions D1 to D12 come from the platform plan (`docs/platform-restructure-plan.md` §11) and the FND epic (#368); FND-01 (#378) records them and collects the answers. D13 was added on 2026-12-16, when staging was set up and had no account server to sign in at (ADR 0004 asks for a new ADR in that case). D14 was added the same day, when the first sign-up on staging showed that a person had nowhere to work without making up an organisation. D16 was added on 2026-12-19 with TST-4 (#765), to record the owner's decision of 2026-12-18 on the test accounts the test agent may use in the cloud. D18 records the owner's decision of 2026-12-18 in ACC-5 (#636): a model Nexgile hosts for the Specs agent, off until prices exist. D19 was added on 2026-12-22, when Dubey asked to ship our CodeGraph engine in the product. D20 was added the same day with DSI-6.1 (#1101): what was measured before leaving out a model that finds names. D22 came with DRD-5.1 (#878): how scanned pages are read. D23 came with SRC-2.1 (#894): who registers the app that reads a customer's SharePoint or Confluence.

| Number | Title | Decision | Status | Date | Decided by |
|---|---|---|---|---|---|
| 0001 | [Keep merging upstream Craft Agents releases](0001-keep-merging-upstream.md) | D1 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0002 | [Runner hosting behind a RunnerProvider interface](0002-runner-hosting.md) | D2 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0003 | [One web app and one API for Cloud and Specs](0003-one-web-app-one-api.md) | D3 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0004 | [Identity through an OIDC IdentityProvider](0004-identity.md) | D4 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0005 | [Real-time editing library for Specs](0005-realtime-editing.md) | D5 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0006 | [Product names, i18n prefixes and web route words](0006-product-names.md) | D6 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0007 | [Database and migrations for the control plane](0007-database.md) | D7 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0008 | [HTTP framework and schemas for platform-api](0008-http-framework.md) | D8 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0009 | [Billing and email providers](0009-billing-and-email.md) | D9 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0010 | [Observability for the cloud services](0010-observability.md) | D10 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0011 | [Workspace sharing: who may connect to a workspace runner](0011-workspace-sharing.md) | D11 | Accepted | 2026-12-03 | Aryan (owner), delegated to dev209 on 2026-12-02 |
| 0012 | [Agent browser egress in the cloud](0012-agent-browser-egress.md) | D12 | Accepted | 2026-12-03 | Aryan (owner, acting as security owner), delegated to dev209 on 2026-12-02 |
| 0013 | [Built-in sign-in by email beside the account server](0013-email-sign-in.md) | D13 | Proposed | 2026-12-16 | Aryan (owner) |
| 0014 | [A personal space beside organisations](0014-personal-spaces.md) | D14 | Proposed | 2026-12-16 | Aryan (owner) |
| 0015 | [Nexgile's own staging on Fly.io, behind Cloudflare](0015-fly-and-cloudflare-hosting.md) | D15 | Proposed | 2026-12-17 | Aryan (owner) |
| 0016 | [Test accounts for the test agent in the cloud](0016-test-accounts-for-the-test-agent.md) | D16 | Accepted | 2026-12-18 | Aryan (owner), in step 6 of TST-4 on 2026-12-18 |
| 0017 | [The Specs agent searches the web with its workspace's browser](0017-specs-agent-web-search.md) | D17 | Accepted | 2026-12-19 | Aryan (owner, acting as security owner) |
| 0018 | [A hosted default model for the Specs agent](0018-hosted-default-model.md) | D18 | Accepted | 2026-12-19 | Aryan (owner), decision of 2026-12-18 recorded in ACC-5 |
| 0019 | [Our CodeGraph engine inside Nexgile Code](0019-code-graph-engine.md) | D19 | Proposed | 2026-12-22 | Dubey |
| 0020 | [No model looks for names in running text](0020-personal-data-names.md) | D20 | Accepted | 2026-12-22 | dev209, in DSI-6.1 |
| 0021 | [Search by meaning: Granite 311M on our own servers, in pgvector](0021-search-by-meaning.md) | D21 | Accepted | 2026-12-22 | the owner in #850 (our own servers, a small open model, no migration that stops without pgvector); dev111 for the model, in LNG-1.1 |
| 0022 | [Scanned pages are read by Tesseract, as WebAssembly inside the converter](0022-text-recognition.md) | D22 | Accepted | 2026-12-22 | the owner in #850 (Tesseract in the extract service, no file leaves our servers); dev209 for the form it takes, in DRD-5.1 |
| 0023 | [Customers connect their document systems with a registration of their own](0023-document-system-app-registrations.md) | D23 | Accepted | 2026-12-22 | the owner in #850 (the customer's own registration first, one of ours later); dev6 for the details, in SRC-2.1 |
| 0024 | [Old Office files are read by LibreOffice, in the extract service only](0024-old-office-files.md) | D24 | Accepted | 2026-12-22 | the owner in #850 (LibreOffice, in the extract service's image only); dev39 for the form it takes, in DRD-11 |
