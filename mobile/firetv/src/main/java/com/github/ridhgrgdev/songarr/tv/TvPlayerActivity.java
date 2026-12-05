package com.github.ridhgrgdev.songarr.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.net.URI;
import java.util.Locale;

public final class TvPlayerActivity extends Activity {
    private static final String DEFAULT_SERVER = "http://10.0.0.127:8688";

    private WebView webView;
    private String server = "";
    private long lastBackPressMs = 0L;

    private static final String TV_ENHANCE_JS =
            "(function(){" +
            "if(window.__songarrTvInit)return;window.__songarrTvInit=true;" +
            "var st=document.createElement('style');" +
            "st.textContent='" +
            "*:focus,*:focus-visible{outline:3px solid #38bdf8 !important;outline-offset:2px !important;" +
            "box-shadow:0 0 0 6px rgba(56,189,248,0.28),0 0 22px rgba(139,92,246,0.35) !important;" +
            "border-radius:12px;transition:outline-color .12s ease,box-shadow .12s ease !important;}" +
            "body{font-size:17px !important;}" +
            ".musicseerr-bottom-nav{display:none !important;}" +
            "';" +
            "document.head.appendChild(st);" +
            "document.addEventListener('focusin',function(e){" +
            "  if(e.target&&e.target.scrollIntoView){" +
            "    try{e.target.scrollIntoView({behavior:'smooth',block:'center',inline:'nearest'});}catch(_){}" +
            "  }" +
            "},true);" +
            "})();";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setBackgroundColor(Color.rgb(5, 8, 16));

        server = getPreferences(MODE_PRIVATE).getString("server", "");
        if (server.isEmpty()) {
            server = DEFAULT_SERVER;
            getPreferences(MODE_PRIVATE).edit().putString("server", server).apply();
        }
        openWebView();
    }

    private static String normalizeOrigin(String value) {
        try {
            String trimmed = value.trim();
            if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
                trimmed = "http://" + trimmed;
            }
            URI url = URI.create(trimmed);
            String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase(Locale.ROOT);
            if ((!"http".equals(scheme) && !"https".equals(scheme)) || url.getHost() == null ||
                    url.getRawUserInfo() != null || url.getRawQuery() != null ||
                    url.getRawFragment() != null || url.getPort() > 65535) {
                return "";
            }
            boolean defaultPort = ("http".equals(scheme) && url.getPort() == 80) ||
                    ("https".equals(scheme) && url.getPort() == 443);
            String port = url.getPort() > 0 && !defaultPort ? ":" + url.getPort() : "";
            return scheme + "://" + url.getHost().toLowerCase(Locale.ROOT) + port;
        } catch (IllegalArgumentException ex) {
            return "";
        }
    }

    private boolean isSameServer(Uri url) {
        if (server.isEmpty() || url == null || url.getScheme() == null || url.getEncodedAuthority() == null) {
            return false;
        }
        return server.equals(normalizeOrigin(url.getScheme() + "://" + url.getEncodedAuthority()));
    }

    private void openWebView() {
        if (webView != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
            webView.destroy();
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(5, 8, 16));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(5, 8, 16));
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // Desktop-class viewport so full sidebar + Liquid Glass layout renders on 1080p/4K TV
        settings.setUserAgentString(
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 SongArrTV/0.1.0");

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                return !isSameServer(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                view.evaluateJavascript(TV_ENHANCE_JS, null);
                view.requestFocus();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    Toast.makeText(
                            TvPlayerActivity.this,
                            "Cannot reach " + server + " — press Menu to change server",
                            Toast.LENGTH_LONG
                    ).show();
                }
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        webView.loadUrl(server + "/");
        webView.requestFocus();
    }

    private void evalJs(String js) {
        if (webView != null) {
            webView.evaluateJavascript(js, null);
        }
    }

    private void navigateTo(String path) {
        String safe = path.replace("'", "");
        evalJs("(function(){var a=document.querySelector('a[href=\"" + safe + "\"]');if(a){a.click();}else{location.assign('" + safe + "');}})();");
    }

    private void showTvMenu() {
        String[] labels = new String[] {
                "Home",
                "Discover",
                "Library",
                "Playlists",
                "Requests & Trending Auto",
                "Settings",
                "Reload Page",
                "Change Server (" + server + ")"
        };
        new AlertDialog.Builder(this)
                .setTitle("SongArr Fire TV")
                .setItems(labels, (dialog, which) -> {
                    switch (which) {
                        case 0: navigateTo("/"); break;
                        case 1: navigateTo("/discover"); break;
                        case 2: navigateTo("/library"); break;
                        case 3: navigateTo("/playlists"); break;
                        case 4: navigateTo("/requests"); break;
                        case 5: navigateTo("/settings"); break;
                        case 6: if (webView != null) webView.reload(); break;
                        case 7: showServerDialog(); break;
                        default: break;
                    }
                })
                .show();
    }

    private void showServerDialog() {
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint(DEFAULT_SERVER);
        input.setText(server);

        FrameLayout container = new FrameLayout(this);
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        container.setPadding(pad, pad / 2, pad, 0);
        container.addView(input);

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("SongArr Server Address")
                .setMessage("Enter your SongArr server URL (HTTP on LAN or HTTPS).")
                .setView(container)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Connect", null)
                .create();
        dialog.setOnShowListener(ev -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(btn -> {
            String normalized = normalizeOrigin(input.getText().toString());
            if (normalized.isEmpty()) {
                input.setError("Enter a valid http:// or https:// server address.");
                return;
            }
            server = normalized;
            getPreferences(MODE_PRIVATE).edit().putString("server", server).apply();
            dialog.dismiss();
            openWebView();
        }));
        dialog.show();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_MENU) {
                showTvMenu();
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
                    code == KeyEvent.KEYCODE_MEDIA_PLAY ||
                    code == KeyEvent.KEYCODE_MEDIA_PAUSE) {
                evalJs("(function(){var b=document.querySelector('button[aria-label=\"Play\"],button[aria-label=\"Pause\"]');if(b){b.click();return;}var a=document.querySelector('audio');if(a){a.paused?a.play():a.pause();}})();");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_NEXT || code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                evalJs("document.querySelector('button[aria-label=\"Next track\"]')?.click();");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PREVIOUS || code == KeyEvent.KEYCODE_MEDIA_REWIND) {
                evalJs("document.querySelector('button[aria-label=\"Previous track\"]')?.click();");
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPressMs = now;
            Toast.makeText(this, "Press Back again to exit SongArr (or Menu for navigation)", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
