/* Compares the monthly figure of each region with the average of the
   twelve months before; the board gets the result on the third working day. */
%let month = 202611;
%let limit = %sysevalf(0.15 * 100);
libname shop oracle user=loader password=Sommer_Regen_7 path=shopdb schema=shop;
libname dwh "/data/dwh" access=readonly;
filename targets "/data/in/region_targets.csv";

* the payments of the month, without those that were taken back;
data work.booked(drop=status);
  set shop.payments(where=(status = 'B' and amount > 0));
  length region $ 40;
  amount_eur = round(amount * coalesce(rate, 1), 0.01);
  if refunded = 1 then amount_eur = 0;
  else if region = '' then region = 'Unknown; see ticket';
  if amount_eur ne 0;
run;

proc sort data=work.booked out=work.sorted nodupkey;
  by region payment_id;
run;

proc means data=work.sorted nway noprint;
  class region;
  var amount_eur;
  output out=work.totals(drop=_type_ _freq_) sum=figure_eur;
run;

data work.compared;
  merge work.totals(in=now) work.region_targets(in=wanted);
  by region;
  if now;
  retain running 0;
  running + figure_eur;
  reached = figure_eur / max(target_eur, 1);
  if reached < 1 then do;
    mark = 'below';
    missing_eur = target_eur - figure_eur;
  end;
run;

proc sql;
  create table work.monthly_comparison as
    select c.region, c.figure_eur, avg(f.figure_eur) as average_eur
    from work.compared c
    left join dwh.monthly_figure f on f.region = c.region and f.figure_month < &month
    group by c.region, c.figure_eur;
quit;

%macro export_region(region=, folder=/data/out);
  %if %length(&region) = 0 %then %return;
  data work.one;
    set work.monthly_comparison;
    where region = "&region";
  run;
  proc export data=work.one outfile="&folder./&region..csv" dbms=csv replace;
  run;
%mend export_region;

%export_region(region=North)
%include "/programs/mail_result.sas";
