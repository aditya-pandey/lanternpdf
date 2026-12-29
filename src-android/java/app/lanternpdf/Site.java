package app.lanternpdf;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/** Gives the page its own files out of the app, under an address that stands for nothing outside. There is no way to the network from here. */
final class Site {
    /** Set aside by Google for this very purpose, so it can never belong to a real site. What people keep is stored under this name: it must never change. */
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;

    /** The same rules as in `vite.config.ts` and `src-tauri`. `tests/android.test.ts` compares them. */
    static final String PAGE_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'; font-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
    /** Workers do not inherit the policy of the page. */
    static final String WORKER_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";

    private final Context context;
    private final Files files;

    Site(Context context, Files files) {
        this.context = context;
        this.files = files;
    }

    static boolean isOurs(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority());
    }

    /** Called on a thread of the WebView. Never answers null, because null means: ask the network. */
    WebResourceResponse answer(WebResourceRequest request) {
        Uri uri = request.getUrl();
        String path = uri.getPath();
        if (!isOurs(uri) || path == null || path.contains("..") || !"GET".equals(request.getMethod())) return refuse(403, "Not here");
        if (path.startsWith("/given/")) {
            try {
                InputStream file = files.read(path.substring("/given/".length()));
                return file == null ? refuse(404, "Unknown") : reply(200, "OK", "application/octet-stream", file);
            } catch (IOException | RuntimeException e) {
                return Names.isFull(e) ? refuse(507, "No room") : refuse(410, "Gone");
            }
        }
        String name = path.equals("/") ? "index.html" : path.substring(1);
        try {
            return reply(200, "OK", typeOf(name), context.getAssets().open("site/" + name));
        } catch (IOException e) {
            return refuse(404, "Unknown");
        }
    }

    private static WebResourceResponse refuse(int status, String reason) {
        return reply(status, reason, "text/plain", new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse reply(int status, String reason, String type, InputStream body) {
        Map<String, String> headers = new HashMap<>();
        // After an update of the app, no page of the last version may be left.
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Content-Security-Policy", "text/html".equals(type) ? PAGE_POLICY : WORKER_POLICY);
        boolean words = type.startsWith("text/");
        return new WebResourceResponse(type, words ? "utf-8" : null, status, reason, headers, body);
    }

    static String typeOf(String name) {
        switch (name.substring(name.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "wasm": return "application/wasm";
            case "woff2": return "font/woff2";
            case "ttf": return "font/ttf";
            case "txt": return "text/plain";
            case "png": return "image/png";
            case "ico": return "image/x-icon";
            case "svg": return "image/svg+xml";
            default: return "application/octet-stream";
        }
    }
}
