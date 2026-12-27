# Publishing the legal texts

Status: **Draft** (OPS-14, #475). Every text below is published as "Draft, not yet reviewed" until counsel, engaged by the
owner, signs its version off in a comment on #475.

The web app of Cloud and Specs publishes seven pages, without sign-in:

| Page | Text | Accepted by each person | Reviewed by counsel |
|---|---|---|---|
| `/legal/terms` | [apps/web/src/legal/terms.md](../../apps/web/src/legal/terms.md) | yes | yes |
| `/legal/acceptable-use` | [acceptable-use.md](../../apps/web/src/legal/acceptable-use.md) | yes | yes |
| `/legal/privacy` | [privacy.md](../../apps/web/src/legal/privacy.md), written from the [data inventory](../privacy/data-inventory.md) | yes | yes |
| `/legal/subprocessors` | [subprocessors.md](../../apps/web/src/legal/subprocessors.md), its table published from the [register](../privacy/subprocessors.md) | no | with the privacy notice |
| `/legal/cookies` | [cookies.md](../../apps/web/src/legal/cookies.md) | no | with the privacy notice |
| `/legal/dpa` | [dpa.md](../../apps/web/src/legal/dpa.md), a template | no | yes |
| `/legal/notices` | [notices.md](../../apps/web/src/legal/notices.md), with LICENSE, NOTICE, TRADEMARK.md and the build's third-party list | no | no |

They are linked from the bottom of the sign-in and sign-up pages, from the Help menu ("Terms and privacy") and from each
other. The desktop app's own policy stays [PRIVACY.md](../../PRIVACY.md); the third-party terms the products depend on
are in [third-party-terms.md](third-party-terms.md).

## The texts

Each text is Markdown with front matter:

```
---
title: Terms of service
version: 2026-12-02
requiresReacceptance: true
draft: true
---
```

- `version`: the date the version takes effect, `YYYY-MM-DD`. For a page nobody accepts, the date it last changed.
- `requiresReacceptance`: for the terms, the acceptable use policy and the privacy notice, whether everyone accepts this
  version again before using the API; `false` for the other pages.
- `draft`: `true` shows "Draft, not yet reviewed" above the text. Set it to `false` only with counsel's sign-off of that
  version.
- A part still to be decided is written `[TBD: what is missing]` (the privacy contact, the registered office, the
  governing law). The build refuses a text that is not a draft and still has one.

The pages show headings `##` to `####` (the title comes from the front matter), paragraphs, `-` and `1.` lists, tables,
`**bold**`, `` `code` `` and links to a page of the app (`/legal/privacy`, `#a-section`), `https:` or `mailto:`. HTML
comments on a line of their own are notes for editors and are not shown. Anything else (an image, HTML, a quote, a code
block, another kind of link) fails the build, as `apps/web/src/legal/markdown.ts` says. The texts are English only, and
each page says so.

## Changing a text

1. **Draft.** Change the text in a pull request. A change to the privacy notice usually follows a change to the data
   inventory or the subprocessor register: change them in the same pull request.
2. **Counsel's review.** Ask counsel on #475 (or the issue of the change) to review the new text. Until counsel signs it
   off, keep `draft: true`, and publish it on staging only.
3. **Version.** Set `version` to the date the new text takes effect. For the terms, the acceptable use policy and the
   privacy notice, add the same version at the end of the document's list in `LEGAL_VERSIONS`
   ([packages/platform-client/src/legal.ts](../../packages/platform-client/src/legal.ts)), with the same
   `requiresReacceptance`. The web build fails while the text and `LEGAL_VERSIONS` differ, so both change in one pull
   request. Never change or remove a published version: people's acceptances name it.
4. **`requiresReacceptance`.** Choose `true` when the change affects people's rights or how their data is used (counsel
   says which). From the version's date, every person is refused by the API (403 `legal_not_accepted`, except
   `GET /api/v1/legal/required`, `POST /api/v1/legal/accept`, `GET /api/v1/me/company` for the first page of somebody new,
   and sign-out) until they accept it on the acceptance screen,
   which the web app shows at their next page load; API tokens and OAuth clients of that person are refused too, with
   the same answer. Tell people at least 30 days before (the terms promise it). With `false`, nobody is refused: people
   who accepted an earlier version see a line about the change in the web app for 30 days
   (`LEGAL_UPDATED_BANNER_DAYS`), with a link to the page, and anyone accepting for the first time accepts the new
   version.
