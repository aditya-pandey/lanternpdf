package other.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.SystemClock;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Gives files the way other apps do: from the cloud without a size, without a name, with a wrong type, or not at all. The files come from the test, through `run-as`. */
public final class Odd extends ContentProvider {
    private static final String LONG = new String(new char[400]).replace('\0', 'x');

    private File file(Uri uri) {
        String what = uri.getLastPathSegment();
        String end = what.contains(".") ? what.substring(what.lastIndexOf('.')) : ".pdf";
        return new File(getContext().getFilesDir(), "sample" + end);
    }

    @Override
    public String getType(Uri uri) {
        String what = uri.getLastPathSegment();
        if (what.startsWith("octet")) return "application/octet-stream";
        if (what.startsWith("typeless")) return null;
        if (what.startsWith("rude")) throw new IllegalStateException("no type for you");
        return what.endsWith(".heic") ? "image/heic" : what.endsWith(".jpg") ? "image/jpeg" : "application/pdf";
    }

    @Override
    public Cursor query(Uri uri, String[] columns, String where, String[] with, String order) {
        String what = uri.getLastPathSegment();
        if (what.startsWith("rude")) throw new IllegalStateException("no name for you");
        // As a cloud app without a network: it neither answers nor gives up.
        if (what.startsWith("never")) SystemClock.sleep(90_000);
        if (what.startsWith("nameless")) return null;
        MatrixCursor rows = new MatrixCursor(new String[] {"_display_name"});
        rows.addRow(new Object[] {what.startsWith("climb") ? "../../shared_prefs/evil\u202Efdp.exe" : what.startsWith("long") ? LONG + ".pdf" : what.startsWith("octet") ? "Rechnung 2026.PDF" : what});
        return rows;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        String what = uri.getLastPathSegment();
        if (what.startsWith("gone")) throw new FileNotFoundException("deleted meanwhile");
        if (!what.startsWith("pipe") && !what.startsWith("broken") && !what.startsWith("slow") && !what.startsWith("dies")) return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
        try {
            ParcelFileDescriptor[] ends = ParcelFileDescriptor.createReliablePipe();
            new Thread(() -> {
                try (InputStream in = new FileInputStream(file(uri)); OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(ends[1])) {
                    byte[] piece = new byte[what.startsWith("broken") || what.startsWith("dies") ? 512 : 4096];
                    long sent = 0;
                    for (int n; (n = in.read(piece)) > 0; sent += n) {
                        if (what.startsWith("broken") && sent > 1000) {
                            ends[1].closeWithError("the network is gone");
                            return;
                        }
                        if (what.startsWith("slow") && sent == 0) Thread.sleep(3000);
                        out.write(piece, 0, n);
                        if (what.startsWith("dies")) {
                            Thread.sleep(800);
                            Process.killProcess(Process.myPid());
                        }
                    }
                } catch (IOException | InterruptedException e) {
                    // The reader went away.
                }
            }).start();
            return ends[0];
        } catch (IOException e) {
            throw new FileNotFoundException(e.toString());
        }
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String where, String[] with) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String where, String[] with) {
        return 0;
    }
}
