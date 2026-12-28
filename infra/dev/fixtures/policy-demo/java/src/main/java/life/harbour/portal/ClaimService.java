package life.harbour.portal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class ClaimService {
    private final Database database;
    private final Clock clock;

    public ClaimService(Database database, Clock clock) {
        this.database = database;
        this.clock = clock;
    }

    public String report(Map<String, String> form) {
        List<String> missing = missingPapers(form);
        String number = nextNumber();
        database.insert("claim", number, form, missing.isEmpty() ? "COMPLETE" : "WAITING");
        return number;
    }

    /** What the family has to send before anybody decides. */
    List<String> missingPapers(Map<String, String> form) {
        List<String> missing = new ArrayList<>();
        if (!form.containsKey("deathCertificate")) missing.add("death certificate");
        if (!form.containsKey("policy")) missing.add("policy or a statement that it is lost");
        if ("abroad".equals(form.get("place")) && !form.containsKey("translation")) missing.add("certified translation");
        if ("accident".equals(form.get("cause")) && !form.containsKey("policeReport")) missing.add("police report");
        return missing;
    }

    /** An accident pays double when it happened before the age of 70, and not at work. */
    int timesTheSum(Map<String, String> form, int age) {
        boolean accident = "accident".equals(form.get("cause"));
        return accident && age < 70 && !"work".equals(form.get("place")) ? 2 : 1;
    }

    private String nextNumber() {
        long n = database.nextValue("claim_number");
        return String.format("C%08d", n);
    }

    LocalDate decisionDue(LocalDate complete) {
        return complete.plusDays(21);
    }
}
