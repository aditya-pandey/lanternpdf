package app.lanternpdf;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

/** The one screen: a frame that keeps clear of the bars of the phone, with the page of Lantern PDF in it. */
public final class MainActivity extends Activity {
    /** The oldest WebView this was tried with. Before 130, a worker could not even load its engine. */
    private static final int OLDEST_WEBVIEW = 133;

    private FrameLayout frame;
    private int upper;
    private int lower;
    private WebView web;
    private Files files;
    private Site site;
    /** When the page last died, to stop after the second time in a row. */
    private long died = Long.MIN_VALUE / 2;
    private boolean shown;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        files = new Files(this, saved);
        site = new Site(this, files);
        upper = lower = getColor(R.color.violet);
        frame = new Frame();
        setContentView(frame);
        edgeToEdge();
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        // After Android closed the app, or from the list of recent apps, this is the intent of long ago.
        boolean old = saved != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (!old) files.arrive(getIntent());
    }

    /** Also after a message: the person may have done by now what it asked for. */
    @Override
    protected void onStart() {
        super.onStart();
        shown = true;
        files.seen(true);
        if (web == null) open();
    }

    /** Back from a question of Android's. The page gets no word of that by itself. */
    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("window.lanternPdf?.resumed()", null);
    }

    @Override
    protected void onStop() {
        shown = false;
        files.seen(false);
        super.onStop();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        files.arrive(intent);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        files.keep(out);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        files.result(request, result, data);
    }

    @Override
    protected void onDestroy() {
        close();
        files.close();
        super.onDestroy();
    }

    /** Puts a fresh page into the frame. */
    private void open() {
        int version = webViewVersion();
        if (version < OLDEST_WEBVIEW) {
            say("Lantern PDF needs a newer version of Android System WebView. Update it in your app store, then come back.\n\nInstalled: " + (version > 0 ? version : "none") + ". Needed: " + OLDEST_WEBVIEW + ".");
            return;
        }
        boolean test = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(test);
        frame.removeAllViews();
        try {
            web = new WebView(this);
        } catch (RuntimeException e) {
            say("Android System WebView is being updated. Tap here in a minute.");
            return;
        }
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings set = web.getSettings();
        set.setJavaScriptEnabled(true);
        set.setDomStorageEnabled(true);
        set.setAllowFileAccess(false);
        set.setAllowContentAccess(false);
        set.setBlockNetworkLoads(true);
        set.setSafeBrowsingEnabled(false);
        set.setGeolocationEnabled(false);
        // The invisible words in the reader lie exactly over the drawn ones, so nothing may make letters larger.
        set.setTextZoom(100);
        set.setMinimumFontSize(1);
        set.setMinimumLogicalFontSize(1);
        // This one would send words out of the app.
        set.setDisabledActionModeMenuItems(WebSettings.MENU_ITEM_WEB_SEARCH);
        web.setWebViewClient(new Client());
        web.addJavascriptInterface(files.forPage(this, web), "LanternPdf");
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.requestFocus();
        // After the page stopped twice, it starts without the last change.
        boolean careful = getPreferences(0).getBoolean("careful", false);
        getPreferences(0).edit().remove("careful").apply();
        web.loadUrl(Site.ORIGIN + (careful ? "/#careful" : "/"));
    }

    private void close() {
        if (web == null) return;
        files.pageGone();
        frame.removeView(web);
        web.destroy();
        web = null;
    }

    private static int webViewVersion() {
        PackageInfo info = WebView.getCurrentWebViewPackage();
        if (info == null || info.versionName == null) return 0;
        try {
            return Integer.parseInt(info.versionName.split("\\.")[0]);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private void say(String words) {
        TextView text = new TextView(this);
        text.setText(words);
        text.setTextColor(Color.WHITE);
        text.setTextSize(18);
        text.setGravity(Gravity.CENTER);
        int room = (int) (32 * getResources().getDisplayMetrics().density);
        text.setPadding(room, room, room, room);
        text.setOnClickListener(view -> open());
        frame.removeAllViews();
        frame.addView(text, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // Back

    /** The page closes what lies on top. With nothing to close, the app goes to the background and stays as it is. */
    void back() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("window.lanternPdf?.back() ?? false", did -> {
            if (!"true".equals(did)) moveTaskToBack(true);
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        back();
    }

    // The frame around the page

    @SuppressWarnings("deprecation")
    private void edgeToEdge() {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        window.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false);
        else window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        frame.setOnApplyWindowInsetsListener((view, all) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets in = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(in.left, in.top, in.right, in.bottom);
                paint();
                return WindowInsets.CONSUMED;
            }
            view.setPadding(all.getSystemWindowInsetLeft(), all.getSystemWindowInsetTop(), all.getSystemWindowInsetRight(), all.getSystemWindowInsetBottom());
            paint();
            return all.consumeSystemWindowInsets();
        });
        paint();
    }

    /** The colours of the upper and the lower edge of the page go on behind the clock and behind Android's own buttons. */
    void tint(int upper, int lower) {
        this.upper = upper;
        this.lower = lower;
        paint();
    }

    @SuppressWarnings("deprecation")
    private void paint() {
        frame.invalidate();
        boolean top = light(upper), foot = light(frame.getPaddingBottom() > 0 ? lower : upper);
        View decor = getWindow().getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            int status = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS, buttons = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = decor.getWindowInsetsController();
            if (bars != null) bars.setSystemBarsAppearance((top ? status : 0) | (foot ? buttons : 0), status | buttons);
            return;
        }
        int status = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR, buttons = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        decor.setSystemUiVisibility((decor.getSystemUiVisibility() & ~(status | buttons)) | (top ? status : 0) | (foot ? buttons : 0));
    }

    /** Whether dark signs can be read on it better than white ones. */
    private static boolean light(int colour) {
        return Color.luminance(colour) > 0.4;
    }

    private final class Frame extends FrameLayout {
        private final Paint foot = new Paint();

        Frame() {
            super(MainActivity.this);
            setWillNotDraw(false);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            canvas.drawColor(upper);
            foot.setColor(lower);
            canvas.drawRect(0, getHeight() - getPaddingBottom(), getWidth(), getHeight(), foot);
        }
    }

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return site.answer(request);
        }

        /** The page never goes anywhere else. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (Site.isOurs(request.getUrl())) return false;
            // The page asks for links itself. This one would be something else, and goes nowhere.
            return true;
        }

        /** Android closed the page, mostly because memory ran out. Without this it would close the app too. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view != web) return true;
            close();
            // Out of sight it would only be closed again. `onStart` opens a new one.
            if (!shown) return true;
            long now = SystemClock.elapsedRealtime();
            boolean again = now - died < 20_000;
            died = now;
            if (!again) {
                open();
                return true;
            }
            files.giveUp();
            getPreferences(0).edit().putBoolean("careful", true).apply();
            say("Lantern PDF stopped twice in a row. This phone may not have enough memory for all these pages.\n\nTap here to go on without your last change.");
            return true;
        }
    }
}
