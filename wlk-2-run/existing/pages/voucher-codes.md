# Voucher codes

## Overview

A shopper can type a voucher code in the basket. A voucher takes a share or a fixed amount off the goods, never more than the goods cost and not off the delivery. A voucher has a last day and a minimum goods total; each customer may use it once, and it is marked used when the order is placed. When a voucher does not count, the shop says why. This is the voucher part of [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers); delivery charges are on [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices).

## Words

- **Voucher**: a stored code with a percentage or fixed amount, a minimum goods total, a last day and the list of customer ids that used it.
- **Goods**: the basket total before the voucher deduction and before delivery.
- **Worth**: the amount taken off the goods by a voucher, never more than the goods total.

## Requirements

### REQ-BASK-VCHR-001: Enter a voucher code in the basket

**User Story:** As a shopper, I want to enter a voucher code in my basket, so that a share or fixed amount is taken off the goods when the code counts.

#### Acceptance Criteria

1. WHEN a shopper types a voucher code THEN THE shop SHALL ignore spaces at its beginning and end and compare the code in capital letters.
2. WHEN the typed code matches a voucher that counts for the basket THEN THE shop SHALL store that code on the basket.
3. WHEN a voucher code is already stored on the basket and the shopper enters another counting code THEN THE shop SHALL replace the stored code with the new code.
4. WHEN a voucher is stored on the basket and counts THEN THE basket page SHALL show the voucher code and its deduction in the sums.
5. WHEN a shopper removes the voucher or submits an empty code THEN THE shop SHALL remove the voucher code from the basket.
6. IF the typed code is not in the voucher table THEN THE shop SHALL refuse it with the message "We do not know this voucher."
7. IF the basket goods cost less than the voucher's minimum THEN THE shop SHALL refuse it with the message "This voucher counts for goods of X or more.", with X shown as euros.
8. IF the current UTC date is after the voucher's last day THEN THE shop SHALL refuse it with the message "This voucher ended on Y.", with Y equal to the voucher's last day.
9. IF the customer has already used the voucher THEN THE shop SHALL refuse it with the message "You have used this voucher already.", unless the voucher's last day is before today: then the refusal is "This voucher ended on <last day>."
10. WHEN a voucher entry is refused from the basket page THEN THE shop SHALL return to the basket page and show the refusal message.

### REQ-BASK-VCHR-002: See how much a voucher takes off

**User Story:** As a shopper, I want the voucher deduction worked out on the goods, so that I know the total before ordering.

#### Acceptance Criteria

1. WHEN a voucher has a percentage worth THEN THE shop SHALL calculate its deduction as that percentage of the goods rounded to the nearest whole cent.
2. WHEN a voucher has a fixed amount THEN THE shop SHALL calculate its deduction as that amount, but never more than the price of the goods.
3. WHEN the calculated deduction is greater than the goods total THEN THE shop SHALL limit the deduction to the goods total.
4. WHEN a basket has a voucher that counts THEN THE shop SHALL subtract its worth from the goods and add delivery separately, without reducing delivery by the voucher.
5. WHEN a voucher is stored on the basket but no longer counts THEN THE basket page SHALL show the reason in the voucher row and deduct 0 from the goods.

### REQ-BASK-VCHR-003: Use a voucher once when ordering

**User Story:** As a shop owner, I want a voucher recorded against the customer when an order is placed, so that one customer cannot use the same voucher twice.

#### Acceptance Criteria

1. WHEN an order is placed with a voucher that counts THEN THE shop SHALL add the id of the basket being ordered to the voucher's usedBy list.
2. WHEN an order is placed with a voucher that does not count THEN THE shop SHALL not add the customer to the voucher's usedBy list.
3. IF the basket's id is added to the voucher's usedBy list while the order is being placed, after the voucher was found to count but before it is recorded as used, THEN THE shop SHALL refuse the order with the message "You have used this voucher already."; if it is already in the list when the order is placed, the voucher does not count and the order is placed without it.
4. IF adding the customer to the voucher's usedBy list fails while an order is placed THEN THE shop SHALL put the basket back in storage.
5. WHEN two different customers use the same voucher THEN THE shop SHALL record each customer separately so that one customer's use does not stop another.
6. WHEN an order with a counting voucher is stored THEN THE order SHALL record the voucher code and its worth.

## Rules

- REQ-BASK-VCHR-004: A voucher's minimum goods total and worth are compared with the basket goods before delivery is added.

## Not part of this

- Changing quantities and the 20-piece limit are on [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).
- Delivery pricing and the free-delivery threshold are on [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices).
- Refunds and how a voucher is shared among returned goods are on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).