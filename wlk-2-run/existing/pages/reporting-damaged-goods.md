# Reporting damaged goods

## Overview

A customer whose parcel arrived damaged reports the damaged pieces on the page of the shipped order: they enter how many pieces of each product are damaged, tick **It arrived damaged** and add a picture of the damage. The shop gives them a return number to write on the parcel. The seven days and the picture are counted from the day the parcel was sent; this is the only way a live plant comes back to the shop. A damaged return uses the same return form and piece checks as any other return ([Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds) and [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back)); what is special is the seven-day limit, the required picture and the rule for live plants. How much is refunded and how the money goes back stands on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund); what the parcel does to the stock on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall); the desk's view of the picture on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).

## Words

- **Damaged return**: a return whose customer ticked **It arrived damaged** and sent a picture of the damage. In the code: `isDamaged` with `picture` on the return.
- **Picture of the damage**: the image the customer attaches. The shop page turns the file into an address beginning `data:image/`; the Orders service refuses any other value for a damaged return. In the code: `picture`.
- **Shipment time**: the stored time at which the order was marked shipped (`shippedAt`), from which the seven days are counted.
- **Live plant**: a product of the category `plants`.

## Requirements

### REQ-RET-DAMG-001: Report damaged pieces within seven days with a picture

**User Story:** As a customer whose parcel arrived damaged, I want to report the damaged pieces with a picture within seven days, so that the shop takes them back and refunds them.

#### Acceptance Criteria

1. WHEN the page of a shipped order is shown THEN THE shop SHALL show in the return form the checkbox "It arrived damaged" and the file field "Picture of the damage" that accepts images.
2. WHEN the customer sends the return form with **It arrived damaged** ticked THEN THE shop SHALL ask the Orders service to announce a return with the damage flag true and the picture.
3. WHEN the customer sends the return form with **It arrived damaged** unticked THEN THE shop SHALL ask the Orders service to announce a return with the damage flag false.
4. WHEN the customer sends a picture file with the form THEN THE shop SHALL send it to the Orders service as an address of the form "data:<media type>;base64,<content>".
5. WHEN the customer sends an empty picture file with the form THEN THE shop SHALL send an empty text in the picture field.
6. WHEN the order was shipped 7 days ago or less, to the moment, and the customer sends a damaged return with a picture that begins with "data:image/" and with at least one line remaining after lines whose quantity is 0 or less are dropped, where every remaining line is for a product in the order and has a whole-number quantity no greater than the quantity of that product left to send back THEN THE Orders service SHALL accept it.
7. IF more than 7 days have passed since the order was shipped THEN THE Orders service SHALL refuse the damaged return with status 409 and the message "Please tell us about damage within 7 days.".
8. IF the customer sends a damaged return with no picture, an empty picture, or a picture whose type is not an image THEN THE Orders service SHALL refuse the return with status 400 and the message "Please add a picture of the damage.".
9. WHEN a damaged return is accepted THEN THE Orders service SHALL store the damage flag as true on the return.
10. WHEN a damaged return is accepted THEN THE Orders service SHALL store the picture's address on the return.

### REQ-RET-DAMG-002: Send back a live plant only when it arrived damaged

**User Story:** As a customer whose live plant arrived damaged, I want to send it back with a damaged return although live plants do not normally come back, so that I get my money back.

#### Acceptance Criteria

1. WHEN the customer announces a return without ticking **It arrived damaged** for a product of the category plants THEN THE Orders service SHALL refuse the return with status 409 and the message "We take plants back only when they arrived damaged.".
2. WHEN a customer announces a damaged return for a live plant within 7 days and with a picture THEN THE Orders service SHALL accept the line.
3. WHEN a damaged return names a live plant and other products THEN THE Orders service SHALL accept every chosen line.
4. WHEN a damaged return is accepted for a live plant THEN THE return line SHALL hold the ordered product's name, price and category with the quantity the customer chose.

## Rules

- REQ-RET-DAMG-003: THE seven days SHALL be counted from the stored shipment time (`shippedAt`) to the moment of the announcement, not from the day the parcel arrived.
- REQ-RET-DAMG-004: THE Orders service SHALL keep a damaged return's picture and damage flag unchanged when the return's status changes.

## Not part of this

- The return form, the customer's own order, the piece limits and the return number: [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds) and [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back).
- How much money goes back, the refund to the card and the full refund of a cancelled order that was charged: [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).
- Keeping damaged pieces out of the stock and not selling a live plant again: [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- The desk page that shows the picture of the damage and the press **The parcel is here**: [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).
- Claiming the cost back from Dapplepost: the handbook says the seven days and the picture are there for that, and no code does it.
- An opened bag of seeds and the note the customer must read before sending it: a decision on SHP-23 says so and no code does it.