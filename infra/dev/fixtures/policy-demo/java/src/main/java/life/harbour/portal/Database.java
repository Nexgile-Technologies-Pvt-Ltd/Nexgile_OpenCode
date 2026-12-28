package life.harbour.portal;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayDeque;
import java.util.Deque;

public class Database {
    private static final int MOST_CONNECTIONS = 10;
    private final Deque<Connection> free = new ArrayDeque<>();
    private final Driver driver;
    private int open;

    public Database(Driver driver) {
        this.driver = driver;
    }

    synchronized Connection take() throws SQLException {
        if (!free.isEmpty()) return free.pop();
        if (open >= MOST_CONNECTIONS) throw new SQLException("no connection is free");
        open++;
        return driver.connect();
    }

    synchronized void giveBack(Connection connection) {
        free.push(connection);
    }

    public long nextValue(String sequence) {
        return withRetry(() -> {
            Connection connection = take();
            try (PreparedStatement statement = connection.prepareStatement("select nextval(?)")) {
                statement.setString(1, sequence);
                ResultSet rows = statement.executeQuery();
                rows.next();
                return rows.getLong(1);
            } finally {
                giveBack(connection);
            }
        });
    }

    /** Three tries, each after twice the time. */
    <T> T withRetry(Work<T> work) {
        long wait = 100;
        for (int tries = 1; ; tries++) {
            try {
                return work.run();
            } catch (SQLException failed) {
                if (tries == 3) throw new IllegalStateException(failed);
                pause(wait);
                wait *= 2;
            }
        }
    }

    private void pause(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
