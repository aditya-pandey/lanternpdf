package other.app;

import android.database.Cursor;
import android.database.MatrixCursor;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.SystemClock;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import android.provider.DocumentsProvider;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** A place for files, as a cloud app offers one. It is as slow as the net can be. With `files/slower` it takes much longer, with `files/dies` it stops, and with `files/never` it does not answer. */
public final class Cloud extends DocumentsProvider {
    private static final String[] ROOT = {Root.COLUMN_ROOT_ID, Root.COLUMN_TITLE, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_FLAGS, Root.COLUMN_ICON, Root.COLUMN_MIME_TYPES};
    private static final String[] DOCUMENT = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED};

    private boolean told(String what) {
        return new File(getContext().getFilesDir(), what).exists();
    }

    private File file(String id) {
        File folder = new File(getContext().getFilesDir(), "cloud");
        folder.mkdirs();
        return id.equals("top") ? folder : new File(folder, id);
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor queryRoots(String[] columns) {
        MatrixCursor rows = new MatrixCursor(ROOT);
        rows.addRow(new Object[] {"cloud", "Slow cloud", "top", Root.FLAG_SUPPORTS_CREATE | Root.FLAG_SUPPORTS_IS_CHILD, android.R.drawable.ic_menu_upload, "*/*"});
        return rows;
    }

    private void add(MatrixCursor rows, String id) {
        File file = file(id);
        boolean top = id.equals("top");
        rows.addRow(new Object[] {id, top ? "Slow cloud" : id, top ? Document.MIME_TYPE_DIR : "application/pdf",
            top ? Document.FLAG_DIR_SUPPORTS_CREATE : Document.FLAG_SUPPORTS_WRITE | Document.FLAG_SUPPORTS_DELETE, top ? null : file.length(), file.lastModified()});
    }

    @Override
    public Cursor queryDocument(String id, String[] columns) throws FileNotFoundException {
        if (!file(id).exists()) throw new FileNotFoundException(id);
        MatrixCursor rows = new MatrixCursor(DOCUMENT);
        add(rows, id);
        return rows;
    }

    @Override
    public Cursor queryChildDocuments(String id, String[] columns, String order) {
        MatrixCursor rows = new MatrixCursor(DOCUMENT);
        for (String name : file(id).list()) add(rows, name);
        return rows;
    }

    @Override
    public boolean isChildDocument(String folder, String id) {
        return folder.equals("top");
    }

    @Override
    public String createDocument(String folder, String type, String name) throws FileNotFoundException {
        try {
            file(name).createNewFile();
            return name;
        } catch (IOException e) {
            throw new FileNotFoundException(e.toString());
        }
    }

    @Override
    public void deleteDocument(String id) {
        file(id).delete();
    }

    @Override
    public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal signal) throws FileNotFoundException {
        if (told("never")) SystemClock.sleep(60_000);
        if (mode.equals("r")) return ParcelFileDescriptor.open(file(id), ParcelFileDescriptor.MODE_READ_ONLY);
        try {
            ParcelFileDescriptor[] ends = ParcelFileDescriptor.createReliablePipe();
            boolean dies = told("dies");
            int rest = told("slower") ? 600 : 120;
            new Thread(() -> {
                try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(ends[0]); OutputStream out = new FileOutputStream(file(id))) {
                    byte[] piece = new byte[8192];
                    long got = 0;
                    for (int n; (n = in.read(piece)) > 0; ) {
                        out.write(piece, 0, n);
                        if ((got += n) > 40_000 && dies) Process.killProcess(Process.myPid());
                        SystemClock.sleep(rest);
                    }
                } catch (IOException e) {
                    // The writer gave up. What came so far stays, as with many cloud apps.
                }
            }).start();
            return ends[1];
        } catch (IOException e) {
            throw new FileNotFoundException(e.toString());
        }
    }
}
