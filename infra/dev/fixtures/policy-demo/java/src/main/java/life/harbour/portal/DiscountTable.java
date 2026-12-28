package life.harbour.portal;

import java.math.BigDecimal;
import java.util.Map;

/** What somebody pays less who buys in the portal. */
public class DiscountTable {
    private static final Map<String, BigDecimal> BY_JOB = Map.of(
        "nurse", new BigDecimal("0.05"),
        "teacher", new BigDecimal("0.05"),
        "firefighter", new BigDecimal("0.00"),
        "diver", new BigDecimal("-0.40"));
    private static final BigDecimal ONLINE = new BigDecimal("0.02");
    private static final BigDecimal MOST = new BigDecimal("0.10");

    public BigDecimal discount(Customer customer, int contracts) {
        BigDecimal total = ONLINE.add(BY_JOB.getOrDefault(customer.getJob(), BigDecimal.ZERO));
        if (contracts > 1) {
            total = total.add(new BigDecimal("0.03"));
        }
        return total.min(MOST);
    }

    @Override
    public String toString() {
        return "DiscountTable" + BY_JOB.keySet();
    }
}
