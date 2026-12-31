---
inclusion: manual
kind: system-design
scope: feature
feature: signing-in-to-the-support-desk
---

# Signing in to the support desk design

This document designs the feature Signing in to the support desk. It covers the colleague cookie, the sign-in route and the gate that every other desk page passes.

## Overview

A colleague signs in with a name and the shared code of the desk, kept in the setting `DESK_CODE` #[[file:apps/desk/src/colleague.ts#L18]]. The desk sets a signed cookie named `colleague` with the encoded name and its HMAC signature, for one day #[[file:apps/desk/src/colleague.ts#L16-L21]] #[[file:packages/pages/src/forms.ts#L21]]. Every later request checks that cookie before a desk page runs; a valid cookie gives the colleague's name, which the desk sends on to the services in the header `x-colleague` #[[file:apps/desk/src/routes.ts#L22-L27]]. The design meets REQ-HELP-SIGN-001 (criteria 1 to 13) and the rules REQ-HELP-SIGN-002 and REQ-HELP-SIGN-003.

## Architecture

```mermaid
flowchart LR
  Browser[Browser] -->|POST /sign-in name and code| SignIn[routes.ts sign-in]
  SignIn --> Colleague[colleague.ts signedInCookie]
  Colleague -->|checks| Code[setting DESK_CODE]
  Colleague -->|Set-Cookie colleague| Browser
  Browser -->|requests with cookie| Gate[routes.ts colleagueOf]
  Gate -->|header x-colleague| Services[Orders, Catalogue, Accounts]
```

The box Browser is the colleague's browser; SignIn is the route `POST /sign-in` #[[file:apps/desk/src/routes.ts#L40-L48]]; Colleague is #[[file:apps/desk/src/colleague.ts]]; Code is the setting read through #[[file:packages/common/src/settings.ts#L2-L6]]; Gate is the check in #[[file:apps/desk/src/routes.ts#L20-L27]]; Services are the Orders, Catalogue and Accounts services that receive the colleague name.

## Components and Interfaces

- **Sign-in form and route** #[[file:apps/desk/src/routes.ts#L16]] and lines 40 to 48. The form posts `name` and `code` to `POST /sign-in`; both fields are required in the browser. The route reads the form with `typed` #[[file:packages/pages/src/forms.ts#L4-L8]], passes the values to `signedInCookie`, and answers `goTo('/', undefined, cookie)` on success: status 303 to `/` with the `Set-Cookie` header (line 43). A `Refused` becomes `goTo('/', error.message)`, a 303 to the sign-in page with the message in the query (line 45).
- **Making the cookie** `signedInCookie(name, code)` #[[file:apps/desk/src/colleague.ts#L16-L21]]. It refuses an empty or blank name with `wrongInput('Please enter your name.')` (line 17), refuses a wrong code with `Refused('wrong_code', 'This is not the code of the desk.', 401)` (line 18), trims the name and encodes it with `encodeURIComponent` (line 19), and writes `cookie('colleague', `${encoded}.${signed(encoded, code)}`, 1)` (line 20). `signed` is `createHmac('sha256', code).update(name).digest('base64url')` (line 8). `same` compares two values of equal length with `timingSafeEqual` (lines 10 to 13).
- **Checking the cookie** `colleagueOf(request)` #[[file:apps/desk/src/colleague.ts#L23-L26]]. It reads the cookie `colleague`, splits the value at the last dot into the encoded name and the signature, checks both are present and that `same(sign, signed(name, setting('DESK_CODE')))` holds, and returns the decoded name, or null.
- **The gate** #[[file:apps/desk/src/routes.ts#L20-L33]]. Every page route registered through `on` first calls `colleagueOf(request)`. Without a name it answers the page "Customer service", status 401, with no menu and the sign-in form (line 24). With a name it passes `asColleague: { 'x-colleague': colleague }` to the page (line 27), so each call to Orders, Catalogue or Accounts carries the colleague header.
- **The colleague header in the services.** Orders checks the header in `onlyColleagues` and `orderFor` #[[file:services/orders/src/who-asks.ts#L6-L25]]; Accounts checks that the header exists on `GET /messages` #[[file:services/accounts/src/routes.ts#L58-L61]]. The name itself is not stored.

