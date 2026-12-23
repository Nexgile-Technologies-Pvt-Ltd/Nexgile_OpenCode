create table KUNDE (
  KUNDNR   number(8)     primary key,
  NAME     varchar2(100) not null,
  PLZ      varchar2(10)  not null,
  SPKZ     char(1)       default 'N' not null
);

create table BESTELLUNG (
  BESTNR       number(10)   primary key,
  KUNDNR       number(8)    not null references KUNDE,
  BESTELLWERT  number(9, 2) not null,
  ZUSCHLAG     number(5, 2)
);
