# Reading messages sent to customers

## Overview

A signed-in colleague opens **Messages**, enters an email address and reads the newest messages the shop wrote to that address, newest first: the subject as a heading, the date and time and the text. The Accounts service keeps every email of the shop in one outbox and answers the desk only for a request with the colleague header. The messages come from every part of the shop that writes to customers; their contents belong to the features that send them, [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders), [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password) and [Telling growers about plant sales](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/telling-growers-about-plant-sales). The page can neither send, change nor delete a message. The order pages link here with the customer's address already in the field: [Looking up an order at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/looking-up-an-order-at-the-desk) and [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk). Signing in belongs to [Signing in to the support desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-the-support-desk).

## Words

- **Message**: one email the shop wrote to an address, with a subject, a time and a text.
- **Outbox**: the record of every email of the shop from which the mail server of the company takes them.
- **Email field**: the field **Email** on the page **Messages**.
- **Messages page**: the page "Messages" of the desk.

## Requirements

### REQ-HELP-MSG-001: Read the messages written to an email address

**User Story:** As a customer service colleague, I want to enter an email address and read the newest messages the shop wrote to it, so that I can answer a customer who asks what the shop sent them.

#### Acceptance Criteria

1. WHEN a signed-in colleague opens **Messages** THEN THE desk SHALL show a form with the field **Email** and the button **Show**.
2. WHEN the messages page is opened with an address in its address after `to=` THEN THE desk SHALL fill the field **Email** with that address.
3. WHEN the messages page is opened with an address in its address after `to=` THEN THE desk SHALL show the messages written to that address.
4. WHEN a colleague submits an email address THEN THE desk SHALL ask the Accounts service for the messages written to that address.
5. WHEN the Accounts service answers THEN THE desk SHALL show only the messages whose recipient is that address.
6. WHEN several messages were written to the address THEN THE desk SHALL show the newest message first, finding a message only when its address, as given, is the address read with spaces at either end removed and all letters in lowercase.
7. WHEN a message is shown THEN THE desk SHALL show its subject as a heading.
8. WHEN a message is shown THEN THE desk SHALL show its date and time in UTC as YYYY-MM-DD HH:MM.
9. WHEN a message is shown THEN THE desk SHALL show its text.
10. WHEN no message was written to the address THEN THE desk SHALL show the sentence "We wrote nothing to <address>.".
11. WHEN the entered address has spaces around it or large letters THEN THE desk SHALL match the address trimmed and in small letters.
12. WHEN the field **Email** is empty or holds only spaces THEN THE desk SHALL show the form alone with no message list and no "We wrote nothing" sentence.
13. THE desk SHALL show all messages of the address on one page without pages.
14. IF the Accounts service does not answer within 10 seconds THEN THE desk SHALL show the page "That did not work" with the message "A part of the shop (accounts) does not answer at the moment. Please try again in a minute." and status 503.
15. IF a request for messages reaches the Accounts service without a colleague header THEN THE Accounts service SHALL answer status 404 with the message "We do not know this page.".

## Rules

- REQ-HELP-MSG-002: The messages page reads the one outbox every part of the shop writes its emails to; it shows what was written to the address, whatever part wrote it.
- REQ-HELP-MSG-003: Messages are found only by the whole email address, after trimming the search and turning it to lower case, compared exactly with the address as the shop stored it; a message stored with capitals or spaces around its address is not found even by its whole address, and a part of an address, a subject and words of a message find nothing.

## Not part of this

- Writing, sending, changing or deleting an email; the messages of each kind belong to the feature that sends them: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders), [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password) and [Telling growers about plant sales](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/telling-growers-about-plant-sales).
- A list of all messages of the shop or a search by subject or text.
- The customer's own inbox or a page for customers to read their messages.
- Reading messages without signing in to the desk: [Signing in to the support desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-the-support-desk).