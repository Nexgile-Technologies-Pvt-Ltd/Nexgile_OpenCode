# Placing and paying for orders

## Overview

A signed-in customer with goods in the basket opens the checkout, enters a delivery address and a card, sees the sums and presses **Order and pay**. The shop stores the card through the payment service, sends the order to the order service, saves the address on the customer's account and sends the customer to the page of the new order. The order then waits a short time, is checked, paid for and shipped. This page describes the checkout page itself and how the parts of an order fit together; the steps themselves are on the pages Placing an order, Ordering as a gift, Paying for an order by card, Paying again after a refused card and Paying by invoice.

## Words

- **Checkout**: the page where a customer who is signed in enters the delivery address and the card, sees the sums and presses **Order and pay**.
- **Order and pay**: the button that sends the checkout form.
- **Order number**: the identifier of an order, for example `QF-2026-000123`.
- **Sums**: the goods, the voucher, the delivery and the total of the basket, as the checkout and the order page show them.

## Requirements

### REQ-ORDER-001: Open the checkout page

**User Story:** As a signed-in customer with goods in my basket, I want the checkout page to show where my order goes, what I pay with and what it costs, so that I can check everything before I order.

#### Acceptance Criteria

1. WHEN a person who is not signed in opens the checkout THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to the checkout afterwards.
2. WHEN a signed-in customer opens the checkout with an empty basket THEN THE shop SHALL send them to the basket page.
3. WHEN a signed-in customer opens the checkout with something in the basket THEN THE shop SHALL show the page titled "Checkout" with the sections "Where to", "Card" and "Your order" and the button "Order and pay".
4. WHEN the checkout shows the address fields THEN THE shop SHALL label them "Name", "Street and number", "Postcode" and "Town" and mark each of them required.
5. WHEN the checkout shows the card fields THEN THE shop SHALL label them "Number of the card", "Ends in (MM/YY)" and "Code on the card" and mark each of them required.
6. WHEN the customer has a saved address on their account THEN THE shop SHALL fill the address fields with the saved name, street, postcode and town.
7. WHEN the customer has no saved address THEN THE shop SHALL fill the field "Name" with the name of the account and leave the fields "Street and number", "Postcode" and "Town" empty.
8. WHEN the checkout shows the form THEN THE shop SHALL show the sums of the basket and put the current total and a new request identifier in hidden fields.
9. IF the basket service does not answer within 10 seconds WHEN the customer opens the checkout THEN THE shop SHALL show the message "A part of the shop (basket) does not answer at the moment. Please try again in a minute.".

### REQ-ORDER-002: Send the order from the checkout

**User Story:** As a signed-in customer, I want the shop to place my order and take me to its page when I press **Order and pay**, so that I know my order exists and can follow it.

#### Acceptance Criteria

1. IF a person who is not signed in sends the checkout form THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to the checkout afterwards.
2. WHEN the customer sends the checkout form THEN THE shop SHALL send the card number, the expiry and the code to the payment service and SHALL receive a card reference.
3. WHEN the payment service accepts the card THEN THE shop SHALL send the order to the order service with the email of the account, the address from the form, the card reference, the total shown on the page and the request identifier from the form.
4. WHEN the order service creates the order THEN THE shop SHALL save the address from the form as the address of the customer's account.
5. WHEN the order service creates the order THEN THE shop SHALL send the customer to the page of the order with the message "Thank you! We have your order.".
6. IF the card or the order is refused THEN THE shop SHALL send the customer back to the page they came from with the refusal message shown on top.
7. IF the payment service does not answer within 10 seconds WHEN the card is sent THEN THE shop SHALL show on the checkout page "A part of the shop (cards) does not answer at the moment. Please try again in a minute.".
8. IF the order service does not answer within 10 seconds WHEN the order is sent THEN THE shop SHALL show on the checkout page "A part of the shop (orders) does not answer at the moment. Please try again in a minute.".
9. WHEN the checkout page is shown again after a refusal THEN THE shop SHALL show the basket with its current total again, so that the customer sees the new total after a price change.

## Rules

- REQ-ORDER-003: The shop finds the customer from the session cookie by asking the account service; when the account service does not answer or the session is not known, the person is treated as not signed in.

## Not part of this

- What the basket contains, what a voucher is worth and what the delivery costs are on [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers), [Voucher codes](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/voucher-codes) and [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices).
- The address checks, the order number and the time to change one's mind are on the page Placing an order. The checkout asks the basket service for the basket, and Orders later asks it to hand over and empty the basket when the order is placed.
- Keeping the card and charging it are on the page Paying for an order by card.
- After the time to change one's mind, checking the stock and confirming the order are on [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed). Packing is on [Preparing and packing an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/preparing-and-packing-an-order) and shipping on [Shipping an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shipping-an-order).
- The emails about an order are on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Signing in and creating an account are on [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account) and [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account).
- Ordering as a present and paying by invoice have their own pages; no code in the shop does them today.