package test.notes;

import android.app.Activity;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.Log;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.ListView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/** The three screens of the app: signing in, the notes, and one of them. */
public class MainActivity extends Activity {
    private static final String EMAIL = "mia@notes.test";
    private static final String PASSWORD = "notes-2026";

    private String screen = "sign-in";
    private String message = "";
    private String title = "";

    @Override
    protected void onCreate(Bundle kept) {
        super.onCreate(kept);
        if (kept != null) {
            screen = kept.getString("screen", screen);
            message = kept.getString("message", "");
            title = kept.getString("title", "");
        }
        Log.i("Notes", "opened on " + screen);
        show();
    }

    @Override
    protected void onSaveInstanceState(Bundle kept) {
        super.onSaveInstanceState(kept);
        kept.putString("screen", screen);
        kept.putString("message", message);
        kept.putString("title", title);
    }

    @Override
    public void onBackPressed() {
        if (screen.equals("edit")) go("list", "");
        else super.onBackPressed();
    }

    private void go(String next, String said) {
        screen = next;
        message = said;
        show();
    }

    private void show() {
        switch (screen) {
            case "list" -> showNotes();
            case "edit" -> showNote();
            default -> showSignIn();
        }
        TextView line = findViewById(R.id.message);
        if (line != null) line.setText(message);
    }

    private void showSignIn() {
        setContentView(R.layout.sign_in);
        findViewById(R.id.sign_in).setOnClickListener(button -> {
            boolean isRight = textOf(R.id.email).trim().equals(EMAIL) && textOf(R.id.password).equals(PASSWORD);
            if (isRight) go("list", "");
            else ((TextView) findViewById(R.id.message)).setText(R.string.wrong);
        });
    }

    private void showNotes() {
        setContentView(R.layout.list);
        ArrayAdapter<String> rows = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, notes());
        ListView list = findViewById(R.id.notes);
        list.setAdapter(rows);
        list.setOnItemClickListener((parent, row, position, id) -> {
            title = rows.getItem(position);
            go("edit", "");
        });
        findViewById(R.id.add).setOnClickListener(button -> {
            title = "";
            go("edit", "");
        });
        ((EditText) findViewById(R.id.search)).addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence text, int start, int count, int after) {}

            @Override
            public void onTextChanged(CharSequence text, int start, int before, int count) {}

            @Override
            public void afterTextChanged(Editable text) {
                String wanted = text.toString().toLowerCase(Locale.ROOT);
                List<String> found = notes();
                found.removeIf(note -> !note.toLowerCase(Locale.ROOT).contains(wanted));
                rows.clear();
                rows.addAll(found);
            }
        });
    }

    private void showNote() {
        setContentView(R.layout.edit);
        ((EditText) findViewById(R.id.title)).setText(title);
        findViewById(R.id.close).setOnClickListener(button -> go("list", ""));
        findViewById(R.id.save).setOnClickListener(button -> {
            List<String> notes = notes();
            String written = textOf(R.id.title).trim();
            if (!written.isEmpty() && !notes.contains(written)) {
                notes.add(0, written);
                // On the disk before it says so
                kept().edit().putString("notes", String.join("\n", notes)).commit();
            }
            go("list", getString(hasNetwork() ? R.string.saved : R.string.offline));
        });
    }

    private String textOf(int field) {
        return ((EditText) findViewById(field)).getText().toString();
    }

    private SharedPreferences kept() {
        return getSharedPreferences("notes", MODE_PRIVATE);
    }

    private List<String> notes() {
        String written = kept().getString("notes", null);
        return new ArrayList<>(Arrays.asList(written == null ? getResources().getStringArray(R.array.first_notes) : written.split("\n")));
    }

    private boolean hasNetwork() {
        return getSystemService(ConnectivityManager.class).getActiveNetwork() != null;
    }
}
