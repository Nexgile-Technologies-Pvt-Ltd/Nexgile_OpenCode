# Shopping basket and vouchers

## Overview

Every shopper has a basket, including visitors who have not signed in. A shopper adds products, changes the number of pieces, removes a product with zero, and sees each opened basket recalculated with today's prices and any stock shortage. When a visitor signs in or registers, the visitor basket is merged into the account basket. When an order is placed, the basket is taken once and emptied. Vouchers in the basket are described on [Voucher codes](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/voucher-codes); delivery charges on [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices); and bulky truck products on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck). Checkout reads this basket through [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).

## Words

- **Basket**: the lines of products with piece counts held for one shopper, signed in or not.
- **Visitor basket**: the basket held under a `visitor-…` id stored in the browser's `basket` cookie before sign-in.
- **Pieces**: the quantity of one product in a basket line.
- **Line**: one product in a basket with its quantity.

## Requirements

### REQ-BASK-001: Keep a basket without signing in

**User Story:** As a visitor who has not signed in, I want a basket that remembers what I collect, so that I can fill it before creating an account.

#### Acceptance Criteria

1. WHEN a person who is not signed in opens the shop for the first time THEN THE shop SHALL give them a visitor basket with a new id.
2. WHILE a visitor returns with a basket cookie WHEN they open the shop THEN THE shop SHALL use the basket id stored in that cookie.
3. WHEN a visitor has no stored basket under their basket id THEN THE shop SHALL show an empty basket.
4. WHEN a basket is empty THEN THE shop SHALL show the message "Your basket is empty." with a link to find products.
5. WHEN a visitor receives a new basket cookie THEN THE shop SHALL set the cookie to last for 365 days.

### REQ-BASK-002: Add products and change the number of pieces

**User Story:** As a shopper, I want to add products and change or remove their number of pieces, so that my basket matches what I intend to buy.

#### Acceptance Criteria

1. WHEN a shopper adds a product with a positive whole number of pieces THEN THE shop SHALL add one line for that product with that quantity.
2. WHEN a shopper adds a product that is already in the basket THEN THE shop SHALL keep one line and add the new pieces to the existing quantity.
3. WHEN a shopper enters a different whole number of pieces for a product THEN THE shop SHALL replace that product's quantity with the typed number.
4. WHEN a shopper enters zero pieces for a product THEN THE shop SHALL remove that product's line from the basket.
5. IF a typed quantity is not a whole number or is less than zero THEN THE shop SHALL refuse the change with the message "Please enter a whole number."
6. IF a change or addition would leave more than 20 pieces of one product in the basket THEN THE shop SHALL refuse the change with the message "You can order at most 20 pieces of one product."

### REQ-BASK-003: See today's prices, sums and stock shortages

**User Story:** As a shopper, I want my basket counted with today's prices and stock shortages, so that I know what I will pay and whether the shop has enough.

#### Acceptance Criteria

1. WHEN a shopper opens a basket THEN THE shop SHALL price each line with the product's price for today, unless the product is not found: then the line is left out.
2. WHEN a shopper opens a basket THEN THE shop SHALL calculate the goods total as the sum of each line's price multiplied by its quantity, unless the product is not found: then the line contributes nothing.
3. WHEN the catalogue reports fewer pieces in stock than a line's quantity THEN THE basket page SHALL show "Only X left at the moment" on that line, with X equal to the stock count.
4. WHILE the catalogue reports fewer pieces in stock than a line's quantity THE shop SHALL keep the line in the basket and allow the shopper to continue to checkout.
5. WHEN the basket has a non-empty set of lines THEN THE basket page SHALL show Goods, Voucher when present, Delivery and Total, with Total equal to Goods minus the voucher worth plus Delivery.
6. IF the catalogue does not answer within 10 seconds THEN THE shop SHALL refuse the basket request with status 503 and the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute."

### REQ-BASK-004: Keep the basket when I sign in or register

**User Story:** As a returning or new customer, I want my visitor basket merged into my account basket, so that I do not lose what I collected before signing in.

#### Acceptance Criteria

1. WHEN a visitor with a basket signs in or registers THEN THE shop SHALL merge the visitor basket into the account basket.
2. WHEN both baskets contain the same product THEN THE merged basket SHALL keep the larger of the two quantities.
3. WHEN the visitor basket contains a product that the account basket does not THEN THE merged basket SHALL include that product with the visitor's quantity.
4. WHILE the account basket already has a voucher WHEN the baskets are merged THEN THE merged basket SHALL keep the account basket's voucher.
5. WHILE the account basket has no voucher WHEN the visitor basket has one THEN THE merged basket SHALL keep the visitor's voucher.
6. WHEN the shop stores a merged basket THEN THE shop SHALL remove the visitor basket from storage.
7. WHEN the same visitor basket is merged a second time THEN THE account basket SHALL stay unchanged.

### REQ-BASK-005: Have the basket emptied when an order is placed

**User Story:** As a customer placing an order, I want my basket taken once and emptied, so that the same items cannot be ordered twice by mistake.

#### Acceptance Criteria

1. WHEN an order is placed THEN THE shop SHALL remove the customer's basket and return its priced lines for the order.
2. IF two requests ask for the same basket at the same moment THEN THE shop SHALL give the basket's lines to one request and an empty basket to the other.
3. IF an error occurs while pricing the removed basket or marking its voucher used THEN THE shop SHALL put the basket back in storage.
4. IF the customer's basket has no lines when an order is placed THEN THE shop SHALL refuse the order with the message "Your basket is empty."
5. WHEN the basket is taken for an order THEN THE shop SHALL return the lines, goods, voucher, delivery and total calculated from that basket at that moment.

## Rules

- REQ-BASK-006: All money amounts in the basket are held and calculated in whole cents.

## Not part of this

- Voucher rules and voucher refusals are on [Voucher codes](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/voucher-codes).
- Delivery charges and delivery areas are on [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices).
- The 19.00 € truck charge and three-week truck notice are on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck).
- Checkout, payment and order placement are on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).
- Stock counts and stock messages on product pages are on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall) and [Viewing product details](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-product-details).