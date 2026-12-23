create table dwh.MonthlyFigure (
  Region nvarchar(40) not null,
  FigureMonth char(7) not null,
  FigureEur decimal(14, 2) not null,
  constraint PK_MonthlyFigure primary key (Region, FigureMonth)
);
go

-- the figure without tax, and only for months that are closed
create view dwh.v_MonthlyFigure as
select f.Region, f.FigureMonth, f.FigureEur, round(f.FigureEur / 1.19, 2) as NetEur
from dwh.MonthlyFigure f
join dwh.ClosedMonth c on c.FigureMonth = f.FigureMonth;
go
