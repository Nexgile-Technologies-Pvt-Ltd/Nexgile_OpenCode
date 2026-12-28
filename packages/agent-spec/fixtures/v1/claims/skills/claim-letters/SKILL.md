---
name: claim-letters
description: "How we answer a claim: tone, order of the letter and the day until which it has to be sent. Read it before you write to a customer who got damaged goods."
license: Apache-2.0
compatibility: The program needs Python 3.
metadata:
  author: service team
  version: "3"
allowed-tools: Read
---

# Letters for claims

1. Say sorry in the first sentence, and name the damaged part.
2. Say what happens next, in the words of [the table of answers](references/answers.csv).
3. Name the day until which the customer hears from us. This program says it:

   ```sh
   python scripts/answer_by.py 2027-01-04
   ```

The tone is that of [the examples](references/tone.md). The letter goes on our paper, `assets/paper.png`.
