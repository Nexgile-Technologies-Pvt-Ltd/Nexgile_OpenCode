# Customer service desk

## Overview

Customer service staff work in the desk, a web application of its own at its own address beside the shop. The desk has one menu with **Find an order**, **Stock** and **Messages**. Customers call or email the shop for help; a colleague answers them and uses the desk to look up an order, receive a returned parcel and read what the shop wrote to a customer. Signing in has its own page, [Signing in to the support desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-the-support-desk); finding an order has [Looking up an order at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/looking-up-an-order-at-the-desk); the page of an order and marking a returned parcel as arrived have [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk); reading messages has [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers). The stock page of the desk belongs to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall). The shop that customers use is not part of this feature.

## Words

- **Desk**: the web application of the shop's customer service, served at its own address apart from the shop.
- **Colleague**: a member of the shop's staff who has signed in to the desk with the code of the desk.
- **Shop**: the web application customers use, at its own address.
- **Part of the shop**: one of the services of the shop that the desk asks for data, named in an error message as orders, catalogue or accounts.

## Requirements

### REQ-HELP-001: Work in the desk of customer service

**User Story:** As a customer service colleague, I want one desk with a menu to its pages and clear notices when something works or fails, so that I can help a customer on the phone without leaving the desk.

#### Acceptance Criteria

1. THE desk SHALL run as a web application of its own, served at its own port and address apart from the shop.
2. WHEN a signed-in colleague is on any desk page THEN THE desk SHALL show at the top the links **Find an order**, **Stock** and **Messages**.
3. WHEN a desk page is opened with a message in its address THEN THE desk SHALL show that message in a highlighted line marked as status above the page content, unless handling the page refuses: then it SHALL show the refusal's own message there instead.
4. WHEN a colleague submits a desk form that has been accepted THEN THE desk SHALL answer status 303 and send the browser to the page named by the form, with any message in the address of that page.
5. IF another part of the shop refuses what the desk asked THEN THE desk SHALL show the page "That did not work" with the message of the refusal and the status of the refusal.
6. IF another part of the shop does not answer within 10 seconds THEN THE desk SHALL show the page "That did not work" with the message "A part of the shop (<part>) does not answer at the moment. Please try again in a minute.", naming the part asked, and status 503.
7. WHEN the desk shows a value received from the shop that contains `<`, `>` or `&` THEN THE desk SHALL show those characters as text and not as HTML.
8. IF a colleague opens an address that is no page of the desk THEN THE desk SHALL answer status 404 with the message "There is nothing here."
9. IF the desk fails inside while answering THEN THE desk SHALL answer status 500 with the message "Something went wrong on our side. Please try again."

## Rules

- REQ-HELP-002: The desk has no page to cancel an order for a customer or to change its address; only the customer can do either in the shop.
- REQ-HELP-003: The desk shows the day of an order as the first ten characters of its stored UTC time (YYYY-MM-DD), and times as the first sixteen characters with `T` replaced by a space (YYYY-MM-DD HH:MM).
- REQ-HELP-004: Amounts on the desk are shown in euros with two decimals followed by a space and the euro sign, such as "28.40 €".
- REQ-HELP-005: The desk shows its pages in English.

## Not part of this

- Signing in to the desk, looking up an order at the desk, receiving a returned parcel at the desk and reading messages sent to customers, each with its own page.
- The desk page for the stock in the hall, which belongs to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- The shop customers use and its pages, including [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders), [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order) and [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address).
- Marking an order as shipped, which belongs to [Shipping an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shipping-an-order); the desk has no page for it.
- Answering phone calls or emails itself: the desk is the tool a colleague uses while answering them.