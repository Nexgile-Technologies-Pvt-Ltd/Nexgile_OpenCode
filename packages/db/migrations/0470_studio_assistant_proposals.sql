-- CNX-12 (#2020): what Studio's assistant proposes for a sentence that needs a system which the project does not have. `proposals` is the card
-- under an answer: for each sentence of the person, what of the catalogue of ready connections or of the business map could do it. Expand only.
alter table studio_chat_messages add column proposals jsonb check (jsonb_typeof(proposals) = 'array');
