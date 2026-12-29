package app.lanternpdf;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentProviderClient;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.RemoteException;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.Closeable;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Files on their way in and out: opened or shared from other apps, chosen, photographed, saved, shared.
 * The page asks through `Page`, and `src/host/android.ts` is the other end of it.
 *
 * A finished file is written into `Lent` first, and only then a window asks where it shall go. `Saving` does the rest.
 * So a file of the person is never opened for writing before all bytes are here.
 */
final class Files {
    private static final int PICK = 1, CAMERA = 2, SAVE = 3, FOLDER = 4;
    /** What is kept about a file that waits, as bits. */
    private static final int OPENED = 1, SCAN = 2, AGAIN = 4;
    private static final String READ = "r";
    private static final int GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    /** A file the person handed over. The page fetches it from `/given/` and its number. */
    private static final class Given {
        final Uri uri;
        final String name;
        /** For the scanner, not for the table. */
        final boolean scan;
        final boolean opened;
        /** WebView cannot read this kind of picture. */
        final boolean remake;
        /** It was being read when the page or the app was closed. Nobody asked for it anew. */
        final boolean again;

        Given(Uri uri, String name, boolean scan, boolean opened, boolean remake, boolean again) {
            this.uri = uri;
            this.name = name;
            this.scan = scan;
            this.opened = opened;
            this.remake = remake;
            this.again = again;
        }
    }

    /** What another app was opened for. It outlives this app, which Android may close while the camera is open. */
    private static final class Errand {
        final int kind;
        /** The question of the page, and which page it was. */
        final int ask;
        final int page;
        final boolean scan;
        /** The empty photo, or the finished files. */
        final ArrayList<Uri> files;

        Errand(int kind, int ask, int page, boolean scan, ArrayList<Uri> files) {
            this.kind = kind;
            this.ask = ask;
            this.page = page;
            this.scan = scan;
            this.files = files;
        }
    }

    /** A finished file on its way from the page. */
    private static final class Draft {
        final File file;
        final FileOutputStream out;
        long bytes;

        Draft(File file) throws IOException {
            this.file = file;
            this.out = new FileOutputStream(file);
        }
    }

    private final Activity activity;
    private final ContentResolver resolver;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Saving saving;
    private final Runnable arrived = () -> offer(new ArrayList<>());
    /** Asks other apps about their files. Some take their time, and some never answer. */
    private final ExecutorService asking = Executors.newCachedThreadPool();

    /** In the order they came. */
    private final Map<String, Given> given = Collections.synchronizedMap(new LinkedHashMap<>());
    private final Map<String, Draft> drafts = new ConcurrentHashMap<>();
    private final AtomicInteger numbers = new AtomicInteger();
    /** What no page has asked for yet. Only touched on the main thread, like all below. */
    private final List<Given> waiting = new ArrayList<>();
    /** Files whose apps have not said yet what they are called. */
    private final List<Given> unknown = new ArrayList<>();
    /** Photos that were offered once more after the page had stopped twice. */
    private final Set<Uri> spared = new HashSet<>();
    /** Open in the reader, and stored nowhere else. */
    private Given reading;
    private Errand errand;
    private Page page;
    private int pages;

    @SuppressWarnings("deprecation")
    Files(Activity activity, Bundle saved) {
        this.activity = activity;
        this.resolver = activity.getContentResolver();
        this.saving = Saving.of(activity);
        saving.listen(arrived);
        ArrayList<Uri> uris = saved == null ? null : saved.getParcelableArrayList("waiting");
        int[] marks = saved == null ? null : saved.getIntArray("marks");
        // The page that asked is gone, so no page has the number -1.
        if (saved != null && saved.containsKey("errand")) errand = new Errand(saved.getInt("errand"), 0, -1, saved.getBoolean("scan"), saved.getParcelableArrayList("files"));
        tidy(uris == null ? new ArrayList<>() : uris);
        if (uris == null || marks == null) return;
        List<Given> back = new ArrayList<>();
        for (int i = 0; i < uris.size(); i++) {
            Uri uri = uris.get(i);
            if (!Lent.isOurs(activity, uri)) back.add(new Given(uri, null, (marks[i] & SCAN) != 0, (marks[i] & OPENED) != 0, false, (marks[i] & AGAIN) != 0));
            else if (Lent.find(activity, uri) != null) waiting.add(photo(uri));
        }
        offerOnceKnown(back);
    }

