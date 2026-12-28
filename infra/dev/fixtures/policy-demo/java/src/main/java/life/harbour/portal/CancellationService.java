package life.harbour.portal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

/** Customers end their contract themselves, in the portal. */
public class CancellationService {
    private static final int DAYS_TO_THINK = 30;
    private static final int NOTICE_MONTHS = 3;

    private final ContractRepository contracts;
    private final MessageQueue queue;

    public CancellationService(ContractRepository contracts, MessageQueue queue) {
        this.contracts = contracts;
        this.queue = queue;
    }

    /** Within the first days everything is paid back. */
    public boolean mayWithdraw(Contract contract, LocalDate today) {
        long days = ChronoUnit.DAYS.between(contract.getPapersReceived(), today);
        return days <= DAYS_TO_THINK && !contract.hasClaim();
    }

    /** Later a contract ends three months after the notice, at the end of a month. */
    public LocalDate lastDay(LocalDate notice) {
        LocalDate day = notice.plusMonths(NOTICE_MONTHS);
        return day.withDayOfMonth(day.lengthOfMonth());
    }

    public BigDecimal payBack(Contract contract, LocalDate today) {
        if (mayWithdraw(contract, today)) {
            return contract.getPaidSoFar();
        }
        return contract.getSaved().subtract(contract.getLoan()).max(BigDecimal.ZERO);
    }

    public void cancel(String number, LocalDate today) {
        Contract contract = contracts.find(number);
        if (contract.isPledged()) {
            throw new RefusedException("The bank that holds this contract has to agree first.");
        }
        contract.setLastDay(mayWithdraw(contract, today) ? today : lastDay(today));
        contracts.save(contract);
        queue.send("contract.cancelled", number);
    }
}
