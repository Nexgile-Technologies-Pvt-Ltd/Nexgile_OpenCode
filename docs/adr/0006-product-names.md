# 0006. Product names, i18n prefixes and web route words

- Status: Accepted
- Date: 2026-12-03
- Decision: D6
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

The plan adds two products beside the desktop app: a cloud product (agent tasks in the browser) and a collaborative specs product (plan §2). Their names decide the i18n key prefixes and the words in web routes, which are expensive to change once screens and links exist (plan §11, D6).

All user-visible strings live in one flat locale file, `packages/shared/src/i18n/locales/en.json` (8,505 keys on `cc05c931`), checked by `bun run lint:i18n:parity`, `lint:i18n:sorted` and `lint:i18n:coverage` (`scripts/check-i18n-parity.ts`, `scripts/sort-locales.ts`, `scripts/check-i18n-coverage.ts`). It already has **152 keys under `specs.*`**, all for the desktop spec panel: for example `specs.tasks.*` (21), `specs.ears.*` (15), `specs.workflow.*` (13), `specs.analyze.*` (12), `specs.properties.*` (12), and three single keys `specs.review`, `specs.reviewFailed` and `specs.reviewTooltip`. It has no key under `web.*` or `cloud.*`.

The keys are flat strings. With the app's i18next settings (`packages/shared/src/i18n/setupI18n.ts`, default key separator), a flat `specs.review` and a new flat `specs.review.title` both resolve (checked with the repository's i18next on 2026-11-29), so adding sub-prefixes does not break existing keys.

The licence and trademark rules keep the upstream name out of product naming (`NOTICE`, `TRADEMARK.md`, plan §9).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Working names "Cloud" and "Specs" now; prefixes `cloud.*`, `specs.*` (new keys under sub-prefixes) and `web.*` | Nothing now; a later brand name changes display strings, not keys | Every issue can add strings and routes today; key prefixes describe the product area, not the brand | Working names leak into docs and screenshots before a brand exists |
| Final brand names first (naming and trademark check) | Weeks of naming work before any string or route lands | Names fixed once | Blocks every WEB, SPC and SAG issue that adds strings |
| One prefix per app (`web.*` for everything in `apps/web`) | Rename churn when a screen is shared with the desktop app | One rule to remember | Cloud and Specs strings mixed; shared screens in `packages/app-ui` need a second prefix anyway |

## Recommendation

Working names "Cloud" and "Specs", with these prefixes:

- `web.*` for the web shell (sign-in, organisation switcher, navigation, errors of `apps/web`);
- `cloud.*` for the cloud product screens;
- `specs.*` for Specs, where the **152 existing desktop `specs.*` keys stay exactly as they are** (not renamed, moved or reworded by this decision), and new collaborative-specs keys go under sub-prefixes that the desktop does not use: `specs.collab.*`, `specs.workItems.*`, `specs.review.*` and the others the SPC epic lists.

FND-08 defines the full key layout and the `lint:i18n:prefixes` check, which must treat the existing 152 keys (including the single keys `specs.review`, `specs.reviewFailed` and `specs.reviewTooltip`) as desktop keys. Web routes put organisation pages under `/o/<orgSlug>/...` (#367 conventions); the area words in the route map are WEB-01's to define, using the same working names.

## Decision

Accepted as recommended: the products are "Cloud" and "Specs"; prefixes `web.*`, `cloud.*` and `specs.*`, with the 152 desktop `specs.*` keys unchanged and new keys under `specs.collab.*` and the other sub-prefixes; organisation pages under `/o/<orgSlug>/...`. Key prefixes and route words are fixed now; display names may still change in strings alone.

## Consequences

- WEB, SPC, SAG and HND issues add strings to `en.json` under these prefixes from the start, and the three i18n lints keep working unchanged.
- A brand name chosen later changes display strings (and docs), not keys or route words.
- Desktop spec screens keep their keys, so no desktop locale change is needed.

## Issues this unblocks

FND-08, WEB-01, SPC-16, and every issue that adds user-visible strings or web routes.

## Until accepted

"Cloud" and "Specs"; prefixes `cloud.*`, `specs.*`, `web.*`. Keep the 152 desktop `specs.*` keys as they are and put new collaborative-specs keys under `specs.collab.*`, `specs.workItems.*`, `specs.review.*` and the SPC epic's other sub-prefixes (FND-08 owns the layout).

## How to revisit

Look at this again when a brand name is chosen or before the first public launch of Cloud or Specs (OPS-10). A rename of display strings needs no new ADR; a change of key prefixes or route words gets a new ADR that supersedes this one, with a migration of the keys.
