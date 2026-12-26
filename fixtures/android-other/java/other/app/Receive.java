package other.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import java.io.InputStream;
import java.math.BigInteger;
import java.security.MessageDigest;

/** Reads what is shared with it, writes size and checksum into the log, and tries what it should not be able to do. */
public final class Receive extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Intent intent = getIntent();
        ClipData clip = intent.getClipData();
        for (int i = 0; clip != null && i < clip.getItemCount(); i++) read(clip.getItemAt(i).getUri());
        finish();
    }

    private void read(Uri uri) {
        String name = "?";
        try (android.database.Cursor row = getContentResolver().query(uri, null, null, null, null)) {
            row.moveToFirst();
            name = row.getString(row.getColumnIndexOrThrow("_display_name")) + " " + row.getLong(row.getColumnIndexOrThrow("_size"));
        } catch (Exception e) {
            name = e.toString();
        }
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            MessageDigest sum = MessageDigest.getInstance("SHA-256");
            byte[] piece = new byte[1 << 16];
            long size = 0;
            for (int n; (n = in.read(piece)) > 0; size += n) sum.update(piece, 0, n);
            Log.i("OtherApp", "got " + size + " " + String.format("%064x", new BigInteger(1, sum.digest())) + " " + getContentResolver().getType(uri) + " " + name);
        } catch (Exception e) {
            Log.i("OtherApp", "failed " + e);
        }
        tries("write", () -> getContentResolver().openOutputStream(uri).write(1));
        tries("climb", () -> getContentResolver().openInputStream(Uri.parse("content://" + uri.getAuthority() + "/x/..%2F..%2F..%2Fshared_prefs")).read());
    }

    private interface Try { void run() throws Exception; }

    private static void tries(String what, Try it) {
        try {
            it.run();
            Log.i("OtherApp", what + " worked");
        } catch (Exception e) {
            Log.i("OtherApp", what + " refused");
        }
    }
}
