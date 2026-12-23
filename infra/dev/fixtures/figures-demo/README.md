# The monthly figure

A made-up freight company computes one figure each month, in five places:

- `etl/LoadMonthlyFigures.dtsx`: the load package that fills `dwh.MonthlyFigure` at night.
- `sql/monthly_figure.sql`: the table and the view that the reports use.
- `reports/MonthlyFigures.rdl`: the report for the regional managers.
- `sas/monthly_figures.sas`: the comparison with the twelve months before.
- `notebooks/monthly_forecast.ipynb`: the forecast of the next month.

Nothing here belongs to a real company or person, and every password is invented.
