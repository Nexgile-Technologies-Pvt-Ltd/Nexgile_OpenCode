# Signing in to a customer account

## Overview

A customer with an account opens the page titled "Sign in", enters the email address and password, and the accounts service opens a session that lasts 21 days. After five wrong passwords in a row the account is blocked for 10 minutes. The shop sets the session cookie, asks [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers) to bring the visitor basket into the account basket, and returns the customer to the page where they came from. Making an account is on [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account) and asking for a new password is on [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password). The shared shop steps after the form are on [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account).

## Words

- **Signed in**: having a valid session in the session cookie.
- **Wrong-try count**: the number of wrong passwords given for an account since the last correct sign-in or password reset.
- **Block**: after five wrong passwords in a row, sign-in for the account is refused until 10 minutes after the fifth wrong password.
- **Session**: the right to act as an account on one browser, carried by the session cookie, ending 21 days after sign-in.

## Requirements

### REQ-ACC-SIGN-001: Sign in with email address and password

**User Story:** As a customer with an account, I want to sign in with my email address and password, so that I can order and see my account.

#### Acceptance Criteria

1. WHEN a visitor opens Sign in THEN THE shop SHALL show the page titled "Sign in" with the fields "Email" and "Password", the button "Sign in" and the hidden field "back" filled from the address or "/".
2. WHEN Sign in is shown THEN THE shop SHALL mark the fields "Email" and "Password" required.
3. WHEN Sign in is shown THEN THE shop SHALL show the link "New here? Make an account" leading to the registration page with the same value of "back".
4. WHEN Sign in is shown THEN THE shop SHALL show the link "I forgot my password" leading to the password request page.
5. WHEN a customer sends the email address and password of an account THEN THE accounts service SHALL open a new session that ends 21 days later and answer with the session token and the account's id, email address, name and saved address, unless the account is blocked for 10 minutes after five wrong passwords in a row: then no session is opened.
6. WHEN a customer sends an email address that no account has THEN THE accounts service SHALL refuse with status 401 and the message "The email address or the password is not right."
7. WHEN a customer sends a wrong password for an account THEN THE accounts service SHALL refuse with status 401 and the message "The email address or the password is not right."
8. IF the password field is empty for an existing account THEN THE accounts service SHALL count it as a wrong password and refuse with status 401 and the message "The email address or the password is not right."
9. WHEN the first, second, third or fourth wrong password in a row is given for an account THEN THE accounts service SHALL record one more wrong try and refuse with status 401 and the message "The email address or the password is not right."
10. WHEN the fifth wrong password in a row is given for an account THEN THE accounts service SHALL reset the wrong-try count to 0 and set the block to end 10 minutes after that attempt.
11. WHILE an account is blocked WHEN any sign-in is attempted before the block ends THEN THE accounts service SHALL refuse with status 429 and the message "There were 5 wrong passwords in a row. Please wait 10 minutes." even when the password is correct.
12. WHEN the block ends 10 minutes after the fifth wrong password THEN THE accounts service SHALL accept the correct password again.
13. WHEN a customer signs in correctly after one to four wrong tries THEN THE accounts service SHALL reset the wrong-try count to 0 and clear the block.
14. WHILE a session has not reached its end time THEN THE accounts service SHALL identify the account of the session for a request that presents its token.
15. IF a session token is unknown or its end time has arrived or passed THEN THE accounts service SHALL refuse the request with status 404 and the message "We do not know this session."
16. WHEN a customer signs in through the shop THEN THE shop SHALL set the session cookie for the new session and send the customer to the page named in the hidden field "back" when that value begins with "/" but not "//"; otherwise it SHALL send the customer to "/".
17. WHEN a visitor who is already signed in sends the Sign in form with another account THEN THE shop SHALL not merge a visitor basket.

## Rules

- REQ-ACC-SIGN-002: A correct sign-in creates a new session and leaves every earlier session of the account open.
- REQ-ACC-SIGN-003: A blocked account's message always says to wait 10 minutes, also when less than 10 minutes of the block remain.

## Not part of this

- Making an account is on [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account).
- Resetting a forgotten password is on [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password).
- The shared shop steps (session cookie details, back path, basket merge and service failures) are on [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account).
- What the basket merge does with each product and voucher is on [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).
- Ordering needs a signed-in customer; the checkout is on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).
- Signing out is on [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account).
- Remembering a session in another browser or after its 21 days end is not offered; each browser has its own session cookie.