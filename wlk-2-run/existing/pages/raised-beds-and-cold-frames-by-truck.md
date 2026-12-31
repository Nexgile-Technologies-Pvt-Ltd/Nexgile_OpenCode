# Raised beds and cold frames by truck

## Overview

Raised beds and cold frames are marked as bulky because they do not fit into a parcel. Their product page says they come on a truck and that delivery takes about 3 weeks. A basket containing any bulky product pays a single 19.00 € truck charge on top of parcel delivery, also when parcel delivery is free. The two raised-bed descriptions say "Made when you order it."; the cold frame description does not. This is a child of [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices) and part of [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).

## Words

- **Bulky product**: a product stored with `bulky: true`, which makes its product page show the truck notice and adds the truck charge to a basket.
- **Truck charge**: the 19.00 € charge added once to a basket that contains any bulky product.

## Requirements

### REQ-BASK-DELV-TRUK-001: Order a raised bed or cold frame that comes on a truck

**User Story:** As a customer buying a raised bed or cold frame, I want to know it comes on a truck and takes about 3 weeks, so that I expect the right delivery.

#### Acceptance Criteria

1. WHEN a product is marked bulky THEN its product page SHALL show "Comes on a truck. The delivery takes about 3 weeks."
2. WHEN a product is not marked bulky THEN its product page SHALL not show the truck notice.
3. WHEN a product is one of the seeded raised beds or the cold frame THEN it SHALL be marked bulky.
4. WHEN a shopper opens the small or large raised bed page THEN the page SHALL show the description sentence "Made when you order it."

### REQ-BASK-DELV-TRUK-002: Pay the truck charge once per basket

**User Story:** As a customer ordering bulky products, I want the 19.00 € truck charge added once per basket, so that several beds or frames do not multiply it.

#### Acceptance Criteria

1. WHEN a basket contains one or more bulky products THEN THE shop SHALL add 19.00 € to the delivery charge once for the basket.
2. WHEN goods after voucher cost 50 € or more and the basket contains a bulky product THEN THE shop SHALL charge 19.00 € delivery.
3. WHEN goods after voucher cost less than 50 € and the basket contains a bulky product THEN THE shop SHALL charge 23.90 € delivery.
4. WHEN a voucher counts for a basket with a bulky product THEN THE shop SHALL not reduce the 19.00 € truck charge by the voucher.
5. WHEN a basket contains no bulky product THEN THE shop SHALL add no truck charge.

## Rules

- REQ-BASK-DELV-TRUK-003: The truck charge depends on whether any line in the basket belongs to a bulky product, not on the number of bulky lines or pieces.

## Not part of this

- The ordinary parcel price and the free-delivery threshold are on [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices).
- Product stock messages and the Add to basket button on product pages are on [Viewing product details](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-product-details) and [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- Adding products to the basket is on [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).