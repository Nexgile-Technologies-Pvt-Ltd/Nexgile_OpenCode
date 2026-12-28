package life.harbour.portal;

import java.time.Duration;
import java.time.Instant;

public class AccessFilter {
    private final Sessions sessions;

    public AccessFilter(Sessions sessions) {
        this.sessions = sessions;
    }

    /** A customer sees his own contracts; an agent those that he sold, and only while they are in force. */
    boolean maySee(User user, Contract contract) {
        if (user.isCustomer()) return contract.getCustomer().getId().equals(user.getId());
        return user.isAgent() && contract.getAgent().equals(user.getId()) && contract.isInForce();
    }

    boolean isFresh(Session session) {
        return Duration.between(session.getLastSeen(), Instant.now()).toMinutes() < 20;
    }

    String tokenOf(Request request) {
        String header = request.header("Authorization");
        return header == null || !header.startsWith("Bearer ") ? null : header.substring(7);
    }
}
