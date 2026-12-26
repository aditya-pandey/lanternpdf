package app.lanternpdf;

import android.content.ContentProviderClient;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.RemoteException;
import android.provider.DocumentsContract;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStatVfs;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Copies finished files to where the person wants them. There is one for the whole app, because a copy goes on when the
 * screen is closed. What is being copied stands on the disk, so a copy that was cut off is noticed at the next start.
 * What came of it is kept until somebody has seen it.
 */
final class Saving {
    /** Whoever asked for it. Returns false when that page is gone. Called on the main thread. */
    interface Asker {
        boolean hears(boolean ok, String said);
    }

    private static final String NEWS = "news", UNTOLD = "untold", JOB = "job ";
    private static final int GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static Saving one;

    private final Context context;
    private final ContentResolver resolver;
    private final SharedPreferences store;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** Each copy on its own, because a place in the cloud may take for ever. */
    private final ExecutorService work = Executors.newCachedThreadPool();
    /** But two of them never write into the same file at once. */
    private final Map<String, Object> turns = new ConcurrentHashMap<>();
    /** Only touched on the main thread, like the one below. */
    private Runnable listener;
    private boolean seen;

    static Saving of(Context context) {
        if (one == null) one = new Saving(context.getApplicationContext());
        return one;
    }

    private Saving(Context context) {
        this.context = context;
        this.resolver = context.getContentResolver();
        this.store = context.getSharedPreferences("saving", 0);
        pageGone();
        for (Job job : jobs()) work.execute(() -> pickUp(job));
    }

    void run(Runnable task) {
        work.execute(task);
    }

    // What there is to say

    void listen(Runnable listener) {
        this.listener = listener;
    }

    /** Nobody reads a message while the app is out of sight. */
    void seen(boolean seen) {
        this.seen = seen;
        if (seen) store.edit().remove(UNTOLD).apply();
    }

    /** What the page was told while nobody looked is told again. */
    void pageGone() {
        String untold = store.getString(UNTOLD, "");
        if (!untold.isEmpty()) store.edit().putString(NEWS, with(NEWS, untold)).remove(UNTOLD).apply();
    }

    String takeNews() {
        String news = store.getString(NEWS, "");
        if (news.isEmpty()) return news;
        SharedPreferences.Editor edit = store.edit().remove(NEWS);
        if (!seen) edit.putString(UNTOLD, with(UNTOLD, news));
        edit.apply();
        return news;
    }

    void tell(String said) {
        store.edit().putString(NEWS, with(NEWS, said)).apply();
        if (listener != null) listener.run();
    }

    private String with(String key, String more) {
        String before = store.getString(key, "");
        return before.isEmpty() ? more : before + " " + more;
    }

    // Copying

    /** The same file can have one address of its own and one in a folder. */
    private Object turnFor(Uri file) {
        String name = DocumentsContract.isDocumentUri(context, file) ? file.getAuthority() + " " + DocumentsContract.getDocumentId(file) : file.toString();
        return turns.computeIfAbsent(name, (key) -> new Object());
    }

    /** One save: a file to a place, or several to a folder. */
    private final class Job {
        final String key;
        final List<Uri> files;
        final Uri chosen;
        final boolean folder;
        /** How many of them are in place. */
        int there;
        /** Where the next one is being written, or null, and whether nothing was there before. */
        Uri at;
        boolean fresh;

        Job(String key, List<Uri> files, Uri chosen, boolean folder) {
            this.key = key;
            this.files = files;
            this.chosen = chosen;
            this.folder = folder;
        }

        Job(String key, JSONObject from) throws JSONException {
            this(key, new ArrayList<>(), Uri.parse(from.getString("chosen")), from.getBoolean("folder"));
            JSONArray all = from.getJSONArray("files");
            for (int i = 0; i < all.length(); i++) files.add(Uri.parse(all.getString(i)));
            there = from.getInt("there");
            at = from.has("at") ? Uri.parse(from.getString("at")) : null;
            fresh = from.getBoolean("fresh");
        }

        /** On the disk before anything happens to a file of the person. */
        void note(int there, Uri at, boolean fresh) {
            this.there = there;
            this.at = at;
            this.fresh = fresh;
            try {
                JSONArray all = new JSONArray();
                for (Uri file : files) all.put(file.toString());
                JSONObject to = new JSONObject().put("files", all).put("chosen", chosen.toString()).put("folder", folder).put("there", there).put("fresh", fresh);
                if (at != null) to.put("at", at.toString());
                store.edit().putString(key, to.toString()).commit();
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
        }

        String place() {
            String name = Files.nameOf(resolver, folder ? DocumentsContract.buildDocumentUriUsingTree(chosen, DocumentsContract.getTreeDocumentId(chosen)) : chosen);
            return name != null ? name : folder ? "that folder" : files.get(0).getLastPathSegment();
        }

        String saved() {
            return folder ? "Saved " + files.size() + " files in " + place() + "." : "Saved " + place() + ".";
        }
    }

