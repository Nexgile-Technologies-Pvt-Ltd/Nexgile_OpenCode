# Resetting a forgotten password

## Overview

A customer who forgot the password opens the page "A new password" from the link "I forgot my password" on the sign-in page, enters the email address and receives an email with a link. The link works once for one hour; using it opens the page "A new password" where the customer chooses a new password of at least 10 characters. The new password signs out every device. Signing in again is on [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account). The email appears in the messages list described on [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers). Shared shop steps and service failures are on [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account).

## Words

- **Reset link**: the address sent in the email with a random token in it, valid for one hour and usable once.
- **Token**: the secret part of the reset link.
- **Wrong-try count** and **block**: as on [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account).

## Requirements

### REQ-ACC-PWD-001: Ask for a reset link

**User Story:** As a customer who forgot the password, I want to ask for a link by email, so that I can choose a new password.

#### Acceptance Criteria

1. WHEN a visitor opens the password request page THEN THE shop SHALL show the page titled "A new password" with the field "Email" marked required and the button "Send me a link".
2. WHEN the form is sent with the email address of an existing account THEN THE accounts service SHALL create a reset link with a new random token, the account's id and an end time one hour after that moment, and store it.
3. WHEN a reset link is created THEN THE accounts service SHALL write a message to the email address of the account with subject "A new password" and a text containing the shop address, "/password/new?token=", the token, and the texts "The link works for one hour." and "If you did not ask for it, you do not have to do anything."
4. WHEN the form is sent with an email address that no account has THEN THE accounts service SHALL answer {"sent": true} and write no message.
5. IF the email field is empty WHEN the form is sent THEN THE accounts service SHALL answer {"sent": true} and write no message.
6. WHEN the form is sent, whether or not an account has the address THEN THE shop SHALL send the visitor to the Sign in page with the message "If there is an account with this address, a link is on its way."
7. WHEN the same customer asks for a link a second time THEN THE accounts service SHALL store a new reset link and leave earlier unused links stored until they are used or expire.

### REQ-ACC-PWD-002: Choose a new password with the link

**User Story:** As a customer with a reset link, I want to choose a new password, so that I can sign in again and every other device is signed out.

#### Acceptance Criteria

1. WHEN a visitor opens the password request page with a token in the address THEN THE shop SHALL show the page titled "A new password" with the hidden field "token" filled from the address, the field "New password, at least 10 characters" marked required and the button "Save".
2. IF the token field is empty WHEN the form is sent THEN THE accounts service SHALL refuse with status 409 and the message "This link has ended. Please ask for a new one."
3. WHEN a stored reset link is used before its end time with a password of at least 10 characters THEN THE accounts service SHALL replace the account's password hash with a hash of the new password and set the wrong-try count to 0 and the block to none.
4. WHEN a reset link is used THEN THE accounts service SHALL remove the link from storage.
5. WHEN the same reset link is sent a second time THEN THE accounts service SHALL refuse with status 409 and the message "This link has ended. Please ask for a new one."
6. IF the end time of a reset link has arrived or passed (one hour after it was made) THEN THE accounts service SHALL refuse with status 409 and the message "This link has ended. Please ask for a new one." and not change the password.
7. IF the new password is empty or has fewer than 10 characters THEN THE accounts service SHALL refuse with status 400 and the message "A password has at least 10 characters."
8. IF the new password is shorter than 10 characters WHEN a valid reset link is sent THEN THE accounts service SHALL leave the reset link in storage.
9. WHEN the new password is saved THEN THE accounts service SHALL end every session of the account.
10. WHEN a session token of that account is presented after the new password is saved THEN THE accounts service SHALL refuse it with status 404 and the message "We do not know this session."
11. WHEN the new password is saved THEN THE shop SHALL send the visitor to the Sign in page with the message "Your new password counts from now on."
12. WHEN two requests use the same reset link at the same moment THEN THE accounts service SHALL let one change the password and refuse the other with status 409 and the message "This link has ended. Please ask for a new one."
13. IF the account of a reset link has been deleted before the link is used THEN THE accounts service SHALL answer {"changed": true}.

## Rules

- REQ-ACC-PWD-003: Asking for a reset link changes neither the account's password, nor its sessions, nor its wrong-try count and block.

## Not part of this

- Signing in with the new password is on [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account).
- Reading the messages sent to a customer is on [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers).
- The pages and emails are in English only; German emails are not built.
- Changing the password while signed in without a reset link is not offered.
- Expired reset links are not deleted by time; one stays stored until somebody uses it.