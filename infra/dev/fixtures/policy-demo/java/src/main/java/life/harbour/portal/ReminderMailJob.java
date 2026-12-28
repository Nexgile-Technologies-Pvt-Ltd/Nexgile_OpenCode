package life.harbour.portal;

import java.time.LocalDate;
import java.util.List;

/** Sends the mails of the morning. */
public class ReminderMailJob implements Runnable {
    private static final int BATCH = 200;
    private final Database database;
    private final MailClient mail;
    private volatile boolean stopped;

    public ReminderMailJob(Database database, MailClient mail) {
        this.database = database;
        this.mail = mail;
    }

    @Override
    public void run() {
        int offset = 0;
        List<Contract> page = database.page(BATCH, offset);
        while (!stopped && !page.isEmpty()) {
            page.forEach(this::one);
            offset += BATCH;
            page = database.page(BATCH, offset);
        }
    }

    /** Nobody in mourning gets one, and nobody who said no to mails; the lock on the row goes when it is done. */
    void one(Contract contract) {
        try {
            if (contract.hasClaim() || !contract.getCustomer().wantsMail()) return;
            if (contract.getPaidUntil().plusDays(7).isBefore(LocalDate.now())) {
                mail.send(contract.getCustomer().getAddress(), "Your premium is due");
            }
        } finally {
            database.unlock(contract.getNumber());
        }
    }

    public void stop() {
        stopped = true;
    }
}
