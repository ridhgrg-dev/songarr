package com.github.ridhgrgdev.songarr.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.os.SystemClock;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.net.http.SslError;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import java.io.InputStream;
import java.net.URI;
import java.util.Locale;

public final class TvPlayerActivity extends Activity {
    private static final String SERVER_HINT = "http://192.168.1.10:8688";
    private static final String TV_PREFIX = "/__tv__/";

    private WebView webView;
    private View splashOverlay;
    private View menuOverlay;
    private Button firstMenuButton;
    private AlertDialog serverDialog;
    private String server = "";
    private boolean ambientEnabled = true;
    private long lastBackPressMs = 0L;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private boolean hasAudioFocus = false;
    private boolean wasPlaying = false;
    private boolean pausedByTransientFocusLoss = false;
    private boolean textInputActive = false;
    private MediaSession mediaSession;
    private OnBackInvokedCallback backInvokedCallback;

    private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener = change -> {
        if (change == AudioManager.AUDIOFOCUS_LOSS) {
            hasAudioFocus = false;
            pausedByTransientFocusLoss = false;
            runOnUiThread(() -> {
                setWebAudioVolume(1.0f);
                sendMediaCommand("pause");
            });
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            hasAudioFocus = false;
            pausedByTransientFocusLoss = wasPlaying;
            runOnUiThread(() -> sendMediaCommand("pause"));
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            runOnUiThread(() -> setWebAudioVolume(0.25f));
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            hasAudioFocus = true;
            boolean shouldResume = pausedByTransientFocusLoss;
            pausedByTransientFocusLoss = false;
            runOnUiThread(() -> {
                setWebAudioVolume(1.0f);
                if (shouldResume) {
                    sendMediaCommand("play");
                }
            });
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.rgb(8, 13, 29));

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        initMediaSession();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback = this::handleBack;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    backInvokedCallback
            );
        }

        server = getPreferences(MODE_PRIVATE).getString("server", "");
        ambientEnabled = getPreferences(MODE_PRIVATE).getBoolean("ambient", true);
        if (server.isEmpty()) {
            showServerDialog();
        } else {
            openWebView();
        }
    }

    private void initMediaSession() {
        try {
            mediaSession = new MediaSession(this, "SongArrTV");
            mediaSession.setFlags(
                    MediaSession.FLAG_HANDLES_MEDIA_BUTTONS |
                    MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
            );
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    runOnUiThread(() -> sendMediaCommand("play"));
                }

                @Override
                public void onPause() {
                    runOnUiThread(() -> sendMediaCommand("pause"));
                }

                @Override
                public void onSkipToNext() {
                    runOnUiThread(() -> sendMediaCommand("next"));
                }

                @Override
                public void onSkipToPrevious() {
                    runOnUiThread(() -> sendMediaCommand("previous"));
                }

                @Override
                public void onFastForward() {
                    runOnUiThread(() -> sendMediaCommand("fwd15"));
                }

                @Override
                public void onRewind() {
                    runOnUiThread(() -> sendMediaCommand("back15"));
                }

                @Override
                public void onSeekTo(long pos) {
                    runOnUiThread(() -> evalJs(
                            "window.songarrTvApp && window.songarrTvApp.seekTo && window.songarrTvApp.seekTo(" + (pos / 1000.0) + ");"
                    ));
                }

                @Override
                public void onStop() {
                    runOnUiThread(() -> {
                        sendMediaCommand("pause");
                        abandonMediaAudioFocus();
                        wasPlaying = false;
                        pausedByTransientFocusLoss = false;
                    });
                }
            });
            mediaSession.setActive(true);
        } catch (Exception ignored) {
        }
    }

    private final class TvJsBridge {
        @JavascriptInterface
        public void updateNowPlaying(String title, String artist, String album, boolean isPlaying, long positionMs, long durationMs) {
            runOnUiThread(() -> {
                boolean hasTrack = title != null && !title.isEmpty();
                boolean activePlaying = hasTrack && isPlaying;
                if (activePlaying && !wasPlaying) {
                    pausedByTransientFocusLoss = false;
                    requestMediaAudioFocus();
                } else if (!hasTrack) {
                    pausedByTransientFocusLoss = false;
                    abandonMediaAudioFocus();
                }
                wasPlaying = activePlaying;

                if (activePlaying) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }

                if (mediaSession == null) return;
                try {
                    if (hasTrack) {
                        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist == null ? "" : artist);
                        if (album != null && !album.isEmpty()) {
                            meta.putString(MediaMetadata.METADATA_KEY_ALBUM, album);
                        }
                        if (durationMs > 0) {
                            meta.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
                        }
                        mediaSession.setMetadata(meta.build());
                    } else {
                        mediaSession.setMetadata(null);
                    }
                    int state = !hasTrack
                            ? PlaybackState.STATE_STOPPED
                            : (isPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED);
                    long actions = hasTrack
                            ? (PlaybackState.ACTION_PLAY |
                               PlaybackState.ACTION_PAUSE |
                               PlaybackState.ACTION_PLAY_PAUSE |
                               PlaybackState.ACTION_SKIP_TO_NEXT |
                               PlaybackState.ACTION_SKIP_TO_PREVIOUS |
                               PlaybackState.ACTION_FAST_FORWARD |
                               PlaybackState.ACTION_REWIND |
                               PlaybackState.ACTION_SEEK_TO |
                               PlaybackState.ACTION_STOP)
                            : 0L;
                    long pos = positionMs >= 0 ? positionMs : PlaybackState.PLAYBACK_POSITION_UNKNOWN;
                    PlaybackState pb = new PlaybackState.Builder()
                            .setActions(actions)
                            .setState(state, pos, activePlaying ? 1.0f : 0.0f)
                            .build();
                    mediaSession.setPlaybackState(pb);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void openServerDialog() {
            runOnUiThread(TvPlayerActivity.this::showServerDialog);
        }

        @JavascriptInterface
        public boolean isAmbientEnabled() {
            return ambientEnabled;
        }

        @JavascriptInterface
        public void setAmbientEnabled(boolean enabled) {
            runOnUiThread(() -> {
                ambientEnabled = enabled;
                getPreferences(MODE_PRIVATE).edit().putBoolean("ambient", ambientEnabled).apply();
                evalJs("window.songarrTvRemote && window.songarrTvRemote.setAmbient(" + ambientEnabled + ");");
                rebuildMenuOverlay();
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception ignored) {
                return "1.0.1";
            }
        }

        @JavascriptInterface
        public void setTextInputActive(boolean active) {
            textInputActive = active;
        }

        @JavascriptInterface
        public void tapAt(float normX, float normY) {
            runOnUiThread(() -> {
                if (webView == null) return;
                int w = webView.getWidth();
                int h = webView.getHeight();
                if (w <= 0 || h <= 0) return;
                float x = Math.max(1f, Math.min(w - 1f, normX * w));
                float y = Math.max(1f, Math.min(h - 1f, normY * h));
                long downTime = SystemClock.uptimeMillis();
                MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
                webView.dispatchTouchEvent(down);
                down.recycle();
                webView.postDelayed(() -> {
                    if (webView == null) return;
                    long upTime = SystemClock.uptimeMillis();
                    MotionEvent up = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, x, y, 0);
                    webView.dispatchTouchEvent(up);
                    up.recycle();
                }, 25L);
            });
        }
    }

    @SuppressWarnings("deprecation")
    private void requestMediaAudioFocus() {
        if (audioManager == null || hasAudioFocus) return;
        try {
            int result;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build();
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                            .setAudioAttributes(attrs)
                            .setWillPauseWhenDucked(false)
                            .setOnAudioFocusChangeListener(audioFocusChangeListener)
                            .build();
                }
                result = audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                result = audioManager.requestAudioFocus(
                        audioFocusChangeListener,
                        AudioManager.STREAM_MUSIC,
                        AudioManager.AUDIOFOCUS_GAIN
                );
            }
            hasAudioFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonMediaAudioFocus() {
        if (audioManager == null || !hasAudioFocus) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest != null) {
                    audioManager.abandonAudioFocusRequest(audioFocusRequest);
                }
            } else {
                audioManager.abandonAudioFocus(audioFocusChangeListener);
            }
        } catch (Exception ignored) {
        }
        hasAudioFocus = false;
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

    private boolean isTvUrl(Uri url) {
        if (!isSameServer(url)) return false;
        String path = url.getPath();
        return path != null && path.startsWith(TV_PREFIX);
    }

    private static String mimeTypeFor(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".js")) return "application/javascript";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    private WebResourceResponse serveTvAsset(Uri url) {
        if (!isSameServer(url)) return null;
        String path = url.getPath();
        if (path == null || !path.startsWith(TV_PREFIX)) return null;
        String rel = path.substring(TV_PREFIX.length());
        if (rel.isEmpty() || rel.endsWith("/")) rel = "index.html";
        if (rel.contains("..") || rel.contains("/")) return null;
        try {
            InputStream stream = getAssets().open("tv/" + rel);
            return new WebResourceResponse(mimeTypeFor(rel), "utf-8", stream);
        } catch (Exception ex) {
            return null;
        }
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density);
    }

    private View buildSplashOverlay() {
        LinearLayout splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setBackgroundColor(Color.rgb(8, 13, 29));

        int iconRes = getResources().getIdentifier("songarr", "drawable", getPackageName());
        if (iconRes != 0) {
            ImageView logo = new ImageView(this);
            logo.setImageResource(iconRes);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(96), dp(96));
            lp.bottomMargin = dp(16);
            splash.addView(logo, lp);
        }

        TextView title = new TextView(this);
        title.setText("SongArr");
        title.setTextColor(Color.rgb(242, 247, 255));
        title.setTextSize(28f);
        title.setGravity(Gravity.CENTER);
        splash.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Connecting to " + server + "…");
        sub.setTextColor(Color.rgb(183, 199, 228));
        sub.setTextSize(14f);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subLp.topMargin = dp(6);
        subLp.bottomMargin = dp(18);
        splash.addView(sub, subLp);

        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        splash.addView(spinner);

        return splash;
    }

    private Button makeMenuButton(String label, Runnable action) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextColor(Color.rgb(242, 247, 255));
        btn.setTextSize(16f);
        btn.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        btn.setPadding(dp(18), dp(12), dp(18), dp(12));
        btn.setFocusable(true);

        GradientDrawable normalBg = new GradientDrawable();
        normalBg.setColor(Color.argb(26, 255, 255, 255));
        normalBg.setCornerRadius(dp(12));
        normalBg.setStroke(dp(1), Color.argb(40, 184, 211, 255));

        GradientDrawable focusedBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[] { Color.rgb(56, 189, 248), Color.rgb(129, 140, 248) }
        );
        focusedBg.setCornerRadius(dp(12));
        focusedBg.setStroke(dp(2), Color.argb(225, 255, 255, 255));

        btn.setBackground(normalBg);
        btn.setOnFocusChangeListener((v, hasFocus) -> {
            btn.setBackground(hasFocus ? focusedBg : normalBg);
            btn.setTextColor(hasFocus ? Color.WHITE : Color.rgb(226, 232, 240));
        });
        btn.setOnClickListener(v -> {
            hideMenuOverlay();
            action.run();
        });

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(8);
        btn.setLayoutParams(lp);
        return btn;
    }

    private View buildMenuOverlay() {
        FrameLayout scrim = new FrameLayout(this);
        scrim.setBackgroundColor(Color.argb(190, 4, 7, 16));
        scrim.setVisibility(View.GONE);
        scrim.setClickable(true);
        scrim.setOnClickListener(v -> hideMenuOverlay());

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24), dp(22), dp(24), dp(22));
        GradientDrawable panelBg = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[] { Color.argb(246, 24, 36, 66), Color.argb(250, 10, 16, 32) }
        );
        panelBg.setCornerRadius(dp(22));
        panelBg.setStroke(dp(1), Color.argb(76, 157, 234, 255));
        panel.setBackground(panelBg);

        TextView header = new TextView(this);
        header.setText("SongArr Fire TV");
        header.setTextColor(Color.WHITE);
        header.setTextSize(22f);
        LinearLayout.LayoutParams hLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hLp.bottomMargin = dp(4);
        panel.addView(header, hLp);

        TextView sub = new TextView(this);
        sub.setText(server + "  ·  Press Back to close");
        sub.setTextColor(Color.rgb(183, 199, 228));
        sub.setTextSize(12f);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sLp.bottomMargin = dp(16);
        panel.addView(sub, sLp);

        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);

        firstMenuButton = makeMenuButton("Home", () -> openTab("/"));
        list.addView(firstMenuButton);
        list.addView(makeMenuButton("Discover", () -> openTab("/discover")));
        list.addView(makeMenuButton("Library", () -> openTab("/library")));
        list.addView(makeMenuButton("Playlists", () -> openTab("/playlists")));
        list.addView(makeMenuButton("Requests", () -> openTab("/requests")));
        list.addView(makeMenuButton("Search", () -> openTab("search")));
        list.addView(makeMenuButton("Now Playing (Couch Mode)", () -> openTab("nowPlaying")));
        list.addView(makeMenuButton("Play / Pause", () -> sendMediaCommand("toggle")));
        list.addView(makeMenuButton("Settings", () -> openTab("/settings")));
        list.addView(makeMenuButton("Profile", () -> openTab("/profile")));
        list.addView(makeMenuButton("Ambient Couch Mode (" + (ambientEnabled ? "ON" : "OFF") + ")", () -> {
            ambientEnabled = !ambientEnabled;
            getPreferences(MODE_PRIVATE).edit().putBoolean("ambient", ambientEnabled).apply();
            evalJs("window.songarrTvRemote && window.songarrTvRemote.setAmbient(" + ambientEnabled + ");");
            Toast.makeText(this, "Ambient Couch Mode: " + (ambientEnabled ? "ON" : "OFF"), Toast.LENGTH_SHORT).show();
            rebuildMenuOverlay();
        }));
        list.addView(makeMenuButton("Reload SongArr", () -> {
            if (webView != null) {
                webView.clearCache(true);
                webView.loadUrl(server + "/");
            }
        }));
        list.addView(makeMenuButton("Change Server…", this::showServerDialog));

        scroll.addView(list);
        panel.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        FrameLayout.LayoutParams panelLp = new FrameLayout.LayoutParams(dp(390), ViewGroup.LayoutParams.WRAP_CONTENT);
        panelLp.gravity = Gravity.CENTER;
        panelLp.topMargin = dp(28);
        panelLp.bottomMargin = dp(28);
        scrim.addView(panel, panelLp);
        return scrim;
    }

    private void rebuildMenuOverlay() {
        if (menuOverlay == null || !(menuOverlay.getParent() instanceof FrameLayout)) return;
        FrameLayout root = (FrameLayout) menuOverlay.getParent();
        root.removeView(menuOverlay);
        menuOverlay = buildMenuOverlay();
        root.addView(menuOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void showMenuOverlay() {
        if (menuOverlay == null) return;
        if (webView != null) {
            webView.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            webView.setFocusable(false);
        }
        menuOverlay.setVisibility(View.VISIBLE);
        if (firstMenuButton != null) {
            firstMenuButton.post(() -> firstMenuButton.requestFocus());
        }
    }

    private void hideMenuOverlay() {
        if (menuOverlay != null) menuOverlay.setVisibility(View.GONE);
        if (webView != null) {
            webView.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
            webView.setFocusable(true);
            webView.requestFocus();
        }
    }

    private boolean isMenuOpen() {
        return menuOverlay != null && menuOverlay.getVisibility() == View.VISIBLE;
    }

    private void hideSplash() {
        final View splash = splashOverlay;
        if (splash != null && splash.getVisibility() == View.VISIBLE) {
            splash.animate()
                    .alpha(0f)
                    .setDuration(200)
                    .withEndAction(() -> splash.setVisibility(View.GONE))
                    .start();
        }
    }

    private void openWebView() {
        if (webView != null) {
            if (webView.getParent() instanceof ViewGroup) {
                ((ViewGroup) webView.getParent()).removeView(webView);
            }
            webView.destroy();
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(8, 13, 29));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(8, 13, 29));
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.addJavascriptInterface(new TvJsBridge(), "SongArrTV");

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        String ua = settings.getUserAgentString();
        if (ua != null && !ua.contains("SongArrFireTV")) {
            settings.setUserAgentString(ua + " SongArrFireTV");
        }
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse asset = serveTvAsset(request.getUrl());
                return asset != null ? asset : super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri url = request.getUrl();
                if (isSameServer(url)) return false;
                if (url != null && ("http".equalsIgnoreCase(url.getScheme()) || "https".equalsIgnoreCase(url.getScheme()))) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url));
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                super.onPageCommitVisible(view, url);
                Uri parsed = url != null ? Uri.parse(url) : null;
                if (isSameServer(parsed)) {
                    injectTvAdapter(view);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                Uri parsed = url != null ? Uri.parse(url) : null;
                if (isSameServer(parsed)) {
                    injectTvAdapter(view);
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

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                hideSplash();
                Toast.makeText(
                        TvPlayerActivity.this,
                        "TLS certificate error for " + server + " — use HTTP on LAN or a trusted HTTPS certificate",
                        Toast.LENGTH_LONG
                ).show();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Toast.makeText(TvPlayerActivity.this, "Reloading SongArr player…", Toast.LENGTH_SHORT).show();
                openWebView();
                return true;
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        menuOverlay = buildMenuOverlay();
        root.addView(menuOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        splashOverlay = buildSplashOverlay();
        root.addView(splashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        webView.loadUrl(server + "/");
        webView.requestFocus();

        final View splash = splashOverlay;
        root.postDelayed(() -> {
            if (splashOverlay == splash) hideSplash();
        }, 3500);
    }

    private void injectTvAdapter(WebView view) {
        if (view == null) return;
        String js = "(function(){"
                + "if(!document.getElementById('songarr-tv-adapter-css')){"
                + "var l=document.createElement('link');"
                + "l.id='songarr-tv-adapter-css';l.rel='stylesheet';l.href='" + TV_PREFIX + "tv-adapter.css';"
                + "(document.head||document.documentElement).appendChild(l);"
                + "}"
                + "if(!document.getElementById('songarr-tv-adapter-js')){"
                + "var s=document.createElement('script');"
                + "s.id='songarr-tv-adapter-js';s.src='" + TV_PREFIX + "tv-adapter.js';"
                + "s.onload=function(){window.songarrTvRemote&&window.songarrTvRemote.setAmbient(" + ambientEnabled + ");};"
                + "(document.head||document.documentElement).appendChild(s);"
                + "}else if(window.songarrTvRemote){"
                + "window.songarrTvRemote.setAmbient(" + ambientEnabled + ");"
                + "}"
                + "})();";
        view.evaluateJavascript(js, null);
    }

    private void evalJs(String js) {
        if (webView != null) {
            webView.evaluateJavascript(js, null);
        }
    }

    private void openTab(String tab) {
        String safe = tab.replace("'", "");
        evalJs("window.songarrTvRemote && window.songarrTvRemote.touch();" +
                "window.songarrTvApp && window.songarrTvApp.openTab('" + safe + "');");
    }

    private void sendMediaCommand(String cmd) {
        String safe = cmd.replace("'", "");
        evalJs("window.songarrTvRemote && window.songarrTvRemote.touch();" +
                "window.songarrTvApp && window.songarrTvApp.media('" + safe + "');");
    }

    private void setWebAudioVolume(float volume) {
        float clamped = Math.max(0.0f, Math.min(1.0f, volume));
        evalJs("(function(){var a=document.querySelector('audio');if(a)a.volume=" + clamped + ";})();");
    }

    private void showServerDialog() {
        if (serverDialog != null && serverDialog.isShowing()) {
            serverDialog.dismiss();
        }
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_DONE);
        input.setHint(SERVER_HINT);
        input.setText(server);
        input.setSelection(input.getText().length());

        FrameLayout container = new FrameLayout(this);
        int pad = dp(24);
        container.setPadding(pad, pad / 2, pad, 0);
        container.addView(input);

        boolean initialSetup = server.isEmpty();
        AlertDialog.Builder builder = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("SongArr Server Address")
                .setMessage("Enter your SongArr server URL (HTTP on LAN or HTTPS).")
                .setView(container)
                .setPositiveButton("Connect", null);
        if (initialSetup) {
            builder.setCancelable(false);
            builder.setNegativeButton("Exit", (d, which) -> finish());
        } else {
            builder.setNegativeButton("Cancel", null);
        }
        AlertDialog dialog = builder.create();
        serverDialog = dialog;
        Runnable submitAction = () -> {
            String normalized = normalizeOrigin(input.getText().toString());
            if (normalized.isEmpty()) {
                input.setError("Enter a valid http:// or https:// server address.");
                return;
            }
            server = normalized;
            getPreferences(MODE_PRIVATE).edit().putString("server", server).apply();
            dialog.dismiss();
            openWebView();
        };
        input.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE ||
                    (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN)) {
                submitAction.run();
                return true;
            }
            return false;
        });
        dialog.setOnShowListener(ev -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(btn -> submitAction.run()));
        dialog.setOnDismissListener(d -> {
            if (serverDialog == dialog) serverDialog = null;
        });
        dialog.show();
    }

    private void sendTvRemoteKey(String key, boolean isRepeat) {
        evalJs("window.songarrTvRemote && window.songarrTvRemote.onKey && window.songarrTvRemote.onKey('" + key + "'," + isRepeat + ");");
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        int action = event.getAction();
        boolean isDpadNav =
                code == KeyEvent.KEYCODE_DPAD_UP ||
                code == KeyEvent.KEYCODE_DPAD_DOWN ||
                code == KeyEvent.KEYCODE_DPAD_LEFT ||
                code == KeyEvent.KEYCODE_DPAD_RIGHT;
        boolean isSelectKey =
                code == KeyEvent.KEYCODE_DPAD_CENTER ||
                code == KeyEvent.KEYCODE_ENTER ||
                code == KeyEvent.KEYCODE_NUMPAD_ENTER;
        boolean interceptDpad = !isMenuOpen() && webView != null && !textInputActive && (isDpadNav || isSelectKey);
        boolean handledShortcut =
                code == KeyEvent.KEYCODE_MENU ||
                interceptDpad ||
                (!isMenuOpen() && (
                        code == KeyEvent.KEYCODE_SEARCH ||
                        code == KeyEvent.KEYCODE_INFO ||
                        code == KeyEvent.KEYCODE_BOOKMARK ||
                        code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
                        code == KeyEvent.KEYCODE_MEDIA_PLAY ||
                        code == KeyEvent.KEYCODE_MEDIA_PAUSE ||
                        code == KeyEvent.KEYCODE_MEDIA_STOP ||
                        code == KeyEvent.KEYCODE_MEDIA_NEXT ||
                        code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD ||
                        code == KeyEvent.KEYCODE_MEDIA_PREVIOUS ||
                        code == KeyEvent.KEYCODE_MEDIA_REWIND
                ));

        if (action == KeyEvent.ACTION_UP) {
            if (handledShortcut) return true;
            return super.dispatchKeyEvent(event);
        }

        if (action == KeyEvent.ACTION_DOWN) {
            if (code == KeyEvent.KEYCODE_MENU) {
                if (event.getRepeatCount() == 0) {
                    if (isMenuOpen()) hideMenuOverlay();
                    else showMenuOverlay();
                }
                return true;
            }
            if (isMenuOpen()) {
                return super.dispatchKeyEvent(event);
            }
            if (interceptDpad) {
                boolean rep = event.getRepeatCount() > 0;
                if (code == KeyEvent.KEYCODE_DPAD_UP) {
                    sendTvRemoteKey("up", rep);
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_DOWN) {
                    sendTvRemoteKey("down", rep);
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_LEFT) {
                    sendTvRemoteKey("left", rep);
                    return true;
                }
                if (code == KeyEvent.KEYCODE_DPAD_RIGHT) {
                    sendTvRemoteKey("right", rep);
                    return true;
                }
                if (isSelectKey) {
                    if (!rep) sendTvRemoteKey("select", false);
                    return true;
                }
            }
            if (code == KeyEvent.KEYCODE_SEARCH) {
                if (event.getRepeatCount() == 0) openTab("search");
                return true;
            }
            if (code == KeyEvent.KEYCODE_INFO || code == KeyEvent.KEYCODE_BOOKMARK) {
                if (event.getRepeatCount() == 0) openTab("nowPlaying");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                if (event.getRepeatCount() == 0) sendMediaCommand("toggle");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PLAY) {
                if (event.getRepeatCount() == 0) sendMediaCommand("play");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PAUSE || code == KeyEvent.KEYCODE_MEDIA_STOP) {
                if (event.getRepeatCount() == 0) sendMediaCommand("pause");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_NEXT) {
                if (event.getRepeatCount() == 0) sendMediaCommand("next");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                if (event.getRepeatCount() == 0) sendMediaCommand("fwd15");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
                if (event.getRepeatCount() == 0) sendMediaCommand("previous");
                return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_REWIND) {
                if (event.getRepeatCount() == 0) sendMediaCommand("back15");
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void handleBack() {
        if (isMenuOpen()) {
            hideMenuOverlay();
            return;
        }
        if (webView != null) {
            webView.evaluateJavascript(
                    "Boolean(window.songarrTvApp && window.songarrTvApp.back())",
                    res -> {
                        if ("true".equals(res)) return;
                        if (webView != null && webView.canGoBack()) {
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
        finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (wasPlaying) {
            sendMediaCommand("pause");
        }
        abandonMediaAudioFocus();
        wasPlaying = false;
        pausedByTransientFocusLoss = false;
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onDestroy() {
        if (serverDialog != null && serverDialog.isShowing()) {
            try {
                serverDialog.dismiss();
            } catch (Exception ignored) {
            }
            serverDialog = null;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backInvokedCallback != null) {
            try {
                getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backInvokedCallback);
            } catch (Exception ignored) {
            }
            backInvokedCallback = null;
        }
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Exception ignored) {
            }
            mediaSession = null;
        }
        abandonMediaAudioFocus();
        if (webView != null) {
            if (webView.getParent() instanceof ViewGroup) {
                ((ViewGroup) webView.getParent()).removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