    /** What must not be lost if Android closes the app now. */
    void keep(Bundle out) {
        if (errand != null) {
            out.putInt("errand", errand.kind);
            out.putBoolean("scan", errand.scan);
            out.putParcelableArrayList("files", errand.files);
        }
        List<Given> all = new ArrayList<>(waiting);
        all.addAll(unknown);
        all.addAll(open());
        ArrayList<Uri> uris = new ArrayList<>();
        int[] marks = new int[all.size()];
        for (Given one : all) {
            marks[uris.size()] = (one.opened ? OPENED : 0) | (one.scan ? SCAN : 0) | (one.again ? AGAIN : 0);
            uris.add(one.uri);
        }
        out.putParcelableArrayList("waiting", uris);
        out.putIntArray("marks", marks);
    }

    /** What the page has and nobody else: the file in the reader, and photos that are not stored yet. */
    private List<Given> open() {
        List<Given> all = new ArrayList<>();
        if (reading != null) all.add(new Given(reading.uri, reading.name, false, true, reading.remake, true));
        synchronized (given) {
            for (Given one : given.values()) if (one.scan && Lent.isOurs(activity, one.uri)) all.add(one);
        }
        return all;
    }

    void close() {
        pageGone();
        asking.shutdownNow();
        saving.listen(null);
    }

    void seen(boolean seen) {
        saving.seen(seen);
        if (!seen) tidy(new ArrayList<>());
    }

    /** Removes what other apps have long read, but nothing that is still wanted here. */
    private void tidy(List<Uri> more) {
        Set<Uri> wanted = saving.files();
        wanted.addAll(more);
        if (errand != null && errand.files != null) wanted.addAll(errand.files);
        for (Given one : waiting) wanted.add(one.uri);
        for (Given one : unknown) wanted.add(one.uri);
        for (Given one : open()) wanted.add(one.uri);
        saving.run(() -> Lent.tidy(activity, wanted));
    }

    // In

