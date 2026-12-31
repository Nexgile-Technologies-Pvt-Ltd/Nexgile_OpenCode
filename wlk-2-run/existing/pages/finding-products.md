# Finding products

## Overview

A shopper opens the first page of the shop, **Plants and tools**, and sees everything the shop sells: twelve products on a page, in the order of their names. Four filters narrow the list by category, light, stock and planting month, and the chosen filters stay in the address of the page. Each product stands on a card that leads to its own page. Anyone may browse without an account. Searching by a word has its own feature, and putting products into the basket belongs to [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).

## Words

- **Product**: one thing the shop sells, in one of the categories Plants, Seeds, Bulbs, Tools and Raised beds.
- **Card**: one product as it stands in the list, with its name, its Latin name when it has one, its price and its stock words.
- **Offer**: a lower price with a last day; the card shows it while it counts.
- **In stock**, **Only a few left**, **Sold out**: the words for 5 or more pieces in the hall, for 1 to 4 pieces, and for 0 pieces.

## Requirements

### REQ-SHOP-001: Browse the products on pages

**User Story:** As a shopper, I want to see everything the shop sells on pages in the order of their names, so that I can look through the range and move from page to page.

#### Acceptance Criteria

1. WHEN a shopper opens the first page of the shop THEN THE shop SHALL show the products in ascending order of their names, unless a search word is given: then the products appear in the order the search returns them.
2. WHEN more than 12 products match THEN THE shop SHALL show at most 12 cards on one page.
3. WHEN a page of products is shown THEN THE shop SHALL show how many products match and which page is shown, in the words "<number> found, page <page> of <pages>", unless no products match: then THE shop SHALL show "Nothing fits. Try fewer filters or another word." instead; if the search or filter input is refused as invalid, THE shop SHALL show that same text together with the message saying why the input is invalid.
4. WHEN the page shown is not the last page THEN THE shop SHALL show the link **More** to the next page.
5. WHEN the page shown is not the first page THEN THE shop SHALL show the link **Back** to the page before.
6. IF the page asked for is above the last page THEN THE shop SHALL show the last page.
7. IF the page asked for is below 1 or is not a number THEN THE shop SHALL show the first page.
8. WHILE no product matches the list shown THEN THE shop SHALL show the sentence "Nothing fits. Try fewer filters or another word."
9. THE shop SHALL show the list and its pages to any visitor without signing in.
10. IF the catalogue service does not answer within 10 seconds THEN THE shop SHALL answer with status 503 and show the page "That did not work" with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute."

### REQ-SHOP-002: Narrow the list with filters

**User Story:** As a shopper, I want to narrow the list by category, light, stock and planting month and to keep the choices in the address of the page, so that I reach what fits and can send the same link to someone else.

#### Acceptance Criteria

1. WHEN a shopper chooses a value in **What** THEN THE shop SHALL show only the products of that category.
2. WHEN a shopper chooses Sun, Half shade or Shade in **Light** THEN THE shop SHALL show only the products with that light.
3. WHEN a shopper ticks **Only what is in stock** THEN THE shop SHALL show only the products with more than 0 pieces in the hall.
4. WHEN a shopper enters a month from 1 to 12 in **Planted or sown in month** THEN THE shop SHALL show only the products whose planting months include that month.
5. WHEN a shopper chooses more than one filter THEN THE shop SHALL show only the products that meet all the chosen filters at once.
6. WHEN a filter is left at All, is unticked, or its field is empty THEN THE shop SHALL not narrow the list by it.
7. WHEN a shopper submits the filters with **Show** THEN THE shop SHALL put the chosen values in the address of the page.
8. WHEN a shopper follows **More** or **Back** THEN THE shop SHALL keep the chosen filters in the link to the other page.
9. IF the address holds a value for **What** or **Light** that is not one of its choices THEN THE shop SHALL ignore that filter.
10. IF the address holds a month that is not a number or is 0 THEN THE shop SHALL ignore the month filter.
11. IF the address holds a month that is a number other than 1 to 12 THEN THE shop SHALL show no product, unless that number is 0: then the month does not narrow the list.

### REQ-SHOP-003: Read each product on its card

**User Story:** As a shopper, I want each product to show its name, Latin name, price and stock on a card that leads to its page, so that I can tell products apart and open the one I want.

#### Acceptance Criteria

1. WHEN the list shows a product THEN THE shop SHALL show a card with a link named with the product's name leading to the page of that product.
2. WHEN a product has a Latin name THEN THE shop SHALL show that Latin name in italics on the card.
3. IF a product has no Latin name THEN THE shop SHALL show no Latin name on its card.
4. THE shop SHALL show on every card the price today in euros with two decimals, for example "4.50 €".
5. WHEN the price today is lower than the usual price THEN THE shop SHALL show the price today, then " instead of " and the usual price on the card.
6. WHEN a product has 0 pieces in the hall THEN THE shop SHALL show "Sold out" on its card.
7. WHEN a product has 1 to 4 pieces in the hall THEN THE shop SHALL show "Only a few left" on its card.
8. WHEN a product has 5 or more pieces in the hall THEN THE shop SHALL show "In stock" on its card.

## Rules

- REQ-SHOP-004: The list is shown to every visitor, signed in or not, and looking at it stores nothing.
- REQ-SHOP-005: A page holds 12 products, and the count line uses the number of products that fit after the filters, before paging.
- REQ-SHOP-006: The address of the page holds the chosen filters, and the links **More** and **Back** carry the same filters to the other page.
- REQ-SHOP-007: Prices on the page are shown in euros with two decimals.

## Not part of this

- Searching by a word, which has its own feature; the search field sits above the filters on the same page.
- The page of one product, which has its own feature.
- Putting a product into the basket, which belongs to [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).
- Counting and entering the pieces in the hall, which belongs to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).