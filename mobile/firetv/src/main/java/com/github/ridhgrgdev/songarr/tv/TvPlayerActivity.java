package com.github.ridhgrgdev.songarr.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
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
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public final class TvPlayerActivity extends Activity {
    private static final String DEFAULT_SERVER = "http://10.0.0.127:8688";

    private WebView webView;
    private View splashOverlay;
    private String server = "";
    private String tvEnhanceJs = "";
    private long lastBackPressMs = 0L;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setBackgroundColor(Color.rgb(5, 8, 16));

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        requestMediaAudioFocus();

        tvEnhanceJs = loadAssetText("tv_enhance.js");
        server = getPreferences(MODE_PRIVATE).getString("server", "");
        if (server.isEmpty()) {
            server = DEFAULT_SERVER;
            getPreferences(MODE_PRIVATE).edit().putString("server", server).apply();
        }
        openWebView();
    }

    private String loadAssetText(String name) {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(getAssets().open(name), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
        } catch (Exception ignored) {
            // Fallback: empty script if asset missing
        }
        return sb.toString();
    }

    private void requestMediaAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setWillPauseWhenDucked(false)
                        .setOnAudioFocusChangeListener(change -> {
                            if (change == AudioManager.AUDIOFOCUS_LOSS ||
                                    change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                                evalJs("var a=document.querySelector('audio');if(a&&!a.paused)a.pause();");
                            }
                        })
                        .build();
                audioManager.requestAudioFocus(audioFocusRequest);
            }
        } catch (Exception ignored) {
            // Non-critical
        }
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

    private View buildSplashOverlay() {
        LinearLayout splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setBackgroundColor(Color.rgb(5, 8, 16));

        int iconRes = getResources().getIdentifier("songarr", "drawable", getPackageName());
        if (iconRes != 0) {
            ImageView logo = new ImageView(this);
            logo.setImageResource(iconRes);
            int size = (int) (96 * getResources().getDisplayMetrics().density);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
            lp.bottomMargin = (int) (16 * getResources().getDisplayMetrics().density);
            splash.addView(logo, lp);
        }

        TextView title = new TextView(this);
        title.setText("SongArr");
        title.setTextColor(Color.rgb(241, 245, 249));
        title.setTextSize(26f);
        title.setGravity(Gravity.CENTER);
        splash.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Connecting to " + server + "…");
        sub.setTextColor(Color.rgb(148, 163, 184));
        sub.setTextSize(14f);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subLp.topMargin = (int) (6 * getResources().getDisplayMetrics().density);
        subLp.bottomMargin = (int) (18 * getResources().getDisplayMetrics().density);
        splash.addView(sub, subLp);

        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        splash.addView(spinner);

        return splash;
    }

    private void hideSplash() {
        if (splashOverlay != null && splashOverlay.getVisibility() == View.VISIBLE) {
            splashOverlay.animate()
                    .alpha(0f)
                    .setDuration(220)
                    .withEndAction(() -> {
                        if (splashOverlay != null) splashOverlay.setVisibility(View.GONE);
                    })
                    .start();
        }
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
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 SongArrTV/0.2.0");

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
                if (!tvEnhanceJs.isEmpty()) {
                    view.evaluateJavascript(tvEnhanceJs, null);
                }
                hideSplash();
                view.requestFocus();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    hideSplash();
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

        splashOverlay = buildSplashOverlay();
        root.addView(splashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        webView.loadUrl(server + "/");
        webView.requestFocus();

        // Fallback hide splash in case a subresource delays onPageFinished
        root.postDelayed(this::hideSplash, 4500);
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
                "Play / Pause",
                "Clear Cache & Reload",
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
                        case 6: evalJs("window.__songarrTvPlayPause && window.__songarrTvPlayPause();"); break;
                        case 7:
                            if (webView != null) {
                                webView.clearCache(true);
                                webView.reload();
                            }
                            break;
                        case 8: showServerDialog(); break;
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
                evalJs("window.__songarrTvPlayPause ? window.__songarrTvPlayPause() : (function(){var b=document.querySelector('button[aria-label=\"Play\"],button[aria-label=\"Pause\"]');if(b)b.click();})();");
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
        if (webView != null) {
            // If a modal is open, close it first; otherwise go back in history
            webView.evaluateJavascript(
                    "(function(){var d=document.querySelector('dialog[open]');if(d){d.close();return 'closed';}return 'none';})()",
                    res -> {
                        if ("\"closed\"".equals(res)) return;
                        if (webView.canGoBack()) {
                            webView.goBack();
                            return;
                        }
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 2000L) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(
                                    this,
                                    "Press Back again to exit SongArr (or Menu for quick nav)",
                                    Toast.LENGTH_SHORT
                            ).show();
                        }
                    }
            );
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (audioManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
            try {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
            } catch (Exception ignored) {
            }
        }
        if (webView != null) {
            ((ViewGroup) webView.getParent()).removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
