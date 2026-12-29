package app.lanternpdf;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Lends single files to other apps: a page to share, or an empty file for the camera to fill.
 * An address holds a random word, and that word names a folder with one file. No path from outside is ever used.
 */
public final class Lent extends ContentProvider {
    private static final long HOUR = 60 * 60 * 1000L;
    static final String PHOTO = "photo.jpg";

    private static File root(Context context) {
        return new File(context.getCacheDir(), "lent");
    }

    /** A new place for one file with this name. */
    static File make(Context context, String name) {
        byte[] random = new byte[16];
        new SecureRandom().nextBytes(random);
        StringBuilder word = new StringBuilder();
        for (byte b : random) word.append(String.format("%02x", b));
        File folder = new File(root(context), word.toString());
        File file = new File(folder, name);
        try {
            if (!folder.mkdirs() || !file.createNewFile()) throw new IOException();
        } catch (IOException e) {
            throw new IllegalStateException("There is not enough room on this phone.");
        }
        return file;
    }

    static boolean isOurs(Context context, Uri uri) {
        return (context.getPackageName() + ".lent").equals(uri.getAuthority());
    }

    static Uri address(Context context, File file) {
        return new Uri.Builder().scheme("content").authority(context.getPackageName() + ".lent")
            .appendPath(file.getParentFile().getName()).appendPath(file.getName()).build();
    }

    /** The one file behind an address, or null. */
    static File find(Context context, Uri uri) {
        List<String> parts = uri.getPathSegments();
        if (parts.isEmpty() || !parts.get(0).matches("[0-9a-f]{32}")) return null;
        File[] files = new File(root(context), parts.get(0)).listFiles();
        return files == null || files.length != 1 ? null : files[0];
    }

    static void delete(File file) {
        file.delete();
        file.getParentFile().delete();
    }

    /** Whoever got a file has long read it after a day. A photo that nobody waits for any more goes sooner. */
    static void tidy(Context context, Set<Uri> wanted) {
        Set<String> keep = new HashSet<>();
        for (Uri uri : wanted) if (isOurs(context, uri)) keep.addAll(uri.getPathSegments().subList(0, 1));
        File[] folders = root(context).listFiles();
        if (folders == null) return;
        for (File folder : folders) {
            if (keep.contains(folder.getName())) continue;
            File[] files = folder.listFiles();
            boolean photo = files != null && files.length == 1 && PHOTO.equals(files[0].getName());
            long since = photo ? files[0].lastModified() : folder.lastModified();
            if (System.currentTimeMillis() - since < (photo ? HOUR : 24 * HOUR)) continue;
            if (files != null) for (File file : files) file.delete();
            folder.delete();
        }
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = find(getContext(), uri);
        if (file == null) throw new FileNotFoundException();
        // Only the camera has anything to write.
        if (!"r".equals(mode) && !PHOTO.equals(file.getName())) throw new SecurityException("Only for reading.");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public String getType(Uri uri) {
        File file = find(getContext(), uri);
        if (file == null) return null;
        return file.getName().toLowerCase(Locale.ROOT).endsWith(".pdf") ? "application/pdf" : "image/jpeg";
    }

    @Override
    public Cursor query(Uri uri, String[] wanted, String where, String[] with, String order) {
        File file = find(getContext(), uri);
        if (file == null) return null;
        String[] columns = wanted == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : wanted;
        MatrixCursor answer = new MatrixCursor(columns, 1);
        Object[] row = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = file.getName();
            else if (OpenableColumns.SIZE.equals(columns[i])) row[i] = file.length();
        }
        answer.addRow(row);
        return answer;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String where, String[] with) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String where, String[] with) {
        throw new UnsupportedOperationException();
    }
}
