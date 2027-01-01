create table suppliers (id bigserial primary key, name text not null, mail text not null);
create table articles (id bigserial primary key, code text not null unique, name text not null, hall int not null, least_pieces int not null default 0, supplier_id bigint not null references suppliers (id));
create index articles_hall_code on articles (hall, code);
create table movements (id bigserial primary key, article_id bigint not null references articles (id), pieces int not null, moved_at timestamptz not null default now(), scanner text not null);
create index movements_article on movements (article_id);
create index movements_moved_at on movements (moved_at);
