package test.acme.parcels;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

/** Parcels and where they go. */
public final class Parcels {
  private final Connection db;

  public Parcels(Connection db) {
    this.db = db;
  }

  public void setUp() throws SQLException {
    try (var statement = db.createStatement()) {
      statement.execute("CREATE TABLE parcels (code text PRIMARY KEY, town text NOT NULL, sent_at timestamptz)");
    }
  }

  public void add(String code, String town) throws SQLException {
    try (var statement = db.prepareStatement("INSERT INTO parcels (code, town) VALUES (?, ?)")) {
      statement.setString(1, code);
      statement.setString(2, town);
      statement.executeUpdate();
    }
  }

  /** Says whether the parcel was sent now: false when it is unknown or on its way already. */
  public boolean send(String code) throws SQLException {
    try (var statement = db.prepareStatement("UPDATE parcels SET sent_at = now() WHERE code = ? AND sent_at IS NULL")) {
      statement.setString(1, code);
      return statement.executeUpdate() == 1;
    }
  }

  /** The codes that wait to be sent to a town, however it is spelled. */
  public List<String> waitingFor(String town) throws SQLException {
    try (var statement = db.prepareStatement("SELECT code FROM parcels WHERE lower(town) = lower(?) AND sent_at IS NULL ORDER BY code")) {
      statement.setString(1, town);
      var codes = new ArrayList<String>();
      try (var rows = statement.executeQuery()) {
        while (rows.next()) codes.add(rows.getString(1));
      }
      return codes;
    }
  }
}
