-- BTN-1 (#1926): a key that can only send feedback, and what a message from a customer's own application brings along
-- (apps/platform-api/src/feedback/senders.ts, send.ts, docs/specs/feedback.md#from-your-own-application).
--
-- feedback_senders: the places a project's feedback button stands in (a shop, a phone app, a staging copy). `public_key`
-- (`nfb_…`) stands in the page's source, so it is no secret: it sends feedback to this project and does nothing else.
-- Its first 16 bytes are the organisation's id, so a key is looked up inside its own organisation only; 24 random bytes
-- follow. Changing the key replaces it, and the old one ends at once. `addresses`: the origins a browser may send from
-- (`https://shop.example`, `https://*.shop.example` for one level), at most 10. `secret_encrypted`: the second, secret key
-- with which the customer's own server signs messages of applications that are no web pages; encrypted with the
-- organisation's key (label `feedback-sender`), shown once when it is made. `last_heard_at` and `last_heard_from`: when the
-- last message came and from which origin (`signed` for a signed one), never an IP address.
--
-- feedback_items: `sender_id` and `kind` (problem, wish, praise), `errors` (at most 5 `{ message, place }` of the
-- application, with credentials taken out), `times` and `last_at` (the same words again within a minute are the same item:
-- how often they came, and when last; `last_at` is null while they came once), `message_ids` (the sender's own ids of the
-- messages in it, so that a message sent again after a lost answer is no second one). The source `application` is new.
--
-- feedback_attachments: a file of such a message is announced with the message and comes through a one-time address:
-- `upload_token_hash` is the SHA-256 of the address's token (gone once it was used), `upload_until` when the address ends, an
-- hour later. The row without a file stays with its item and says that a picture was sent along and did not arrive.
-- `sha256` is known only once the bytes are here.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. A sender goes with its project; its messages stay when it is
-- deleted. Expand only: a new table, nullable columns and columns with a default, wider checks. The indexes of
-- feedback_items and feedback_attachments are built concurrently in 0437.

create table feedback_senders (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  public_key text not null check (public_key ~ '^nfb_[A-Za-z0-9_-]{54}$'),
  key_made_at timestamptz not null default now(),
  addresses text[] not null default '{}' check (cardinality(addresses) <= 10 and octet_length(addresses::text) <= 4096),
  enabled boolean not null default true,
  secret_encrypted bytea check (octet_length(secret_encrypted) <= 512),
  secret_made_at timestamptz,
  last_heard_at timestamptz,
  last_heard_from text check (char_length(last_heard_from) between 1 and 300),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, public_key),
  check ((secret_encrypted is null) = (secret_made_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A project's senders; two of one project never have the same name (in any case).
create unique index feedback_senders_name_key on feedback_senders (org_id, project_id, lower(name));
create index feedback_senders_created_by_idx on feedback_senders (created_by) where created_by is not null;
alter table feedback_senders enable row level security;
alter table feedback_senders force row level security;
create policy org_isolation on feedback_senders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_senders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_senders as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_senders as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table feedback_items
  add column sender_id uuid,
  add column kind text constraint feedback_items_kind_check check (kind in ('problem', 'wish', 'praise')),
  add column errors jsonb constraint feedback_items_errors_check
    check (jsonb_typeof(errors) = 'array' and jsonb_array_length(errors) between 1 and 5 and octet_length(errors::text) <= 65536),
  add column times integer not null default 1 constraint feedback_items_times_check check (times >= 1),
  add column last_at timestamptz,
  add column message_ids text[] constraint feedback_items_message_ids_check check (cardinality(message_ids) between 1 and 50);
alter table feedback_items drop constraint feedback_items_source_check;
alter table feedback_items add constraint feedback_items_source_check check (source in ('web_form', 'api', 'mcp', 'member', 'application')) not valid;
alter table feedback_items validate constraint feedback_items_source_check;
alter table feedback_items add constraint feedback_items_sender_fkey
  foreign key (org_id, sender_id) references feedback_senders (org_id, id) on delete set null (sender_id) not valid;
alter table feedback_items validate constraint feedback_items_sender_fkey;

alter table feedback_attachments
  add column upload_token_hash text constraint feedback_attachments_upload_token_check check (upload_token_hash ~ '^[0-9a-f]{64}$'),
  add column upload_until timestamptz;
alter table feedback_attachments alter column sha256 drop not null;
alter table feedback_attachments add constraint feedback_attachments_sha256_known
  check (sha256 is not null or (upload_until is not null and status <> 'ready')) not valid;
alter table feedback_attachments validate constraint feedback_attachments_sha256_known;