    private List<Job> jobs() {
        List<Job> all = new ArrayList<>();
        for (Map.Entry<String, ?> entry : store.getAll().entrySet()) {
            if (!entry.getKey().startsWith(JOB)) continue;
            try {
                all.add(new Job(entry.getKey(), new JSONObject(String.valueOf(entry.getValue()))));
            } catch (JSONException e) {
                store.edit().remove(entry.getKey()).apply();
            }
        }
        return all;
    }

    /** Finished files that are still wanted. */
    Set<Uri> files() {
        Set<Uri> all = new HashSet<>();
        for (Job job : jobs()) all.addAll(job.files);
        return all;
    }

    void start(List<Uri> files, Uri chosen, boolean folder, Asker asker) {
        Job job = new Job(JOB + files.get(0), files, chosen, folder);
        job.note(0, folder ? null : chosen, false);
        work.execute(() -> {
            // So that a file which is cut off can be looked at after the next start.
            persist(chosen, true);
            boolean ok = false;
            String said;
            try {
                if (!folder) {
                    synchronized (turnFor(chosen)) {
                        copy(job, chosen, sizeOf(chosen) == 0);
                    }
                } else {
                    Uri in = DocumentsContract.buildDocumentUriUsingTree(chosen, DocumentsContract.getTreeDocumentId(chosen));
                    for (Uri one : files) {
                        Uri to = Files.loosely(resolver, in, (app) -> DocumentsContract.createDocument(app, in, "application/pdf", one.getLastPathSegment()));
                        if (to == null) throw new IOException("No file could be made there.");
                        copy(job, to, true);
                    }
                }
                said = job.saved();
                ok = true;
            } catch (IOException | RuntimeException e) {
                said = (folder ? job.there + " of " + files.size() + " files reached " + job.place() + " before this: " : "") + Names.why(e);
            }
            end(job, ok, said, ok ? said : "Could not save. " + said, asker);
        });
    }

    private void end(Job job, boolean ok, String said, String alone, Asker asker) {
        persist(job.chosen, false);
        main.post(() -> {
            boolean heard = asker != null && asker.hears(ok, said);
            SharedPreferences.Editor edit = store.edit().remove(job.key);
            if (!heard) edit.putString(NEWS, with(NEWS, alone));
            else if (!seen) edit.putString(UNTOLD, with(UNTOLD, alone));
            edit.commit();
            for (Uri one : job.files) drop(one);
            if (!heard && listener != null) listener.run();
        });
    }

    /** The app was closed in the middle of this one. */
    private void pickUp(Job job) {
        int like = job.at == null ? OTHER : UNKNOWN;
        if (job.at != null) {
            File ours = Lent.find(context, job.files.get(job.there));
            Future<Integer> look = work.submit(() -> {
                synchronized (turnFor(job.at)) {
                    // The person may have put a good file there since. So only what is plainly the start of ours is taken away.
                    int is = compare(job.at, ours);
                    if (is == START && job.fresh) delete(job.at);
                    return is;
                }
            });
            try {
                like = look.get(PATIENCE, TimeUnit.SECONDS);
            } catch (InterruptedException | ExecutionException | TimeoutException e) {
                // The place does not answer, and the person should hear of it all the same. The looking goes on.
            }
        }
        int there = job.there + (like == WHOLE ? 1 : 0), all = job.files.size();
        String name = job.files.get(0).getLastPathSegment();
        String said = there == all ? job.saved() : "Lantern PDF was closed while it was saving. "
            + (all > 1 ? there + " of " + all + " files are complete. Export them again." : like == UNKNOWN ? "Look whether " + name + " is complete, or export it again." : name + " is not complete. Export it again.");
        end(job, there == all, said, said, null);
    }

    private static final int UNKNOWN = -1, OTHER = 0, START = 1, WHOLE = 2;
    /** In seconds. */
    private static final int PATIENCE = 6;

    private int compare(Uri there, File ours) {
        if (ours == null) return OTHER;
        try (DataInputStream want = new DataInputStream(new FileInputStream(ours)); Files.Held from = Files.open(resolver, there); InputStream in = from.file.createInputStream()) {
            byte[] is = new byte[1 << 16];
            long left = ours.length();
            for (int n; (n = in.read(is)) > 0; left -= n) {
                if (n > left) return OTHER;
                byte[] should = new byte[n];
                want.readFully(should);
                if (!Arrays.equals(should, n == is.length ? is : Arrays.copyOf(is, n))) return OTHER;
            }
            return left == 0 ? WHOLE : START;
        } catch (IOException | RuntimeException e) {
            return OTHER;
        }
    }

