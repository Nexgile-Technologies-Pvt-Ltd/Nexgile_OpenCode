# Managing a customer account

## Overview

A customer's account brings together the name, email address, password, last delivery address and signed-in sessions. This page describes My account, the menu, signing out and the shared steps the shop performs after a visitor signs in or makes an account. Making an account, signing in, resetting a forgotten password and deleting an account have their own pages: [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account), [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account), [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password) and [Deleting an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/deleting-an-account).

When a visitor signs in or makes an account, the shop asks [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers) to merge the visitor basket into the account basket. When a customer orders, the checkout on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders) saves the delivery address on the account and fills its address fields from the account.

## Words

- **Account**: the record of one customer, kept once for each email address, with name, email address, password hash, last delivery address, wrong-password count and block time.
- **Session**: the right to act as an account on one browser, carried by the session cookie and ending 21 days after sign-in.
- **Signed in**: having a valid session in the session cookie.
- **My account**: the page that shows the signed-in customer's name and email address and offers signing out and deleting the account.

## Requirements

### REQ-ACC-001: Open My account

**User Story:** As a signed-in customer, I want My account to show which account I am in, so that I can check my details before ordering or deleting the account.

#### Acceptance Criteria

1. WHEN a signed-in customer opens My account THEN THE shop SHALL show the page titled "My account" with the account's name and email address.
2. WHILE the visitor is signed in THE shop SHALL show the menu links "My orders" to /orders and "My account" to /account.
3. WHILE the visitor is not signed in THE shop SHALL show the menu link "Sign in" to /sign-in.
4. IF a person who is not signed in opens My account THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and /account as the page to return to.
5. IF the accounts service does not answer WHEN the shop asks who is signed in THEN THE shop SHALL treat the visitor as not signed in.
6. IF a request carries no valid session for an account THEN THE accounts service SHALL answer with status 404 and the message "We do not know this session."
7. IF the account named by a valid session no longer exists THEN THE accounts service SHALL answer with status 404 and the message "We do not know this account."
8. WHEN the accounts service answers about an account for a page THEN THE accounts service SHALL include the account's id, email address, name and saved address only, and no password hash, wrong-try count or block time.

### REQ-ACC-002: Sign out on this device

**User Story:** As a signed-in customer, I want to sign out on the device I am using, so that somebody else who uses it cannot act as me.

#### Acceptance Criteria

1. WHEN a signed-in customer presses "Sign out" THEN THE shop SHALL ask the accounts service to end the session named by the session cookie and send the customer to "/" with the session cookie cleared.
2. WHEN the accounts service ends a session THEN THE accounts service SHALL answer {"signedOut": true}.
3. IF the session named in a sign-out request does not exist THEN THE accounts service SHALL still answer {"signedOut": true}.
4. WHEN a customer signs out on one device THEN THE accounts service SHALL end only that device's session and leave the account's other sessions, account record, address and orders in place.
5. IF the sign-out form is sent without a valid session THEN THE shop SHALL clear the session cookie and send the visitor to "/".

## Rules

- REQ-ACC-003: An email address is compared with spaces at its ends removed and all its letters in small letters.
- REQ-ACC-004: After a visitor signs in or makes an account, the shop returns to the hidden field "back" only when it starts with "/" and not with "//"; otherwise the shop returns to "/".
- REQ-ACC-005: After a visitor signs in or makes an account, the shop asks the basket service to merge the visitor basket into the account basket; the merge rules are on [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).
- REQ-ACC-006: The session cookie is named "session", is HttpOnly, SameSite=Lax and Path=/, lasts 21 days, and is cleared with Max-Age=0.
- REQ-ACC-007: IF the basket service does not answer during sign-in or registration THEN THE shop SHALL show the message "A part of the shop (basket) does not answer at the moment. Please try again in a minute." on the page the form came from and set no session cookie.
- REQ-ACC-008: IF the accounts service refuses a form of the account pages THEN THE shop SHALL return to the page the form came from with the refusal message shown on top.
- REQ-ACC-009: IF the accounts service does not answer WHEN a form of the account pages is sent THEN THE shop SHALL show the message "A part of the shop (accounts) does not answer at the moment. Please try again in a minute." on the page the form came from.

## Not part of this

- Making an account: [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account).
- Signing in, the wrong-password limit and the 21-day session: [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account).
- Resetting a forgotten password: [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password).
- Deleting an account: [Deleting an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/deleting-an-account).
- Changing the email address or name of an account: the shop has no action for it; a customer who wants another email address makes a new account.
- Editing the saved delivery address on My account: the checkout saves the address after an order; its rules are on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).
- Listing signed-in devices or ending the other sessions one by one: not offered; a new password signs every device out, on [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password).
- Emails in German: all pages and messages of this area are in English, and German emails are not built.