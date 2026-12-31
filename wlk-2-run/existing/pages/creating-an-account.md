# Creating an account

## Overview

A visitor opens the page titled "Make an account", from the link "New here? Make an account" on the sign-in page or directly, enters a name, an email address and a password, and the accounts service creates the account. The shop signs the visitor in at once, asks [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers) to bring the visitor basket into the new account basket, and sends the visitor back to the page where they came from. Signing in later is on [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account); the shared steps the shop performs after the form are on [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account).

## Words

- **Make an account**: the page where a visitor enters a name, an email address and a password to create an account.
- **Email address**: the name for signing in; compared with spaces at its ends removed and all letters in small letters, with one account for each email address.
- **Password**: the secret for signing in, at least 10 characters long, stored only as a password hash.

## Requirements

### REQ-ACC-NEW-001: Make an account with name, email address and password

**User Story:** As a visitor, I want to make an account with my name, email address and a password, so that I can order from the shop and keep my details.

#### Acceptance Criteria

1. WHEN a visitor opens Make an account THEN THE shop SHALL show the page titled "Make an account" with the fields "Name", "Email" and "Password, at least 10 characters", the button "Make the account" and the hidden field "back".
2. WHEN Make an account is shown THEN THE shop SHALL mark the fields "Name", "Email" and "Password, at least 10 characters" required.
3. IF the email address, after trimming whitespace at its start and end, is empty or does not consist of one or more characters other than whitespace and "@" before a single "@", then one or more such characters, a dot, and one or more such characters after the dot, with nothing else, THEN THE accounts service SHALL refuse with status 400 and the message "Please enter an email address."
4. IF the name is empty or contains only spaces THEN THE accounts service SHALL refuse with status 400 and the message "Please enter your name."
5. IF the password is missing or has fewer than 10 characters THEN THE accounts service SHALL refuse with status 400 and the message "A password has at least 10 characters."
6. WHEN the password has exactly 10 characters THEN THE accounts service SHALL accept it as long enough.
7. IF more than one of the email address, the name and the password is wrong THEN THE accounts service SHALL refuse with the message for the first wrong field in the order email address, name and password.
8. WHEN a visitor sends a valid name, email address and password THEN THE accounts service SHALL create one account with a new id, the trimmed name, the email address in small letters without spaces at its ends, a hash of the password, no address, the current time, zero wrong tries and no block, unless an account already has this email address: then it refuses and creates no account.
9. WHEN an account with the same email address exists already, ignoring case and spaces at its ends THEN THE accounts service SHALL refuse with status 409 and the message "There is an account with this email address already. You can sign in, or ask for a new password."
10. IF two registrations with the same email address are sent at the same moment THEN THE accounts service SHALL create exactly one account and refuse the other with status 409 and the message "There is an account with this email address already. You can sign in, or ask for a new password."
11. WHEN the account is created THEN THE accounts service SHALL open a session for the account and answer with the session token and the account's id, email address, name and empty address.
12. WHEN a visitor makes an account through the shop THEN THE shop SHALL set the session cookie for the new session and send the visitor to the page named in the hidden field "back" when that value begins with "/" but not "//"; otherwise it SHALL send the visitor to "/".

## Rules

- REQ-ACC-NEW-002: A new account starts with no saved delivery address.

## Not part of this

- The shared shop steps after signing in or making an account (session cookie, back path, basket merge and what happens when the basket or accounts service does not answer) are on [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account).
- Signing in with the new account is on [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account).
- Resetting the password is on [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password) and deleting the account is on [Deleting an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/deleting-an-account).
- Changing the name or email address of an account is not offered; a customer who wants another email address makes a new account.
- No confirmation email is sent when an account is made.
- Delivery address fields and their checks are on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).