## Data Models

There is no table and no queue for this feature. The whole sign-in state is the cookie `colleague` on the browser:

| Part | Value | Limits |
| --- | --- | --- |
| Cookie name | `colleague` #[[file:apps/desk/src/colleague.ts#L6]] | one cookie per browser |
| Cookie value | `<encoded name>.<signature>`; the name is `encodeURIComponent(name.trim())`, the signature is base64url HMAC-SHA256 of the encoded name with the code of the desk as key #[[file:apps/desk/src/colleague.ts#L8-L20]] | the name is any non-empty text after trimming |
| Attributes | `Path=/; HttpOnly; SameSite=Lax; Max-Age=86400` #[[file:packages/pages/src/forms.ts#L21]] | one day |
| Setting | `DESK_CODE`, read from the environment when the desk starts #[[file:packages/common/src/settings.ts#L2-L6]] | a missing setting stops the desk from starting |

The database tables are untouched by signing in; the sign-in route stores nothing in a service.

## Error Handling

- **Empty or blank name:** rejected before any cookie is made with `wrongInput('Please enter your name.')`; the browser is sent back to the sign-in page with that message #[[file:apps/desk/src/colleague.ts#L17]] #[[file:apps/desk/src/routes.ts#L45]] (AC-HELP-SIGN-001.7).
- **Empty or wrong code:** rejected with `Refused('wrong_code', 'This is not the code of the desk.', 401)`; an absent field becomes the empty string #[[file:apps/desk/src/colleague.ts#L18]] #[[file:apps/desk/src/routes.ts#L43]] #[[file:apps/desk/src/routes.ts#L45]] (AC-HELP-SIGN-001.8). The comparison is made with `same`, which first checks equal lengths and then `timingSafeEqual` #[[file:apps/desk/src/colleague.ts#L10-L13]].
- **Missing or altered cookie:** `colleagueOf` returns null and the gate answers the sign-in page with status 401 #[[file:apps/desk/src/colleague.ts#L23-L26]] #[[file:apps/desk/src/routes.ts#L24]] (AC-HELP-SIGN-001.1, AC-HELP-SIGN-001.10).
- **Code of the desk changed:** the signature is computed and checked with the current `DESK_CODE`, so every cookie signed with an earlier code fails the check and its holder is treated as not signed in #[[file:apps/desk/src/colleague.ts#L8]] #[[file:apps/desk/src/colleague.ts#L26]] (AC-HELP-SIGN-001.11).
- **No answer from another part of the shop:** signing in calls no service, so this feature has no such failure path (AC-HELP-SIGN-001.13 passes the name on later pages only).

## Testing Strategy

- #[[file:test/pages.test.ts#L45-L47]] proves that the desk answers status 401 without a colleague cookie and that a wrong code shows the message "not the code".
- #[[file:test/pages.test.ts#L49-L50]] proves that after signing in, the find page answers (the sign-in call stands on line 48).
- #[[file:test/pages.test.ts#L77]] proves that the signed-in desk opens the order page and finds the damage picture.
- No automatic test covers the one-day lifetime, the trimmed name, the cookie signed with a changed code, or signing in twice. These were read from the code only and have to be checked by hand or given a test.

## Decisions and Known Gaps

- One shared code of the desk stands for every colleague, because all staff know it; there are no individual colleague accounts #[[file:apps/desk/src/colleague.ts#L15-L18]]. The handbook asks colleagues to sign in with their own name, while the code accepts any non-empty name; the difference is flagged on the feature page (AC-HELP-SIGN-001.3).
- The desk has no sign-out route and no sign-out link #[[file:apps/desk/src/routes.ts#L34-L48]]. The cookie ends after one day through its `Max-Age` attribute #[[file:packages/pages/src/forms.ts#L21]].
- The colleague's name is not stored in any table and no service records it; Orders and Accounts only check that the header `x-colleague` is present #[[file:services/orders/src/who-asks.ts#L22-L25]] #[[file:services/accounts/src/routes.ts#L58-L60]].
- The code of the desk is a setting of the environment and not a value in the code of the desk; the desk does not start when the setting is missing #[[file:packages/common/src/settings.ts#L2-L6]].