5. **Publish.** Merge and deploy the web app and the platform API together: the API refuses on the version's date, the
   pages show the new text from their deploy. A version dated in the future is published at once and asked for at once:
   use the date of the deploy, or deploy on that date.
6. **Record.** Comment on #475 with the version, counsel's sign-off and the deploy.

The platform records each acceptance (`legal_acceptances`: person, document, version, time) and writes the audit event
`legal.accepted`; a person's export holds their acceptances (`legal-acceptances.json`).

## The subprocessor list

The table of `/legal/subprocessors` is the register of [docs/privacy/subprocessors.md](../privacy/subprocessors.md)
without its engineering column and links. When the register changes:

1. Run `bun apps/web/scripts/publish-subprocessors.ts`, which rewrites the table between the `register:start` and
   `register:end` lines of `subprocessors.md` (`--check` only compares). The web build fails while they differ.
2. Set the page's `version` to the day the list changes: it is the "last changed" date the page shows.
3. Give the notice the page promises (30 days before a new subprocessor processes customer data), once the page with
   the new row is published:

   ```sh
   bun run admin subprocessors notify --provider "<name>" --purpose "<what it does for Nexgile>" --starts <YYYY-MM-DD> \
     --operator <email>          # says how many addresses would be told; sends nothing
   bun run admin subprocessors notify … --send
   ```

   `--starts` is the day the provider starts processing customer data, at least 30 days away (the command refuses an
   earlier one). The same provider and date are never sent twice, and `bun run admin subprocessors list` shows the
   list's counts and every notice sent.

### The email list of changes

The form at the end of `/legal/subprocessors` puts an address on the list of people told about a new subprocessor (the
owner's decision on #475): it is sent a link to confirm it (valid 7 days; an address left unconfirmed is deleted then)
and gets notices only once confirmed. Every notice has an unsubscribe link and RFC 8058's one-click `List-Unsubscribe`,
and either deletes the address. The emails go out through PLT-12's email provider from `PLATFORM_EMAIL_FROM`; the links
are signed with `PLATFORM_UNSUBSCRIBE_KEY`. Code: `apps/platform-api/src/legal/subprocessor-list.ts` (tables
`subprocessor_subscribers` and `subprocessor_notices`, migration 0064).

## Checks

- `apps/web/src/legal/__tests__/documents.test.ts`: the seven texts pass the build's checks, the accepted documents have
  the published versions, the content counsel checks against is there, and every link to another page or section exists.
- `apps/web/build/__tests__/legal-documents.test.ts`: the build fails on a missing text or a version that differs.
- `apps/platform-api/src/legal/__tests__/acceptance.integration.ts`: the API refuses everything else until the documents
  are accepted, and again after a version with `requiresReacceptance`.
- `apps/web/e2e/legal.e2e.ts`: the pages, their links, the acceptance screen with the keyboard alone, and axe.
- `apps/platform-api/src/legal/__tests__/subprocessor-list.test.ts` and `subprocessor-list.integration.ts`: the tokens,
  the sign-up's same answer for every address, confirming, one-click and page unsubscribes, the notice's 30 days and
  its emails, and the deletion of unconfirmed addresses.
- `apps/web/e2e/subprocessor-list.e2e.ts`: the form, the confirmation email and its link, a notice, and its unsubscribe
  link, through the real API and Mailpit.
