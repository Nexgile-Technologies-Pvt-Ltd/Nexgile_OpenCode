# Signing in to the support desk

## Overview

Support staff enter their name and the shared code of the desk on the sign-in page, and then stay signed in for one day. The desk keeps the name in the signed cookie named `colleague`; every desk page except the sign-in form asks for that cookie. All colleagues use the same code of the desk; there are no individual accounts and no sign-out. Signing in needs no other part of the shop. Signing in is the gate to [Looking up an order at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/looking-up-an-order-at-the-desk), [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk), [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers) and the stock page of [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).

## Words

- **Code of the desk**: the one shared password of the desk, read from the setting `DESK_CODE`; every colleague knows it.
- **Colleague cookie**: the cookie named `colleague` that holds the encoded name of the signed-in colleague and its signature, for one day.
- **Sign-in page**: the page "Customer service" that shows the form with the fields **Your name** and **Code of the desk** and the button **Sign in** while a person is not signed in.
- **Signature**: the value computed from the encoded name, using the code of the desk as the key, which the desk checks to tell its own cookie from a changed one.

## Requirements

### REQ-HELP-SIGN-001: Sign in to the desk

**User Story:** As a customer service colleague, I want to enter my name and the shared code of the desk once and stay signed in for a day, so that I can use the desk's pages while I work without typing the code again on every page.

#### Acceptance Criteria

1. WHEN a person opens any desk page without a valid colleague cookie THEN THE desk SHALL show the page "Customer service" with status 401 and the form with the fields **Your name** and **Code of the desk** and the button **Sign in**.
2. WHILE a person is not signed in THE desk SHALL show the sign-in page without menu links.
3. WHEN a person enters any non-empty name and the code of the desk THEN THE desk SHALL sign them in.
4. WHEN a person signs in with a name that has spaces before or after it THEN THE desk SHALL keep the name without those spaces.
5. WHEN a person signs in THEN THE desk SHALL set the cookie named `colleague` for one day.
6. WHEN a person signs in THEN THE desk SHALL send the browser to the first page of the desk.
7. IF the name is empty or only spaces THEN THE desk SHALL show the message "Please enter your name." on the sign-in page.
8. IF the code is empty or is not the code of the desk THEN THE desk SHALL show the message "This is not the code of the desk." on the sign-in page, unless the name is empty or only spaces: then it SHALL show the message "Please enter your name." instead.
9. WHILE a colleague's colleague cookie is valid THE desk SHALL open every desk page for that colleague without asking for the code again.
10. IF the colleague cookie is missing or its signature does not match the name and the code of the desk THEN THE desk SHALL treat the person as not signed in.
11. WHEN the code of the desk is changed THEN THE desk SHALL treat every earlier colleague cookie as not signed in.
12. WHEN a colleague signs in a second time THEN THE desk SHALL set a new colleague cookie for one day and send the browser to the first page again.
13. WHEN a signed-in colleague asks the desk for a page of the shop THEN THE desk SHALL send the colleague's name to the part of the shop it asks in the header `x-colleague`.

## Rules

- REQ-HELP-SIGN-002: The desk keeps no record of which colleague opened a page or pressed a button; the name is kept only in the cookie and sent with each request.
- REQ-HELP-SIGN-003: The desk has no sign-out: no page has a sign-out button and no address removes the colleague cookie; the browser drops the cookie after one day.

## Not part of this

- Individual accounts for colleagues, with their own passwords and email addresses.
- A sign-out button or a page to end the session earlier.
- Remembering what a colleague did: the desk records no name with an order, a return or a message.
- Choosing the code of the desk: it is a setting of the shop, the same for every colleague.
- The pages behind the sign-in: [Looking up an order at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/looking-up-an-order-at-the-desk), [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk), [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers), and the stock page of [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).