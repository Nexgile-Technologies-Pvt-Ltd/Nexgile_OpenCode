package shop.stock;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;

/** Pieces in the warehouse, in a table stock(tenant, sku, pieces). */
public final class Warehouse {
  private final DataSource source;

  public Warehouse(DataSource source) {
    this.source = source;
  }

  /** Articles of this tenant that begin with {@code prefix}; it comes from the search field of the page. */
  public List<String> find(String tenant, String prefix) throws SQLException {
    try (Connection db = source.getConnection();
        PreparedStatement ask = db.prepareStatement("select sku from stock where tenant = ? and starts_with(sku, ?) order by sku limit 100")) {
      ask.setString(1, tenant);
      ask.setString(2, prefix);
      try (ResultSet rows = ask.executeQuery()) {
        List<String> found = new ArrayList<>();
        while (rows.next()) found.add(rows.getString(1));
        return found;
      }
    }
  }

  /** Takes pieces out, or answers false when fewer are there. Two who ask at the same moment never take the same piece. */
  public boolean take(String tenant, String sku, int pieces) throws SQLException {
    if (pieces <= 0) throw new IllegalArgumentException("pieces");
    try (Connection db = source.getConnection();
        PreparedStatement change = db.prepareStatement("update stock set pieces = pieces - ? where tenant = ? and sku = ? and pieces >= ?")) {
      change.setInt(1, pieces);
      change.setString(2, tenant);
      change.setString(3, sku);
      change.setInt(4, pieces);
      return change.executeUpdate() == 1;
    }
  }

  /** Moves pieces between two articles: both change, or none. */
  public boolean move(String tenant, String from, String to, int pieces) throws SQLException {
    if (pieces <= 0) throw new IllegalArgumentException("pieces");
    try (Connection db = source.getConnection()) {
      db.setAutoCommit(false);
      try (PreparedStatement out = db.prepareStatement("update stock set pieces = pieces - ? where tenant = ? and sku = ? and pieces >= ?");
          PreparedStatement in = db.prepareStatement("update stock set pieces = pieces + ? where tenant = ? and sku = ?")) {
        out.setInt(1, pieces);
        out.setString(2, tenant);
        out.setString(3, from);
        out.setInt(4, pieces);
        in.setInt(1, pieces);
        in.setString(2, tenant);
        in.setString(3, to);
        boolean moved = out.executeUpdate() == 1 && in.executeUpdate() == 1;
        if (moved) db.commit();
        else db.rollback();
        return moved;
      } catch (SQLException error) {
        db.rollback();
        throw error;
      } finally {
        db.setAutoCommit(true);
      }
    }
  }
}
