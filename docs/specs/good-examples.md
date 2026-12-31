# Good examples

One good example for each of the ten words of Specs, and why it is good. The examples are about a made-up shop. The words
themselves are explained in Getting started, "The ten words".

## A requirement page

**Saved basket**

- Customers find their basket again on every device where they sign in.
- **1. The basket survives sign-in.** As a customer, I want to keep my basket when I change the device, so that I need not search
  again.
- **2. Prices are checked again.** As a customer, I want to see the price that I will pay, so that nothing surprises me at the
  end.

Why it is good: people would say "saved basket" to each other, so it is one page. It says what customers get and why, and not
which table or which screen is behind it. "Basket on the phone" and "Basket on the computer" are not two pages.

The page of a feature says what it does. A change says what will be different: "Keep the basket for 90 days, not for 30" is a
change of this page.

## A criterion

**1.2** When there is an older saved basket, the shop adds its items to the new one.

Why it is good: it is one sentence, and two people who try it come to the same answer, yes or no. "The basket works well" is no
criterion, because nobody can check it. "The items are merged by a nightly job" says how it is built, which belongs into the
design. What happens when something goes wrong is a criterion of its own: "When the same item is in both baskets, the shop
keeps the higher number."

## A design

**Basket service**

- **What it does:** keeps the basket of each customer, and adds an older one when somebody signs in.
- **Its data:** one basket for each customer, with items, numbers and the time of the last change.
- **Who asks it:** the shop's pages and the checkout. It asks the price list, each time a basket is opened.
- **When the price list does not answer:** the last known price is shown, with a note.

Why it is good: several requirement pages need the basket, so it has a design of its own. It names the parts, their data and
who talks to whom, and what happens when one of them is away. For the requirement it links to the page "Saved basket" and does
not write it down again.

## A work item

**Add the items of the older basket at sign-in**

- Purpose: customers who begin on the phone and go on at the computer lose nothing.
- Done when: the items of both baskets are in the new one.
- Done when: an item that is in both is there once, with the higher number.
- Done when: a sign-in without an older basket changes nothing.

Why it is good: one person builds it in two or three days, and the three lines say when it is finished. "Build the basket" is
too large: it is an epic, with this item and others under it.

## A phase

**Basket on every device**, 4 May to 29 May. 9 work items.

Why it is good: the name says what is true at the end, and there is a day on which the team looks at it. "Backend" is no phase,
because it never ends. A label does that.

## A test

**An item that is in both baskets is there once** (checks criterion 1.3)

1. Put two pens into the basket on the phone, without signing in. The basket shows 2.
2. Sign in on a computer where the saved basket has five pens. The basket opens.
3. Look at the pens. There is one line, with the number 5.

Why it is good: somebody who does not know the shop can do it, and each step says what should happen. It tests one thing. When it
fails, everybody knows which criterion is not true.

## A feedback theme

**The basket is empty after changing the device.** 14 people, 3 in the last week.

- "I filled my basket on the train, and at home it was gone."
- "Why do I have to search for everything twice?"

Why it is good: the name is the problem, in words that customers would use. "Add a button to send me the basket by email" is no
theme. It is one idea against this problem, and it belongs into the same theme.

## Knowledge

**Price list 2027.pdf**, and the note **What the returns team told us on 3 March**.

Why it is good: the agent and your colleagues find the answer to "What does it cost to send a pen back?" there, with the place in
the document. The price list of 2026 was replaced, not kept beside the new one, so nobody gets the old price. Passwords do not
belong here, because everybody in the project can read it.

## An automation

**Every Monday at 8: compare the designs with the code**

- What starts it: the time.
- What it does: it reads the designs and the code that changed in the last week, and lists what does not match.
- What comes out: suggestions. A person says yes or no to each one.

Why it is good: somebody did this by hand every week. It comes on a day when people have time to read it, and it changes nothing by
itself.

## A skill

**How we write criteria**

- One sentence for each criterion. Begin with "When".
- Write "the shop", never "the system".
- Money always with the currency: 12.50 EUR.

Why it is good: these are rules of the team that the agent cannot know, and somebody told them to it more than once. That a parcel
costs 4.90 EUR is no skill. It is a fact, and it belongs into the knowledge.
