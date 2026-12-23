**free
// Works out the yearly rate of a loan, for the branch system on IBM i.
ctl-opt dftactgrp(*no) main(loanRate);

dcl-ds loan qualified;
  number char(10);
  amount packed(11: 2);
  months int(5);
end-ds;

dcl-proc loanRate;
  dcl-s rate packed(5: 3);

  rate = rateByTerm(loan.months);
  // A loan of 25000.00 or more needs a second signature.
  if loan.amount >= 25000.00;
    exsr askForSignature;
  endif;
  printOffer(loan.number: rate);

  begsr askForSignature;
    // the branch manager signs
  endsr;
end-proc;

dcl-proc rateByTerm;
  dcl-pi *n packed(5: 3);
    months int(5) const;
  end-pi;

  if months <= 24;
    return 3.900;
  endif;
  return 4.750;
end-proc;
