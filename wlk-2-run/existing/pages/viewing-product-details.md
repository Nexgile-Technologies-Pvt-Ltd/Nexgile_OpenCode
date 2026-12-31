# Viewing product details

## Overview

A shopper opens a product from a card in the list or from a link in the basket and reads its name, Latin name, description, light needs, planting months, price and stock words. The page comes from the shop application and takes its data from the catalogue service; it does not show the number of pieces in the hall. When the product can be bought, the page holds a form to add pieces to the basket. Adding products to the basket belongs to [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers), and counting the pieces in the hall belongs to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).

## Words

- **Price today**: the offer price while the offer counts, otherwise the usual price.
- **Usual price**: the price stored on the product.
- **Pieces in the hall**: the number stored for the product in the stock table; orders that took pieces have already taken them out.
- **Bulky**: too large for a parcel (raised beds and cold frames); the page says such a product comes on a truck.
- **All year**: the planting words for a product planted in all 12 months.

## Requirements

### REQ-SHOP-PROD-001: Read the page of a product

**User Story:** As a shopper, I want to read the names, description, light and planting time of a product, so that I know whether it suits my garden before I add it to the basket.

#### Acceptance Criteria

1. WHEN a shopper opens the address of a product THEN THE shop SHALL show a page whose title is the product's name.
2. WHEN the product has a Latin name THEN THE shop SHALL show the Latin name in italics.
3. IF the product has no Latin name THEN THE shop SHALL show no Latin name.
4. WHEN the page of a product is shown THEN THE shop SHALL show the product's description text.
5. WHEN the product has a light value THEN THE shop SHALL show "Likes the sun", "Likes half shade" or "Likes shade" for it.
6. IF the product has no light value THEN THE shop SHALL show no light sentence.
7. WHEN the product has planting months THEN THE shop SHALL show "Time to plant or sow: <months>." with the months in words.
8. WHEN the product's list of planting months has 12 entries THEN THE shop SHALL show "All year" for the months.
9. WHEN the planting months form one run of consecutive months that does not cross the turn of the year THEN THE shop SHALL show the first and the last month joined by " to ", or the single month alone, for example "March to May" or "June".
10. WHEN the planting months cross the turn of the year THEN THE shop SHALL show the run as the first and the last month joined by " to ", for example "November to January".
11. WHEN the planting months form more than one run THEN THE shop SHALL separate the runs by ", ", for example "March to May, September to October".
12. IF the product has no planting month THEN THE shop SHALL show no planting sentence.

### REQ-SHOP-PROD-002: See the price and an offer

**User Story:** As a shopper, I want to see what the product costs today and, while an offer counts, the usual price and the last day, so that I know what I pay and for how long the offer lasts.

#### Acceptance Criteria

1. WHEN no offer counts today THEN THE shop SHALL show the usual price in euros with two decimals, for example "4.50 €".
2. WHEN the offer's last day is the date today in UTC or a later date THEN THE shop SHALL show the offer price as the price today.
3. WHEN the date today in UTC is after the offer's last day THEN THE shop SHALL show the usual price as the price today.
4. WHEN the price today is lower than the usual price THEN THE shop SHALL show the price today, then " instead of ", the usual price, and ", until " with the offer's last day.
5. WHEN the price today equals the usual price THEN THE shop SHALL show only one price.
6. WHEN an offer counts THEN THE shop SHALL show its last day as it is stored in the product data, for example "2027-03-31".

### REQ-SHOP-PROD-003: See the stock and the form to add to the basket

**User Story:** As a shopper, I want to see whether the product is in stock and, when it is, choose the pieces I want to add, so that I only try to buy what can be sent.

#### Acceptance Criteria

1. WHEN the product has 5 or more pieces in the hall THEN THE shop SHALL show "In stock" on its page.
2. WHEN the product has 1 to 4 pieces in the hall THEN THE shop SHALL show "Only a few left" on its page.
3. WHEN the product has 0 pieces in the hall THEN THE shop SHALL show "Sold out" on its page.
4. THE shop SHALL not show the number of pieces in the hall on the page of the product.
5. WHEN the product has at least 1 piece in the hall THEN THE shop SHALL show a form with the field **Pieces**, a whole number of at least 1 holding the value 1, and the button **Add to basket**.
6. WHEN the product has 0 pieces in the hall THEN THE shop SHALL show no **Add to basket** button and no **Pieces** field.
7. WHEN the product is bulky THEN THE shop SHALL show the sentence "Comes on a truck. The delivery takes about 3 weeks."
8. WHEN the product is not bulky THEN THE shop SHALL show no truck sentence.

### REQ-SHOP-PROD-004: Answers for an unknown product and a missing catalogue

**User Story:** As a shopper, I want a clear answer when the address of a product is wrong or when the shop cannot reach the catalogue, so that I know what happened and can return to the first page.

#### Acceptance Criteria

1. IF a shopper opens the address of a product that does not exist THEN THE shop SHALL answer with status 404 and show the page "Not found" with the message "We do not know this product." and the link "To the first page".
2. IF the catalogue service does not answer within 10 seconds THEN THE shop SHALL answer with status 503 and show the page "That did not work" with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute." and the link "To the first page".

## Rules

- REQ-SHOP-PROD-005: The page of a product is open to every visitor and changes nothing stored.
- REQ-SHOP-PROD-006: Whether an offer counts is decided by the date in UTC, and the last day itself counts.
- REQ-SHOP-PROD-007: Amounts on the page are shown in euros with two decimals.

## Not part of this

- Putting a product into the basket, which begins with the button **Add to basket** and belongs to [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).
- Counting and entering the pieces in the hall, which belongs to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- The list of products, its filters and its search, which have their own features.
- Comparing two products, which has its own feature.