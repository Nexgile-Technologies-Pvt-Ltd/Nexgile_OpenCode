# Delivery areas, times and prices

## Overview

The basket shows one delivery charge for an order: a parcel charge of 4.90 €, free when the goods after a voucher cost 50 € or more, with no charge on an empty basket. At order placement the shop refuses live plants to postcodes beginning with 99, while other categories can go there. The 19.00 € truck charge and three-week truck notice for bulky products are on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck). No delivery time and no country check are implemented in the code. This is part of [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).

## Words

- **Parcel delivery**: the ordinary delivery charge of 4.90 €.
- **Goods after voucher**: the basket goods total minus the worth of a counting voucher.
- **Islands**: delivery addresses whose postcode begins with `99`.
- **Bulky product**: a product marked `bulky` whose truck delivery is described on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck).

## Requirements

### REQ-BASK-DELV-001: See what delivery costs

**User Story:** As a shopper, I want to see the delivery charge in my basket, so that I know the total before checkout.

#### Acceptance Criteria

1. WHEN a basket has at least one line and the goods after voucher cost less than 50 € THEN THE shop SHALL set parcel delivery to 4.90 €.
2. WHEN the goods after voucher cost 50 € or more THEN THE shop SHALL set parcel delivery to 0 €.
3. WHEN a voucher counts for the basket THEN THE shop SHALL calculate the free-delivery threshold on the goods after the voucher deduction.
4. WHEN a basket has no lines THEN THE shop SHALL set delivery to 0 €.
5. WHEN the delivery charge is greater than 0 € THEN THE basket page SHALL show the charge in euros on the Delivery row.
6. WHEN the delivery charge is 0 € THEN THE basket page SHALL show "free" on the Delivery row.

### REQ-BASK-DELV-002: Check where live plants may be delivered

**User Story:** As a customer ordering to an island postcode, I want the shop to refuse live plants, so that I can remove them and order the rest.

#### Acceptance Criteria

1. IF the delivery postcode begins with "99" and the order contains a product in category plants THEN THE shop SHALL refuse the order with the message "We cannot send live plants to the islands. Please take them out of your basket."
2. WHEN an order to a postcode beginning with "99" contains no plants THEN THE shop SHALL accept the address; when it contains plants, THE shop SHALL refuse the order with the message "We cannot send live plants to the islands. Please take them out of your basket."
3. IF the delivery postcode is not five digits THEN THE shop SHALL refuse the order with the message "A postcode has five digits.", unless the postcode after trimming is empty: then the message is "Please enter a postcode.", or is longer than 100 characters: then the message is "Please enter a postcode in at most 100 letters."

## Rules

- REQ-BASK-DELV-003: Delivery is calculated from the goods after any counting voucher, and delivery is added to the basket total separately.

## Not part of this

- The 19.00 € truck charge and three-week truck notice for raised beds and cold frames are on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck).
- Voucher validity and deductions are on [Voucher codes](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/voucher-codes).
- Address entry, order placement and order storage are on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).