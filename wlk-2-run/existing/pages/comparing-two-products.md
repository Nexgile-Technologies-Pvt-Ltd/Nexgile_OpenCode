# Comparing two products

## Overview

The catalogue service can put two products side by side: their two names, and four rows named Category, Light, Planted in and Price, each with the value of both products and a mark whether the two values are the same. It reads the products table and changes nothing. No page of the shop or of the desk calls the comparison, and nothing the team wrote in the handbook, the tickets or the interview mentions comparing products; the catalogue service answers the request alone.

## Words

- **Comparison**: the answer with the two names and the four rows.
- **Same**: a row of the comparison whose two values are equal.
- **Usual price**: the price stored on the product in whole cents; an offer is not used here.

## Requirements

### REQ-SHOP-CMPR-001: Compare two products side by side

**User Story:** As a shopper, I want two products shown side by side with the things that matter for a choice, so that I can see what they have in common and where they differ.

#### Acceptance Criteria

1. WHEN the catalogue service is asked to compare two products THEN THE catalogue service SHALL answer with the names of the two products in the order in which they were given.
2. WHEN two different products are compared THEN THE catalogue service SHALL answer with four rows named "Category", "Light", "Planted in" and "Price", in that order.
3. WHEN a row of the comparison is answered THEN THE catalogue service SHALL give the value of the first product first and the value of the second product second.
4. WHEN the two values of a row are equal THEN THE catalogue service SHALL mark the row as the same.
5. WHEN the two values of a row are not equal THEN THE catalogue service SHALL mark the row as not the same.
6. WHEN the Category row is answered THEN THE catalogue service SHALL give the category stored on each product: plants, seeds, bulbs, tools or raised-beds.
7. WHEN the Light row is answered THEN THE catalogue service SHALL give the light stored on each product (sun, half-shade or shade), or "any" when the product has no light.
8. WHEN the Planted in row is answered THEN THE catalogue service SHALL give the numbers of the product's planting months separated by ", " in the order stored on the product, and an empty text when the product has no planting month.
9. WHEN the Price row is answered THEN THE catalogue service SHALL give the usual price of each product in whole cents as digits, for example "450", and use no offer price.
10. IF the two ids are equal, including both missing THEN THE catalogue service SHALL refuse with status 400 and the message "Please choose two different products."
11. IF an id names no product THEN THE catalogue service SHALL refuse with status 404 and the message "We do not know this product."
12. THE catalogue service SHALL answer the comparison without asking for a sign-in.

## Rules

- REQ-SHOP-CMPR-002: The comparison reads the products stored in the shop and changes nothing.
- REQ-SHOP-CMPR-003: The comparison shows only those four rows and gives no stock and no description text.

## Not part of this

- A page of the shop or of the desk that shows the comparison: no page calls it.
- The usual price today and offers, which the page of a product shows under Viewing product details.
- The pieces in the hall, which belong to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- Putting products together in the basket, which belongs to [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).