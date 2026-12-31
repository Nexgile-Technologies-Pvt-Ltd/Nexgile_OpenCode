# Stock in the hall

## Overview

Colleagues at the desk keep the number of pieces of each product that are in the hall, and the shop reads that number for what it shows and for what an order may take. The count starts on the desk's Stock page; the catalogue works out the words for the shop, sets pieces aside when an order is checked and puts goods that came back on the shelf when a returned parcel arrives. The press that marks a parcel as arrived stands on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk), and what the orders service decides from the answer of the hall stands on [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).

## Words

- **Pieces in the hall**: the number of pieces of a product that the shop has and that no order has set aside. In the code: `pieces`, and on the pages `inStock`.
- **Set aside**: pieces an order has taken from the stock; they count as gone for the shop and as there for that same order. In the code: `takenBy`.
- **Sold out**: the words the shop shows for a product with 0 pieces.
- **Only a few left**: the words the shop shows for a product with 1 to 4 pieces.
- **In stock**: the words the shop shows for a product with 5 pieces or more.
- **Live plant**: a product of the kind "plants", as opposed to seeds, bulbs, tools and raised beds (in the code the categories `plants`, `seeds`, `bulbs`, `tools` and `raised-beds`).

## Requirements

### REQ-STOCK-001: Enter the pieces in the hall at the desk

**User Story:** As a colleague at the desk, I want to see each product's pieces in the hall and save the number I counted, so that the shop shows what is really there.

#### Acceptance Criteria

1. WHEN a colleague who is signed in at the desk opens the Stock page THEN THE desk SHALL show the products twelve on a page under the columns "What" and "Pieces in the hall", with the line "Page N of M".
2. WHEN the Stock page shows a product THEN THE desk SHALL show its name, a field of whole numbers filled with its pieces in the hall and the button "Save".
3. WHEN the Stock page shows a page before the last THEN THE desk SHALL show the link "More" to the next page.
4. WHEN the Stock page shows the last page THEN THE desk SHALL show no link to a further page.
5. WHEN the colleague presses "Save" THEN THE desk SHALL send the number to the shop and return to the same page of the Stock list with the message "Saved.".
6. IF the field of pieces is empty when the colleague presses "Save" THEN THE desk SHALL send 0 pieces.
7. IF a person who is not signed in at the desk opens the Stock page or sends the form THEN THE desk SHALL show the sign-in form with status 401 and change nothing.
8. IF the number sent to the shop is not a whole number or is below 0 THEN THE shop SHALL refuse it with the message "Please enter a whole number of pieces." and change nothing.
9. IF the product of the form is not in the shop THEN THE shop SHALL refuse it with the message "We do not know this product." and change nothing.
10. WHEN the number is saved for a product that has no stock record THEN THE shop SHALL keep the number with no pieces set aside for any order.
11. WHEN the number is saved for a product that has pieces set aside for orders THEN THE shop SHALL replace the number of pieces and leave the pieces set aside as they are.
12. IF two colleagues save a number for the same product at the same time THEN THE shop SHALL keep one whole number, the one saved last.

### REQ-STOCK-002: See whether the shop has a product

**User Story:** As a shopper, I want to see whether a product is in stock, only a few are left or it is sold out, so that I know whether I can order it.

#### Acceptance Criteria

1. WHEN a product has 0 pieces in the hall THEN THE shop SHALL show "Sold out" for it wherever it shows the product.
2. WHEN a product has 1 to 4 pieces in the hall THEN THE shop SHALL show "Only a few left" for it wherever it shows the product.
3. WHEN a product has 5 pieces or more in the hall THEN THE shop SHALL show "In stock" for it wherever it shows the product.
4. IF a product has no stock record THEN THE shop SHALL treat it as having 0 pieces.
5. WHEN the shop shows the page of a product THEN THE shop SHALL show the words for its stock and not the number of pieces.
6. WHEN a product has 0 pieces THEN THE page of the product SHALL show no button "Add to basket".
7. WHEN a product has 1 piece or more THEN THE page of the product SHALL show the field "Pieces" and the button "Add to basket".
8. WHEN a shopper ticks "Only what is in stock" THEN THE shop SHALL leave out every product with 0 pieces.

### REQ-STOCK-003: Set pieces aside for an order, and give them back

**User Story:** As the shop, I want to set the pieces of an order aside while it is checked and give them back when the order ends, so that the same piece is not sold twice.

#### Acceptance Criteria

1. WHEN the orders service asks the hall to check an order THEN THE shop SHALL take the quantity of each line out of the stock for that order only when that product has at least that many pieces and the order does not already hold that product; if the order does not already hold that product and fewer pieces are there, the shop SHALL record the product as missing and take nothing for that line; unless any line is missing: then the shop SHALL give back what it took, so nothing stays set aside for the order.
2. IF there are fewer pieces of a product than the line asks for THEN THE shop SHALL take no pieces of that product and report the product as missing, unless this order already took pieces of that product: then it takes no more and does not report it as missing.
3. WHEN one product of an order is missing THEN THE shop SHALL put back every piece it took for the other lines of that order.
4. IF a product has no stock record THEN THE shop SHALL report the product as missing.
5. WHEN the orders service asks the hall to check the same order again THEN THE shop SHALL count the pieces already taken for that order as there and take nothing more.
6. WHEN the orders service releases the pieces of an order THEN THE shop SHALL put back the pieces that order took and remove its hold.
7. WHEN a release names an order that took no pieces THEN THE shop SHALL change nothing.
8. WHEN two orders ask for the last piece at the same time THEN THE shop SHALL give it to one order and report it missing to the other, unless the order that got it has another line that cannot be filled: then the shop SHALL give the piece back, so neither order gets it and the piece stays in stock.
9. WHEN an order has set pieces aside THEN THE shop SHALL count the pieces shown and sold as the pieces that are left.

### REQ-STOCK-004: Put goods that come back on the shelf

**User Story:** As the shop, I want to add the pieces of a returned parcel that can be sold again back to the stock, so that the count and the shop stay right.

#### Acceptance Criteria

1. WHEN a return is marked as arrived and is not damaged THEN THE shop SHALL add the returned pieces to the stock of each returned product that is not a live plant.
2. IF the return is marked as damaged THEN THE shop SHALL add no pieces to the stock.
3. IF a returned product is a live plant THEN THE shop SHALL add no pieces to the stock.
4. IF a returned product is not in the shop THEN THE shop SHALL add nothing for it.
5. WHEN returned pieces are added for a product that has no stock record THEN THE shop SHALL create the record with the returned pieces and no pieces set aside.

## Rules

- REQ-STOCK-005: The shop keeps for each product a stock record with the number of pieces and, for each order that set pieces aside, how many it took; the record stands in the stock table of the catalogue.
- REQ-STOCK-006: IF the catalogue does not answer within 10 seconds WHEN the desk opens the Stock page or presses "Save" THEN THE desk SHALL show the page "That did not work" with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute.".

## Not part of this

- What the orders service decides from the answer of the hall (confirming or cancelling the order): [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).
- The press at the desk that marks a parcel as arrived, and the rules of sending goods back: [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk) and [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- The message in the basket when it asks for more pieces than are in stock: [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).
- The rest of the page of a product and the list of products: [Viewing product details](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-product-details) and [Finding products](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/finding-products).
- Signing in at the desk: [Signing in to the support desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-the-support-desk).
- The shop does not record who counted the pieces or when; a saved count replaces the number in the stock.