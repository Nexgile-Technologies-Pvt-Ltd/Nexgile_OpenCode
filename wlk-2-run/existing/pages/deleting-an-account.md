# Deleting an account

## Overview

A signed-in customer opens My account and enters their password in the section "Delete my account". The accounts service checks the password, asks the orders service for every page of the customer's orders and refuses while any order has not left the hall. Otherwise it ends every session and removes the account and its email-address record, so the email address is free again. The shop clears the session cookie and returns to the first page. The orders stay in the orders service; order pages are described on [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders) and placing orders on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).

## Words

- **Unfinished order**: an order in one of the states shown on the order page as "We have your order", "We look whether everything is there", "Your card is being charged", "Your card was refused" or "Paid, we pack your parcel" (submitted, checking, confirmed, refused and paid in the orders service).
- **Past order**: an order in the state "On its way" (shipped) or "Cancelled" (cancelled).

## Requirements

### REQ-ACC-DEL-001: Delete my account with my password

**User Story:** As a signed-in customer, I want to delete my account with my password, so that my name, address and password are removed from the account while my orders stay with the shop.

#### Acceptance Criteria

1. WHEN a signed-in customer opens My account THEN THE shop SHALL show the section "Delete my account" with the text "Your name, your address and your password are deleted. Your orders stay with us, for the tax office. This cannot be taken back.", the field "Password" and the button "Delete my account".
2. WHEN the Delete my account form is sent without a valid signed-in session THEN THE shop SHALL send the visitor to the Sign in page with the message "Please sign in first." and /account as the page to return to.
3. IF the password field is empty or not the password of the account THEN THE accounts service SHALL refuse with status 401 and the message "The password is not right." and leave the account, its sessions and its orders unchanged.
4. WHEN the correct password is sent THEN THE accounts service SHALL ask the orders service for every page of the customer's orders, ten orders on a page, with the account id as the customer.
5. WHEN any of the customer's orders is unfinished THEN THE accounts service SHALL refuse with status 409 and the message "You have an order that is not finished. The account can be deleted when it has left our hall." and leave the account unchanged then.
6. WHEN no order of the customer has the status submitted, checking, confirmed, refused or paid THEN THE accounts service SHALL allow the deletion.
7. WHEN an order is shipped and has a return announced or arrived and not yet refunded THEN THE accounts service SHALL still allow the deletion.
8. WHEN no order is unfinished THEN THE accounts service SHALL end every session of the account.
9. WHEN no order is unfinished THEN THE accounts service SHALL remove the account record and the email-address record.
10. WHEN the account is deleted THEN THE shop SHALL clear the session cookie and send the customer to "/" with the message "Your account is deleted."
11. WHEN the account is deleted THEN THE accounts service SHALL leave the orders in the orders service unchanged, with their delivery name, address and email address.
12. WHEN the account is deleted THEN THE email address SHALL be free to make a new account again.
13. WHEN a new account is made with the email address of a deleted account THEN THE shop SHALL show the new account with no orders from the deleted account, because the new account has a new id.
14. IF the orders service does not answer within 10 seconds WHEN the accounts service checks the orders THEN THE accounts service SHALL refuse with status 503 and the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." and leave the account, its sessions and its email address unchanged.
15. IF the account named by the valid session no longer exists WHEN deletion is requested THEN THE accounts service SHALL answer with status 404 and the message "We do not know this account."

## Rules

- REQ-ACC-DEL-002: An account deletion checks the password before it asks the orders service for the customer's orders.

## Not part of this

- The order states, the orders list and returns are on [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders) and [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).
- Making a new account after a deletion is on [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account).
- Restoring a deleted account is not offered; the page says "This cannot be taken back."
- No email is sent when an account is deleted.
- Deleting a single past order is not offered; the orders stay with the shop.