package test.acme.parcels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class ParcelsTest {
  @Container
  private static final PostgreSQLContainer DATABASE = new PostgreSQLContainer("postgres:17-alpine");

  private static Connection db;
  private static Parcels parcels;

  @BeforeAll
  static void connect() throws SQLException {
    db = DriverManager.getConnection(DATABASE.getJdbcUrl(), DATABASE.getUsername(), DATABASE.getPassword());
    parcels = new Parcels(db);
    parcels.setUp();
  }

  @AfterAll
  static void disconnect() throws SQLException {
    if (db != null) db.close();
  }

  @Test
  void aParcelWaitsUntilItIsSentAndIsSentOnce() throws SQLException {
    parcels.add("A-1", "Lund");
    parcels.add("A-2", "LUND");
    assertEquals(List.of("A-1", "A-2"), parcels.waitingFor("lund"));
    assertTrue(parcels.send("A-1"));
    assertFalse(parcels.send("A-1"));
    assertEquals(List.of("A-2"), parcels.waitingFor("Lund"));
  }

  @Test
  void twoParcelsNeverHaveTheSameCode() throws SQLException {
    parcels.add("B-1", "Porto");
    var refused = assertThrows(SQLException.class, () -> parcels.add("B-1", "Oslo"));
    assertEquals("23505", refused.getSQLState());
  }
}
