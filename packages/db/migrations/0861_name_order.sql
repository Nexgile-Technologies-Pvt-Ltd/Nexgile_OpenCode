-- #2528: the order in which somebody looks for a name. "Step 2" stands before "Step 10", whatever is written in capitals, and "Ärger" beside "Arbeit". The order of the database
-- compares letter by letter, and so put "Step 10" first. The browser sorts by the same rule (`NAMES` of apps/web/src/specs/by-name.ts).
--
-- For `order by` and for where the next page of a list begins (`nameOrder` of apps/platform-api/src/text-search/name-order.ts). No index and no column uses it: an index would
-- have to be made again when the rules of a language change with a new version of the system. Two names that only differ in capitals are still two.
-- Expand only: one collation, which nothing of before knows.
create collation if not exists name_order (provider = icu, locale = 'en-u-kn-ks-level2');