    /** Files from "Open with" and "Share". */
    void arrive(Intent intent) {
        String action = intent.getAction();
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(action)) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            uris = addresses(intent);
            if (uris.isEmpty()) uris = streams(intent);
        } else {
            return;
        }
        receive(uris, true);
    }

    private static List<Uri> addresses(Intent intent) {
        List<Uri> found = new ArrayList<>();
        ClipData clip = intent.getClipData();
        for (int i = 0; clip != null && i < clip.getItemCount(); i++) found.add(clip.getItemAt(i).getUri());
        found.removeAll(Collections.singleton(null));
        return found;
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> streams(Intent intent) {
        List<Uri> found = new ArrayList<>();
        // Another app wrote this, so it can be anything.
        try {
            if (Intent.ACTION_SEND.equals(intent.getAction())) {
                Object one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (one instanceof Uri) found.add((Uri) one);
            } else {
                List<?> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (many != null) for (Object one : many) if (one instanceof Uri) found.add((Uri) one);
            }
        } catch (RuntimeException e) {
            return new ArrayList<>();
        }
        return found;
    }

    /** Notes what came, and tells the page. */
    private void receive(List<Uri> uris, boolean opened) {
        List<Given> files = new ArrayList<>();
        for (Uri uri : uris) if (mayRead(uri)) files.add(new Given(uri, null, false, opened, false, false));
        if (files.isEmpty()) return;
        newer();
        offerOnceKnown(files);
    }

    /** Whoever brings another file wants to see that one, and not the one from before. */
    private void newer() {
        waiting.removeIf((one) -> one.again);
        unknown.removeIf((one) -> one.again);
    }

    /** Some apps take long to say what their files are called. Until then they are not forgotten. */
    private void offerOnceKnown(List<Given> files) {
        unknown.addAll(files);
        asking.execute(() -> {
            List<Given> known = new ArrayList<>();
            for (Given one : files) known.add(describe(one.uri, one.opened, one.scan, one.again));
            main.post(() -> {
                List<Given> wanted = new ArrayList<>();
                for (int i = 0; i < files.size(); i++) if (unknown.remove(files.get(i))) wanted.add(known.get(i));
                if (!wanted.isEmpty()) offer(wanted);
            });
        });
    }

    /** A path, or an address in this very app, could make it read its own stored files. */
    private boolean mayRead(Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && !Lent.isOurs(activity, uri);
    }

    /** Something waits for the page. Whichever page is there fetches it. */
    private void offer(List<Given> files) {
        waiting.addAll(files);
        if (page != null) page.tell("arrived()");
    }

    private List<Given> describe(List<Uri> uris, boolean opened, boolean scan) {
        List<Given> files = new ArrayList<>();
        for (Uri uri : uris) if (mayRead(uri)) files.add(describe(uri, opened, scan, false));
        return files;
    }

    private Given describe(Uri uri, boolean opened, boolean scan, boolean again) {
        String type = null;
        try {
            type = loosely(resolver, uri, (app) -> app.getType(uri));
        } catch (IOException | RuntimeException e) {
            // Then the name has to say it.
        }
        String name = nameOf(resolver, uri);
        // Often the address ends in a name, and otherwise in a number that says nothing.
        if (name == null && Names.kindOf(uri.getLastPathSegment(), null) != null) name = uri.getLastPathSegment();
        if (Names.kindOf(name, type) == null) type = Names.typeOf(start(uri));
        return new Given(uri, Names.of(name, type), scan, opened, Names.remade(name, type), again);
    }

    private Given photo(Uri uri) {
        return new Given(uri, "Photo.jpg", true, false, false, false);
    }

    /** What an app calls its file, or null. Some do not say. */
    static String nameOf(ContentResolver resolver, Uri uri) {
        return ask(resolver, uri, OpenableColumns.DISPLAY_NAME, (row) -> row.getString(0));
    }

    interface Reading<T> {
        T from(Cursor row);
    }

    /** What an app says about its file, or null. */
    static <T> T ask(ContentResolver resolver, Uri uri, String what, Reading<T> reading) {
        try {
            return loosely(resolver, uri, (app) -> {
                try (Cursor row = app.query(uri, new String[] {what}, null, null, null)) {
                    return row != null && row.moveToFirst() && !row.isNull(0) ? reading.from(row) : null;
                }
            });
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    interface Asking<T> {
        T of(ContentResolver app) throws IOException;
    }

    /**
     * Asks another app without being tied to it. After a question to the usual resolver, Android would close this app
     * together with that one if it stops just then.
     */
    static <T> T loosely(ContentResolver resolver, Uri uri, Asking<T> asking) throws IOException {
        try (ContentProviderClient app = resolver.acquireUnstableContentProviderClient(uri)) {
            if (app == null) throw new FileNotFoundException("Nothing there.");
            return asking.of(ContentResolver.wrap(app));
        }
    }

    /** The first bytes, for files that come without a type and without a name that says it. */
    private byte[] start(Uri uri) {
        byte[] first = new byte[12];
        try (Held from = open(resolver, uri); InputStream in = from.file.createInputStream()) {
            for (int at = 0, n; at < first.length && (n = in.read(first, at, first.length - at)) > 0; ) at += n;
        } catch (IOException | RuntimeException e) {
            // The page finds out when it reads the file, and says so.
        }
        return first;
    }

    /** Holds on to the bytes and not to the app they come from. Otherwise Android would close this app together with that one. */
    static Held open(ContentResolver resolver, Uri uri) throws IOException {
        return new Held(resolver, uri, READ);
    }

    /** An open file of another app. As long as it is held, Android neither freezes nor ends that app, which may still be sending. */
    static final class Held implements Closeable {
        final AssetFileDescriptor file;
        private final ContentProviderClient app;

        Held(ContentResolver resolver, Uri uri, String mode) throws IOException {
            app = resolver.acquireUnstableContentProviderClient(uri);
            AssetFileDescriptor opened = null;
            try {
                opened = app == null ? null : app.openAssetFile(uri, mode);
            } catch (RemoteException e) {
                throw new IOException("The app that keeps the file stopped.", e);
            } finally {
                if (opened == null && app != null) app.close();
            }
            if (opened == null) throw new FileNotFoundException("Nothing there.");
            file = opened;
        }

        @Override
        public void close() throws IOException {
            try {
                file.close();
            } finally {
                app.close();
            }
        }
    }

    /** The bytes behind a number. Called on threads of the WebView. */
    InputStream read(String number) throws IOException {
        Given one = given.get(number);
        if (one == null) return null;
        if (one.scan || one.remake) {
            InputStream picture = Pictures.remade(activity, one.uri, one.remake);
            if (picture != null) return picture;
        }
        Held from = open(resolver, one.uri);
        boolean handed = false;
        try {
            AssetFileDescriptor file = from.file;
            // A real file knows how long it is. A stream from the cloud does not, and WebView would read that in tiny pieces.
            if (file.getParcelFileDescriptor().getStatSize() < 0 || file.getStartOffset() != 0 || file.getDeclaredLength() >= 0) return Pictures.whole(activity, file.createInputStream());
            InputStream whole = new FilterInputStream(file.createInputStream()) {
                @Override
                public void close() throws IOException {
                    from.close();
                }
            };
            handed = true;
            return whole;
        } finally {
            if (!handed) from.close();
        }
    }

    // Out to other apps, and back

    void result(int kind, int result, Intent data) {
        Errand done = errand;
        errand = null;
        if (done == null || done.kind != kind || done.files == null) return;
        boolean ok = result == Activity.RESULT_OK;
        if (kind == CAMERA) {
            photographed(done, ok, data == null ? null : data.getData());
        } else if (kind == PICK) {
            List<Uri> uris = ok && data != null ? addresses(data) : new ArrayList<>();
            if (uris.isEmpty() && ok && data != null) uris.add(data.getData());
            asking.execute(() -> {
                List<Given> chosen = describe(uris, false, done.scan);
                main.post(() -> hand(done, chosen));
            });
        } else {
            save(done, ok && data != null ? data.getData() : null);
        }
    }

    private void photographed(Errand done, boolean ok, Uri own) {
        List<Given> taken = new ArrayList<>();
        File photo = Lent.find(activity, done.files.get(0));
        if (ok && photo != null && photo.length() > 0) {
            taken.add(photo(done.files.get(0)));
        } else {
            if (photo != null) Lent.delete(photo);
            // Some cameras put it somewhere else and say where.
            if (ok && own != null && "content".equals(own.getScheme()) && !Lent.isOurs(activity, own)) taken.add(photo(own));
            else if (ok) {
                refuse(done, "The camera app gave no photo. Choose one from your photos instead.");
                return;
            }
        }
        hand(done, taken);
    }

    private boolean asked(Errand done) {
        return page != null && done.page == page.number;
    }

    /** Gives files to the page that asked for them, or to the one that took its place. */
    private void hand(Errand done, List<Given> files) {
        if (asked(done)) page.answer(done.ask, list(files));
        else if (!files.isEmpty()) {
            if (!done.scan) newer();
            offer(files);
        }
    }

    private void refuse(Errand done, String why) {
        if (asked(done)) page.fail(done.ask, why);
        else saving.tell(why);
    }

    private JSONArray list(List<Given> files) {
        JSONArray all = new JSONArray();
        for (Given one : files) {
            String number = String.valueOf(numbers.incrementAndGet());
            given.put(number, one);
            try {
                all.put(new JSONObject().put("id", number).put("name", one.name).put("opened", one.opened).put("scan", one.scan));
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
        }
        return all;
    }

    /** From here on no page is needed. */
    private void save(Errand done, Uri chosen) {
        if (chosen == null) {
            for (Uri one : done.files) saving.drop(one);
            if (asked(done)) page.answer(done.ask, null);
            return;
        }
        saving.start(done.files, chosen, done.kind == FOLDER, (ok, said) -> {
            if (!asked(done)) return false;
            if (ok) page.answer(done.ask, said);
            else page.fail(done.ask, said);
            return true;
        });
    }

    // Links

    /** The address comes from a document. The person sees it and decides, in a window that no page can press. */
    private void openLink(Uri uri, Runnable done, Runnable fault) {
        String scheme = String.valueOf(uri.getScheme()).toLowerCase(Locale.ROOT), all = uri.toString();
        boolean mail = scheme.equals("mailto");
        if (!mail && !scheme.equals("https") && !scheme.equals("http")) throw new IllegalArgumentException("Only web and mail links can be opened.");
        if (all.length() > 2000) throw new IllegalArgumentException("This address is too long to be opened.");
        new AlertDialog.Builder(activity)
            .setTitle(mail ? "Write this mail?" : "Leave Lantern PDF for this address?")
            .setMessage(all)
            .setPositiveButton("Open", (window, which) -> {
                Intent open = new Intent(mail ? Intent.ACTION_SENDTO : Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (!mail) open.addCategory(Intent.CATEGORY_BROWSABLE);
                try {
                    activity.startActivity(open);
                    done.run();
                } catch (RuntimeException e) {
                    fault.run();
                }
            })
            .setNegativeButton(android.R.string.cancel, (window, which) -> done.run())
            .setOnCancelListener(window -> done.run())
            .show();
    }

    // The app that opens PDFs

    private static Intent toView(Uri pdf) {
        return new Intent(Intent.ACTION_VIEW).setDataAndType(pdf, "application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    /** The app that opens every PDF without a question, or null when Android asks each time. */
    private ResolveInfo opener() {
        PackageManager apps = activity.getPackageManager();
        // Only its kind counts here. Nobody opens this address.
        Intent view = toView(Uri.parse("content://" + activity.getPackageName() + "/any.pdf"));
        ResolveInfo first = apps.resolveActivity(view, PackageManager.MATCH_DEFAULT_ONLY);
        if (first == null) return null;
        // The window with the question is an activity too, but none that opens PDFs.
        for (ResolveInfo one : apps.queryIntentActivities(view, PackageManager.MATCH_DEFAULT_ONLY))
            if (one.activityInfo.packageName.equals(first.activityInfo.packageName) && one.activityInfo.name.equals(first.activityInfo.name)) return first;
        return null;
    }

    private boolean isOpener() {
        ResolveInfo now = opener();
        return now != null && activity.getPackageName().equals(now.activityInfo.packageName);
    }

    /** Android lets no app make itself the one. It asks when a PDF is opened, so one is opened. Another app that was chosen before has to go first. */
    private void makeOpener(Runnable done, Runnable fault) {
        ResolveInfo now = opener();
        boolean taken = now != null && !isOpener();
        String other = taken ? now.loadLabel(activity.getPackageManager()).toString() : null;
        new AlertDialog.Builder(activity)
            .setTitle(taken ? other + " opens your PDFs now" : "Choose Lantern PDF, then Always")
            .setMessage(taken
                ? "Its settings open next. Look there for Open by default or Set as default, and clear it. Then come back and tap the button again."
                : "Android asks next which app opens PDFs.")
            .setPositiveButton(taken ? "Open settings" : "Continue", (window, which) -> {
                try {
                    activity.startActivity(taken
                        ? new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", now.activityInfo.packageName, null))
                        : toView(testPage()));
                    done.run();
                } catch (IOException | RuntimeException e) {
                    fault.run();
                }
            })
            .setNegativeButton(android.R.string.cancel, (window, which) -> done.run())
            .setOnCancelListener(window -> done.run())
            .show();
    }

    /** A small PDF for whichever app is chosen. This one does not open it: it only comes back to the front. */
    private Uri testPage() throws IOException {
        String words = "BT /F 20 Tf 60 740 Td (This page only asked which app opens your PDFs.) Tj ET";
        String[] parts = {
            "<</Type/Catalog/Pages 2 0 R>>",
            "<</Type/Pages/Kids[3 0 R]/Count 1>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>",
            "<</Length " + words.length() + ">>stream\n" + words + "\nendstream",
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        };
        StringBuilder all = new StringBuilder("%PDF-1.4\n"), table = new StringBuilder("xref\n0 6\n0000000000 65535 f \n");
        for (int i = 0; i < parts.length; i++) {
            table.append(String.format(Locale.ROOT, "%010d 00000 n \n", all.length()));
            all.append(i + 1).append(" 0 obj\n").append(parts[i]).append("\nendobj\n");
        }
        int at = all.length();
        all.append(table).append("trailer<</Size 6/Root 1 0 R>>\nstartxref\n").append(at).append("\n%%EOF\n");
        File file = Lent.make(activity, "Lantern PDF test page.pdf");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(all.toString().getBytes(StandardCharsets.US_ASCII));
        }
        return Lent.address(activity, file);
    }

    // The page

    Page forPage(MainActivity screen, WebView web) {
        return page = new Page(screen, web, ++pages);
    }

    void pageGone() {
        page = null;
        saving.pageGone();
        // The next page goes on with it.
        waiting.addAll(open());
        given.clear();
        reading = null;
        for (String word : new ArrayList<>(drafts.keySet())) forget(word);
    }

    /** What no page can open is not offered again. Only a photo that exists nowhere else gets one more chance. */
    void giveUp() {
        waiting.removeIf((one) -> !Lent.isOurs(activity, one.uri));
        int photos = waiting.size();
        waiting.removeIf((one) -> !spared.add(one.uri));
        if (waiting.size() < photos) saving.tell("Lantern PDF stopped each time it opened your last photo, so that one was left out. Take it again.");
        unknown.clear();
        reading = null;
    }

    private void forget(String word) {
        Draft draft = drafts.remove(word);
        if (draft == null) return;
        try {
            draft.out.close();
        } catch (IOException e) {
            // It is deleted anyway.
        }
        Lent.delete(draft.file);
    }

    /** What the page can call. Each question gets its answer later, but `write` is done when it returns. */
    final class Page {
        private final MainActivity screen;
        private final WebView web;
        final int number;

        Page(MainActivity screen, WebView web, int number) {
            this.screen = screen;
            this.web = web;
            this.number = number;
        }

        private void tell(String call) {
            if (page == this) web.evaluateJavascript("window.lanternPdf?." + call, null);
        }

        private void answer(int ask, Object value) {
            main.post(() -> tell("answer(" + ask + ",true," + (value == null ? "null" : value instanceof String ? JSONObject.quote((String) value) : value.toString()) + ")"));
        }

        private void fail(int ask, String why) {
            main.post(() -> tell("answer(" + ask + ",false," + JSONObject.quote(why) + ")"));
        }

        @JavascriptInterface
        public boolean camera() {
            return activity.getPackageManager().hasSystemFeature("android.hardware.camera.any");
        }

        @JavascriptInterface
        public void tint(int upper, int lower) {
            main.post(() -> {
                if (page == this) screen.tint(upper, lower);
            });
        }

        @JavascriptInterface
        public void ask(int ask, String what, String about) {
            main.post(() -> {
                try {
                    if (page == this) go(ask, what, new JSONObject(about));
                } catch (JSONException | IOException | RuntimeException e) {
                    fail(ask, Names.why(e));
                }
            });
        }

        private void go(int ask, String what, JSONObject about) throws JSONException, IOException {
            switch (what) {
                case "take":
                    answer(ask, new JSONObject().put("files", list(waiting)).put("news", saving.takeNews()));
                    waiting.clear();
                    break;
                case "reading":
                    reading = about.isNull("id") ? null : given.get(about.getString("id"));
                    answer(ask, null);
                    break;
                case "done": {
                    Given one = given.remove(about.getString("id"));
                    if (one != null && Lent.isOurs(activity, one.uri)) saving.drop(one.uri);
                    answer(ask, null);
                    break;
                }
                case "pick":
                    // The second tap of two. The first one opens the window.
                    if (errand != null) answer(ask, new JSONArray());
                    else pick(ask, about.getBoolean("photos"));
                    break;
                case "camera":
                    if (errand != null) answer(ask, new JSONArray());
                    else photograph(ask);
                    break;
                case "lend": {
                    String word = "d" + numbers.incrementAndGet();
                    drafts.put(word, new Draft(Lent.make(activity, Names.safe(about.getString("name")))));
                    answer(ask, word);
                    break;
                }
                case "finish":
                    answer(ask, finish(about.getString("draft"), about.getLong("size")));
                    break;
                case "drop":
                    if (about.has("draft")) forget(about.getString("draft"));
                    else for (Uri one : lent(about)) saving.drop(one);
                    answer(ask, null);
                    break;
                case "save": {
                    ArrayList<Uri> files = lent(about);
                    boolean one = files.size() == 1;
                    start(new Errand(one ? SAVE : FOLDER, ask, number, false, files), one
                        ? new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/pdf").putExtra(Intent.EXTRA_TITLE, files.get(0).getLastPathSegment())
                        : new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE));
                    break;
                }
                case "share":
                    share(lent(about));
                    answer(ask, null);
                    break;
                case "share words":
                    activity.startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, about.getString("words")), null));
                    answer(ask, null);
                    break;
                case "print": {
                    Uri one = lent(about).get(0);
                    activity.runOnUiThread(() -> {
                        try {
                            Printing.start(activity, one);
                            answer(ask, null);
                        } catch (RuntimeException e) {
                            fail(ask, "This phone could not start printing.");
                        }
                    });
                    break;
                }
                case "open":
                    openLink(Uri.parse(about.getString("url")), () -> answer(ask, null), () -> fail(ask, "This phone has no app for that."));
                    break;
                case "opener":
                    answer(ask, isOpener());
                    break;
                case "make opener":
                    makeOpener(() -> answer(ask, null), () -> fail(ask, "This phone did not open the window for that."));
                    break;
                default:
                    throw new IllegalArgumentException("Unknown: " + what);
            }
        }

        private void start(Errand next, Intent intent) {
            if (errand != null) throw new IllegalStateException("Another window is still open.");
            errand = next;
            try {
                activity.startActivityForResult(intent, next.kind);
            } catch (RuntimeException e) {
                errand = null;
                throw e;
            }
        }

        private void pick(int ask, boolean photos) {
            // Many PDFs come as "octet-stream". The page says so when something else was chosen.
            Intent files = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"application/pdf", "application/x-pdf", "application/octet-stream", "image/*"}).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            Intent gallery = Build.VERSION.SDK_INT >= 33
                ? new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*").putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.min(50, MediaStore.getPickImagesMaxLimit()))
                : new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            start(new Errand(PICK, ask, number, photos, new ArrayList<>()), photos ? gallery : files);
        }

        /** The phone's own camera app takes the photo and writes it into one file of ours. So this app needs no right to the camera. */
        private void photograph(int ask) {
            Uri uri = Lent.address(activity, Lent.make(activity, Lent.PHOTO));
            Intent take = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri).addFlags(GRANTS);
            take.setClipData(ClipData.newRawUri(null, uri));
            start(new Errand(CAMERA, ask, number, true, new ArrayList<>(Collections.singletonList(uri))), take);
        }

        /** The next piece of a file. An empty answer means that it is written. The page waits, so the pieces stay in order. */
        @JavascriptInterface
        public String write(String word, String piece) {
            Draft draft = drafts.get(word);
            if (draft == null) return "The file is no longer open.";
            try {
                byte[] bytes = Base64.decode(piece, Base64.NO_WRAP);
                draft.out.write(bytes);
                draft.bytes += bytes.length;
                return "";
            } catch (IOException | RuntimeException e) {
                return Names.why(e);
            }
        }

        private String finish(String word, long size) throws IOException {
            Draft draft = drafts.get(word);
            if (draft == null) throw new IOException("The file is no longer open.");
            draft.out.close();
            if (draft.bytes != size || draft.file.length() != size) {
                forget(word);
                throw new IOException("Only a part of the file was written.");
            }
            drafts.remove(word);
            return Lent.address(activity, draft.file).toString();
        }

        /** Finished files, by the addresses the page got for them. */
        private ArrayList<Uri> lent(JSONObject about) throws JSONException {
            JSONArray files = about.getJSONArray("files");
            ArrayList<Uri> uris = new ArrayList<>();
            for (int i = 0; i < files.length(); i++) {
                Uri uri = Uri.parse(files.getString(i));
                if (!Lent.isOurs(activity, uri) || Lent.find(activity, uri) == null) throw new IllegalStateException("The finished file is gone. Export it again.");
                uris.add(uri);
            }
            if (uris.isEmpty()) throw new IllegalStateException("There is no file.");
            return uris;
        }

        private void share(ArrayList<Uri> uris) {
            Intent send = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE).setType("application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (uris.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            ClipData clip = ClipData.newRawUri(null, uris.get(0));
            for (Uri uri : uris.subList(1, uris.size())) clip.addItem(new ClipData.Item(uri));
            send.setClipData(clip);
            activity.startActivity(Intent.createChooser(send, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] {activity.getComponentName()}));
        }
    }
}
