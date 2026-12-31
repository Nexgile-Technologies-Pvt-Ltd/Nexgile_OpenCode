# Waiting for a sold-out product

# Waiting for a sold-out product

## Overview

A shopper who opens the page of a product that is sold out leaves an email address there and is written to once when the hall has 3 or more pieces of the product again. The form sits on the product page described in [Viewing product details](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-product-details), in place of the form to add to the basket. The catalogue service keeps the waiting addresses. When a colleague saves the stock of a product in the desk ([Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall)), the catalogue service puts a product-back message on the queue for each waiting address, and the accounts service stores the email in the shop's outgoing messages, where the desk can read it ([Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers)). The mail server takes the shop's emails from the outgoing messages. No handbook page or ticket among the sources found for this area describes this feature; what stands here comes from the code.

## Words

- **Pieces in the hall**: the number stored for the product in the stock; pieces that orders took are already out of it.
- **Waiting address**: an email address left for a product that is sold out, with the time it was left.
- **Product-back message**: the message the catalogue service puts on the queue for a waiting address when the product is back; in the code it is the event `product.back`.

## Requirements

### REQ-SHOP-WAIT-001: Leave an email address for a sold-out product

**User Story:** As a shopper looking at a product that is sold out, I want to leave my email address on its page, so that the shop writes to me when the product can be ordered again.

#### Acceptance Criteria

1. WHEN the product has 0 pieces in the hall THEN THE shop SHALL show, in place of the form to add to the basket, a form with the label "Email", an input field named "email" of type email, marked required, and the button "Tell me when it is back".
2. WHEN the product has at least 1 piece in the hall THEN THE shop SHALL show no form to leave an email address.
3. WHEN a visitor sends an email address whose trimmed form contains "@" for a product with 0 pieces in the hall THEN THE catalogue service SHALL save the address for that product with the time of the ask as an ISO timestamp in UTC.
4. WHEN the catalogue service has saved the address THEN THE shop SHALL return to the page of the product and show the message "We write to you when it is back."
5. WHEN the email address sent has spaces at the beginning or the end or capital letters THEN THE catalogue service SHALL store the address trimmed of spaces at both ends and in lower case.
6. WHEN an address that already waits for the same product sends the form again THEN THE catalogue service SHALL keep one entry for it with the time of the first ask.
7. WHEN a second address is saved for a product that already has a waiting record THEN THE catalogue service SHALL keep both addresses in the record.
8. IF the trimmed email address does not contain "@" THEN THE shop SHALL return to the page the form was sent from and show the message "Please enter your email address."
9. IF the product has at least 1 piece in the hall when the form is sent THEN THE shop SHALL return to the page the form was sent from and show the message "It is in stock. You can order it now."
10. IF the product does not exist THEN THE shop SHALL return to the page the form was sent from and show the message "We do not know this product."
11. IF the catalogue service does not answer within 10 seconds THEN THE shop SHALL return to the page the form was sent from and show the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute."
12. THE shop SHALL let every visitor, signed in or not, send the form for a sold-out product.
13. WHEN the product has 0 pieces in the hall WHEN a visitor sends an address whose trimmed form does not contain "@" THEN THE shop SHALL return to the page the form was sent from and show the message "Please enter your email address."
14. WHEN a visitor sends the form for a product THEN THE shop SHALL send the email address to the catalogue service with the product id in the path `/products/{id}/waiting`.

### REQ-SHOP-WAIT-002: Be written to once when the product is back

**User Story:** As a shopper who left an email address for a sold-out product, I want the shop to write to me once when the hall has at least 3 pieces of the product again, so that I know I can order it.

#### Acceptance Criteria

1. WHEN a colleague saves the stock of a product with 3 or more pieces in the hall THEN THE catalogue service SHALL put one product-back message on the queue for each waiting address of that product whose ask date is at or after 60 days before now, and forget every waiting address of that product, including those it did not write to.
2. WHEN a colleague saves the stock of a product with 0, 1 or 2 pieces in the hall THEN THE catalogue service SHALL put no product-back message on the queue for its waiting addresses.
3. WHILE the saved stock of a product is below 3 pieces THE catalogue service SHALL keep the waiting addresses of that product.
4. WHEN a colleague saves the stock of a product with 3 or more pieces in the hall THEN THE catalogue service SHALL forget all waiting addresses of that product, including those not written to.
5. WHEN a waiting address was asked exactly 60 days (60 × 24 hours) before the stock is saved THEN THE catalogue service SHALL put a product-back message on the queue for it.
6. IF a waiting address was asked more than 60 days (60 × 24 hours) before the stock is saved THEN THE catalogue service SHALL put no product-back message on the queue for it.
7. WHEN the stock of a product is saved with 3 or more pieces a second time THEN THE catalogue service SHALL put no product-back message on the queue for the addresses written to or forgotten by the first save.
8. WHEN no address waits for a product and its stock is saved with 3 or more pieces THEN THE catalogue service SHALL put no product-back message on the queue.
9. THE catalogue service SHALL put product-back messages on the queue only from the saving of stock, and not from the changes of stock that orders, cancellations and returns make.
10. IF two colleagues save the stock of the same product with 3 or more pieces at the same moment THEN THE catalogue service SHALL put one product-back message on the queue for each waiting address.
11. WHEN the accounts service takes a product-back message from the queue THEN THE accounts service SHALL store one email for the waiting address in the outgoing messages, with the time the same service stored it.
12. WHEN the accounts service stores a product-back email THEN THE email SHALL have the subject "{name} is back" and the text "You wanted to know when {name} is back: it is. {shop address}/products/{product id}. We do not keep it for you.", with {name} the product's name, {product id} the product's id and {shop address} the value of the setting SHOP_ADDRESS.
13. IF the accounts service fails while working on a product-back message THEN THE queue SHALL keep the message and try it again after 1 second, doubling the wait on each further failure up to 60 seconds.
14. IF the accounts service stops while working on a product-back message THEN THE queue SHALL work on the message again when the accounts service starts.
15. WHEN the accounts service works on the same product-back message a second time THEN THE accounts service SHALL store a second email for the waiting address.

## Not part of this

- Taking an email address back or removing it from the waiting list: the shop and the desk have no action for it.
- Reserving a piece for a waiting shopper: the email says "We do not keep it for you."
- The product page itself, its stock words and its form to add to the basket, which belong to [Viewing product details](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-product-details).
- Entering the pieces in the hall, which belongs to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- Sending the email to the customer's mailbox: the accounts service puts it in the shop's outgoing messages and the mail server takes it from there.
- Reading the messages the shop sent, which belongs to [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers).
- Emails about orders, which belong to [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

