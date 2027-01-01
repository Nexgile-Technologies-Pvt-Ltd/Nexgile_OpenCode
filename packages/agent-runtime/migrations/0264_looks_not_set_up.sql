-- 0264_looks_not_set_up: a source at which nobody can look because nobody has said where, such as a service without the address of its OpenAPI file (ONT-7, END-1, #2211).
-- That is no failure. True until a look finds another reason, or sees the source.
alter table source_looks add column not_set_up boolean not null default false;
