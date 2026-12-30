# Discounts

## Overview

A discount makes the basket cheaper.

## Requirements

- REQ-DIS-001: WHEN a customer enters a code THEN THE shop SHALL take 10 percent off the basket.
- REQ-DIS-002: IF the code has expired THEN THE shop SHALL say so and take nothing off.
- REQ-DIS-003: The shop takes one code for each order:
  - WHEN a second code is entered THEN THE shop SHALL keep the better one.
  - THE shop SHALL show which code counts.

### Vouchers

**User Story:** As a customer, I want to pay with a voucher, so that I can give money as a present.

**Acceptance Criteria:**

1. WHEN a voucher is worth more than the basket THEN THE shop SHALL keep the rest on the voucher.
2. IF a voucher is used up THEN THE shop SHALL say when it was used.
3. WHEN the order is cancelled THEN THE shop SHALL put the money back on the voucher:
   - the amount
   - the date

## Behaviour and rules

- Staff see the reason of each discount.
- Staff see the reason of each discount.

| Rule | What happens |
| --- | --- |
| REQ-DIS-007 | IF a discount is larger than the basket THEN THE shop SHALL set the basket to 0. |

<!-- - REQ-DIS-099: a line that nobody sees SHALL not count. -->
