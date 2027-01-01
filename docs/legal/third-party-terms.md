# Third-party terms

Status: **Draft, not yet reviewed by counsel** (OPS-14, #475). Counsel engaged by the owner answers the open questions
below in a comment on #475; this page then records each answer with its date and a link to that comment.

Every npm package Nexgile ships is listed, with its licence texts, in the `THIRD_PARTY_LICENSES.txt` of the desktop app,
the web app and each container image (`docs/release.md`, "Licences and notices"), and `scripts/licenses/policy.json`
decides which licences may ship. This page covers what a licence list cannot: dependencies whose use comes with terms
beyond their licence, licences that need a decision, and the services that run only in the local development stack.

## Dependencies with terms beyond their licence

| Dependency | Where it runs | Terms | What they require | Hosted use covered? |
|---|---|---|---|---|
| Claude Agent SDK (`@anthropic-ai/claude-agent-sdk` 0.3.354 and its platform packages `@anthropic-ai/claude-agent-sdk-linux-*`, which hold the Claude Code program) | Desktop app; `cloud-runner` image (every hosted workspace runs it for the customer) | `SEE LICENSE IN README.md`; `LICENSE.md`: "© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements outlined here: https://code.claude.com/docs/en/legal-and-compliance". `NOTICE` names Anthropic's Commercial Terms of Service (https://www.anthropic.com/legal/commercial-terms). | Use under Anthropic's legal agreements; the README and `LICENSE.md` ship in each list. The customer's own AI key is used for model traffic, so the customer's agreement with the provider applies to that traffic (the Terms say so). | **Open.** Counsel confirms that the SDK, and the Claude Code program it starts, may run in Nexgile-hosted runners on customers' behalf. Until then OPS-10's launch checklist keeps this item open. |
| GitHub Copilot CLI (`@github/copilot` and `@github/copilot-<platform>`, which the MIT-licensed `@github/copilot-sdk`, a root dependency, starts) | Desktop app; `cloud-runner` image | GitHub Copilot CLI License (`LICENSE.md`, shipped in each list) | Redistribution only unmodified, only as part of an application or service with material functionality beyond the CLI, never standalone, with the licence and notices kept; the application is licensed independently. Using Copilot needs the person's own GitHub Copilot entitlement. | **Open.** The image redistributes it unmodified inside the runner, which the licence's section 2 appears to allow; counsel confirms. Policy exceptions `@github/copilot` and `@github/copilot-*` wait for approval in `scripts/licenses/policy.json`. |
| Playwright (`playwright-core`) and the Chromium it downloads | `cloud-runner` image (the agent's browser, RUN-06) | Apache-2.0 for Playwright; Chromium's own licences (BSD-3-Clause and the licences of its third-party components) | Keep the notices. Playwright's package is in the list; Chromium is installed by Playwright's installer into `/opt/ms-playwright` and is not an npm or Debian package, so its credits are not in the image's list yet (OPS-03's SBOM records the image). | Yes: open-source licences with no field-of-use limit. |
| Pi packages (`@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, `@earendil-works/pi-agent-core`) | Desktop app; `cloud-runner` image (`packages/pi-agent-server`) | MIT | Keep the copyright and licence notice (in each list). | Yes. |
| Which country has which internet addresses: the "extended allocation and assignment report" of the five registries (AFRINIC, APNIC, ARIN, LACNIC, RIPE NCC), packed into `apps/platform-api/src/audit/overview/ip-countries.bin.gz` by `apps/platform-api/scripts/ip-countries.ts` (SEE-6) | `platform-api`, which looks a country up without asking anybody | No licence is named beside the report. The registries publish it every day for everybody. APNIC writes of its part (https://ftp.apnic.net/stats/apnic/README.TXT, "Conditions of use"): "The files are freely available for download and use on the condition that APNIC will not be held responsible for any loss or damage arising from the use" | Do not say that it tells where an address is used: it tells to which country it was given. The guide says so ([The country](../agents/audit-overview.md#the-country)). | Not answered by counsel yet. |

## Licences that wait for a decision

Only the Claude Agent SDK and Copilot CLI rows (above) wait, for counsel (#580, section E). They ship today and pass
`bun run licenses:check` only as exceptions with a reason and no approval yet (`scripts/licenses/policy.json`,
`approvedBy` empty), so a release build of the desktop app (`--require-approved`) fails on them until counsel answers.

## Licences the owner decided

The owner's decisions on DSK-14 (#441, 2026-12-03) and OPS-14 (#475, 2026-12-09), each delegated to dev209 and
recorded in `policy.json`'s `approvedBy`:

| Package | Licence | Where | Decision |
|---|---|---|---|
| `bun` 1.3.10 | MIT AND LGPL-2.0-or-later | Desktop app | Approved. Bun's notice and the link to its published WebKit source ship in the list. |
| `elkjs` 0.11.0 | EPL-2.0 | Desktop app, `cloud-runner` image, Runtime image | Approved: file-level copyleft, shipped unmodified with its licence. |
| `filter-iterator` 0.0.1 | MIT, stated in its Readme | Desktop app, both images (`bash-parser`) | Approved as MIT; the list ships the Readme's licence section as its licence. |
| `deep-freeze` 0.0.1, `identity-function` 1.0.0 | public domain | Desktop app, both images (`bash-parser`) | Approved. |
| `libheif-js` 1.23.5 | LGPL-3.0 | Desktop app, `cloud-runner` image | Approved only as its own file. The desktop app ships it unmodified as `dist/resources/libheif/libheif-bundle.js` with its licence, and the main process loads it from there; it is never bundled into `main.cjs`, so a person can replace it (`scripts/build/libheif.ts`; a build that bundles it fails). |
| `curry` 1.2.0 | none declared | was: desktop app, both images (`bash-parser`) | Not approved: replaced. `packages/curry` is the repository's own MIT implementation of its API, installed in its place through the root `package.json`'s `overrides`; the npm package is no longer installed. |
| `@img/sharp-libvips-*` | LGPL-3.0-or-later | Desktop app, both images (sharp, through `packages/server-core`) | Approved on #475 (2026-12-09): libvips is loaded as its own, separate, unmodified and replaceable shared library, its source is public, and its licence ships in the list. |
| `@img/sharp-win32-*` | Apache-2.0 AND LGPL-3.0-or-later | The program for the terminal on Windows (sharp, through `packages/server-core`) | **Waits for the owner** (#2294): the same libvips, which sharp puts into its own package for Windows, as separate, unmodified and replaceable files (`lib/libvips-42.dll`). |
| `duck` | BSD (the BSD 2-Clause text) | `cloud-runner` image (a helper of `lop`, for `mammoth` and `markitdown-js`) | Approved on #475 (2026-12-09) as BSD 2-Clause; its licence text ships in the list. |

## Services in the local development stack only

`infra/compose.yaml` (OPS-01) runs these on a developer's machine and in CI's `stack` jobs. None of them is part of any
image, of the web app or of the hosted service, and none is offered to customers; their licences are recorded here
once so that they are not reviewed again.

| Service | Image | Licence |
|---|---|---|
| PostgreSQL 16 with pgvector | `pgvector/pgvector` (the official `postgres:16-trixie` with the extension) | PostgreSQL License, both |
| S3-compatible object storage | SeaweedFS 4.55 (`chrislusf/seaweedfs`) | Apache-2.0, per its repository's `LICENSE` (`docs/cloud/local-stack.md`) |
| Mail catcher | Mailpit v1.34.0 (`axllent/mailpit`) | MIT, per the `LICENSE` of https://github.com/axllent/mailpit |
| Telemetry backend | `grafana/otel-lgtm` 0.41.2 | Apache-2.0 for the image's own repository; it bundles Grafana, Loki and Tempo (AGPL-3.0) with Prometheus and the OpenTelemetry Collector (Apache-2.0). Local only: if a self-hosted AGPL component is ever run for customers, ask counsel first. |

MinIO (AGPL-3.0) is no longer used by OPS-01. If it comes back, record it here and ask counsel.

## How this page changes

Add a row when a dependency with its own terms is added (the licence policy names the package and its chain when it
fails), and move a question to "Answered" with counsel's comment once it is settled. `docs/legal/publishing.md` covers
the published legal texts.

## Answered

None yet.
