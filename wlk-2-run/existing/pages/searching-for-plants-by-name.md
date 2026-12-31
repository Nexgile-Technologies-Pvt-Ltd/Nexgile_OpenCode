# Searching for plants by name

## Overview

A shopper types a common or Latin name into the field **Search**, which stands above the filters on the first page of the shop, and submits it with **Show**. The shop shows only the products whose name or Latin name contains the word: first those whose name or Latin name begins with it, then those that have it elsewhere, each group in the order of the names. The filters of Finding products narrow the result further. The description text of a product is not searched. No account is needed and a search changes nothing stored.

## Words

- **Search word**: the text in **Search**, with spaces at its ends removed, small and large letters treated as the same, and accents removed from the letters.
- **Name**: the common name stored on a product, for example "Yarrow".
- **Latin name**: the botanical name stored on a plant, seed or bulb, for example "Achillea millefolium"; tools and raised beds have none.
- **Begins with the word**: the name or Latin name starts with the search word.
- **Has the word**: the name or Latin name contains the search word at any place.

## Requirements

### REQ-SHOP-SRCH-001: Find products by name or Latin name

**User Story:** As a shopper, I want to type a name that I know of a plant, common or Latin, so that the shop shows the plant I mean even when I write the letters in another case or with an accent.

#### Acceptance Criteria

1. WHEN a shopper submits a search word that has 2 characters or more after trimming and ignoring case and accents in Search THEN THE shop SHALL show only the products whose name or Latin name contains it, compared after trimming and ignoring case and accents, with products whose name or Latin name begins with it first, each group sorted by name.
2. THE shop SHALL match the search word against the name and the Latin name of each product and not against the description text.
3. WHEN a shopper searches the same word in large and small letters THEN THE shop SHALL show the same products.
4. WHEN a shopper searches a word with an accent or the same word without it THEN THE shop SHALL show the same products.
5. WHEN the search word is at the beginning of a product's name or Latin name THEN THE shop SHALL show that product before the products that only contain the search word elsewhere.
6. WHEN several products begin with the search word THEN THE shop SHALL show them in ascending order of their names.
7. WHEN several products contain the search word but do not begin with it THEN THE shop SHALL show them in ascending order of their names.
8. WHEN a search word is submitted THEN THE shop SHALL keep the search word in the **Search** field and in the address of the page.
9. WHEN a shopper submits an empty **Search** field THEN THE shop SHALL show all products in the order of their names.
10. IF the search word has fewer than 2 characters after spaces at its ends are trimmed and accents are removed THEN THE shop SHALL show the message "Please type at least 2 letters." and show no products.

### REQ-SHOP-SRCH-002: Search together with filters and pages

**User Story:** As a shopper, I want the search to work together with the filters and the pages, so that I can narrow what I found the same way as the whole list.

#### Acceptance Criteria

1. WHEN a shopper uses a search word and one or more filters THEN THE shop SHALL show only the products that match both the search word and all the chosen filters.
2. WHEN the search word matches more than 12 products THEN THE shop SHALL show at most 12 cards on a page, with the links **More** and **Back** as on the whole list.
3. WHEN a search returns products THEN THE shop SHALL show how many products match and which page is shown, in the words "<number> found, page <page> of <pages>".
4. WHEN no product matches the search word and the filters THEN THE shop SHALL show the sentence "Nothing fits. Try fewer filters or another word."
5. WHEN a shopper follows **More** or **Back** after a search THEN THE shop SHALL keep the search word and the chosen filters in the link and show them in the form.
6. IF the catalogue service does not answer within 10 seconds THEN THE shop SHALL answer with status 503 and show the page "That did not work" with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute."

## Rules

- REQ-SHOP-SRCH-003: The search matches only the name and the Latin name stored on each product, in any case and without accents, and never the description text.
- REQ-SHOP-SRCH-004: A product whose name or Latin name begins with the search word comes before a product that only has the word elsewhere, and within each group products stand in the order of their names.
- REQ-SHOP-SRCH-005: Searching is open to every visitor and changes nothing stored.

## Not part of this

- The list, its filters and the cards, which belong to Finding products; the search field sits in the same form as the filters.
- The page of one product, Viewing product details.
- Keeping regional plant names beside the common and Latin names: the code has no such list.