    private void copy(Job job, Uri to, boolean fresh) throws IOException {
        job.note(job.there, to, fresh);
        ParcelFileDescriptor out = null;
        try (ContentProviderClient app = resolver.acquireUnstableContentProviderClient(to)) {
            // Held until the end. Without that, Android may freeze the other app while it is still taking the file.
            File file = Lent.find(context, job.files.get(job.there));
            if (file == null) throw new IOException("The finished file is gone. Export it again.");
            if (!fresh) mustFit(to, file.length());
            if (app == null) throw new IOException("The file could not be opened there.");
            out = openToWrite(app, to, fresh);
            FileOutputStream stream = new FileOutputStream(out.getFileDescriptor());
            try (InputStream in = new FileInputStream(file)) {
                byte[] piece = new byte[1 << 16];
                for (int n; (n = in.read(piece)) > 0; ) stream.write(piece, 0, n);
            }
            settle(out);
            // Minus one stands for a place that cannot say.
            long there = out.getStatSize();
            if (there >= 0 && there != file.length()) throw new IOException("Only a part of the file was written.");
            if (out.canDetectErrors()) out.checkError();
            out.close();
        } catch (IOException | RuntimeException e) {
            // Without this word a cloud would take the half file for the whole one.
            if (out != null) abandon(out);
            if (fresh) delete(to);
            if (out == null || fresh) throw e;
            throw new IOException(Names.why(e) + " The older file there is no longer complete.", e);
        }
        job.note(job.there + 1, null, false);
    }

    /** An older file is emptied before it is written anew. So the room is looked at first, where that can be done without fetching the file. */
    private void mustFit(Uri to, long size) throws IOException {
        if (!String.valueOf(to.getAuthority()).matches("com\\.android\\.(externalstorage|providers\\.downloads)\\.documents")) return;
        long room = Long.MAX_VALUE;
        try (Files.Held old = Files.open(resolver, to)) {
            StructStatVfs disk = Os.fstatvfs(old.file.getFileDescriptor());
            if (disk.f_blocks > 0) room = disk.f_bavail * disk.f_frsize + Math.max(0, old.file.getParcelFileDescriptor().getStatSize());
        } catch (IOException | RuntimeException | ErrnoException e) {
            // Then the copy finds out.
        }
        if (room < size) throw new IOException("No space left");
    }

    /** "wt" cuts an old file off first. Some apps know only "w", which is the same for a new one. */
    private static ParcelFileDescriptor openToWrite(ContentProviderClient app, Uri to, boolean fresh) throws IOException {
        try {
            return openToWrite(app, to, "wt");
        } catch (IOException | RuntimeException e) {
            if (!fresh) throw e;
            return openToWrite(app, to, "w");
        }
    }

    /** As in `Files.open`: when the other app dies, this one must not. */
    private static ParcelFileDescriptor openToWrite(ContentProviderClient app, Uri to, String mode) throws IOException {
        try {
            ParcelFileDescriptor out = app.openFile(to, mode);
            if (out == null) throw new IOException("The file could not be opened there.");
            return out;
        } catch (RemoteException e) {
            throw new IOException("The app that keeps the files there stopped.", e);
        }
    }

    /** A full phone may only say so here. */
    private static void settle(ParcelFileDescriptor out) throws IOException {
        try {
            Os.fsync(out.getFileDescriptor());
        } catch (ErrnoException e) {
            // Streams cannot do this. Everything else means that bytes are missing.
            if (e.errno != OsConstants.EINVAL && e.errno != OsConstants.ENOSYS && e.errno != OsConstants.EOPNOTSUPP && e.errno != OsConstants.EROFS) throw new IOException(e.getMessage(), e);
        }
    }

    private static void abandon(ParcelFileDescriptor out) {
        try {
            out.closeWithError("Lantern PDF did not finish this file.");
        } catch (IOException e) {
            // It is closed all the same.
        }
    }

    private void persist(Uri uri, boolean on) {
        try {
            if (on) resolver.takePersistableUriPermission(uri, GRANTS);
            else resolver.releasePersistableUriPermission(uri, GRANTS);
        } catch (RuntimeException e) {
            // Not every place offers it. Then a file that was cut off is only told of, and not taken away.
        }
    }

    /** Minus one when nobody knows. Then it may be an old file of the person's, and is never deleted. */
    private long sizeOf(Uri uri) {
        Long size = Files.ask(resolver, uri, android.provider.OpenableColumns.SIZE, (row) -> row.getLong(0));
        return size == null ? -1 : size;
    }

    private void delete(Uri uri) {
        try {
            Files.loosely(resolver, uri, (app) -> DocumentsContract.deleteDocument(app, uri));
        } catch (IOException | RuntimeException e) {
            // Not every place can delete. Then the person sees an unfinished file, and has been told that saving failed.
        }
    }

    void drop(Uri lent) {
        File file = Lent.find(context, lent);
        if (file != null) Lent.delete(file);
    }
}
