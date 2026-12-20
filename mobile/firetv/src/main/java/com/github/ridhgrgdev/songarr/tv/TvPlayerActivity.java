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
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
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
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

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
    private boolean audioFocusRegistered = false;
    private boolean wasPlaying = false;
    private boolean pausedByTransientFocusLoss = false;
    private boolean textInputActive = false;
    private MediaSession mediaSession;
    private OnBackInvokedCallback backInvokedCallback;
    private MediaPlayer mediaPlayer;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean activityStarted = false;
    private boolean nativePrepared = false;
    private boolean nativePlaying = false;
    private boolean nativePlayRequested = false;
    private long nativePendingSeekMs = 0L;
    private float nativePlaybackSpeed = 1.0f;
    private float nativeVolume = 1.0f;
    private int nativeSessionSeq = 0;
    private long lastDpadRepeatMs = 0L;
    private String lastMediaMetaKey = "";

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (mediaPlayer != null && nativePrepared && nativePlaying) {
                try {
                    double pos = Math.max(0, mediaPlayer.getCurrentPosition()) / 1000.0;
                    double dur = Math.max(0, mediaPlayer.getDuration()) / 1000.0;
                    notifyNativeAudio("timeupdate", pos, dur, "");
                } catch (Exception ignored) {
                }
                mainHandler.postDelayed(this, 1000L);
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener = change -> {
        if (change == AudioManager.AUDIOFOCUS_LOSS) {
            hasAudioFocus = false;
            audioFocusRegistered = false;
            pausedByTransientFocusLoss = false;
            runOnUiThread(() -> {
                setWebAudioVolume(1.0f);
                pauseForFocusLoss(false);
            });
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            hasAudioFocus = false;
            runOnUiThread(() -> pauseForFocusLoss(true));
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            runOnUiThread(() -> setWebAudioVolume(0.25f));
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            if (!audioFocusRegistered || !activityStarted) return;
            hasAudioFocus = true;
            boolean shouldResume = pausedByTransientFocusLoss;
            pausedByTransientFocusLoss = false;
            runOnUiThread(() -> {
                setWebAudioVolume(1.0f);
                if (shouldResume && activityStarted) {
                    sendMediaCommand("play");
                }
            });
        }
    };

    private void pauseForFocusLoss(boolean transientLoss) {
        boolean shouldResume = transientLoss && (mediaPlayer != null ? nativePlaying : wasPlaying);
        if (mediaPlayer != null) {
            pauseNativeAudio();
        } else {
            sendMediaCommand("pause");
        }
        pausedByTransientFocusLoss = shouldResume;
    }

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
                boolean activePlaying = hasTrack && isPlaying && activityStarted;
                if (activePlaying && !wasPlaying) {
                    pausedByTransientFocusLoss = false;
                    if (mediaPlayer == null) requestMediaAudioFocus();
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
                    String metaKey = hasTrack
                            ? (title + "\0" + (artist == null ? "" : artist) + "\0" + (album == null ? "" : album) + "\0" + durationMs)
                            : "";
                    if (!metaKey.equals(lastMediaMetaKey)) {
                        lastMediaMetaKey = metaKey;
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
                return "2.3.0";
            }
        }

        @JavascriptInterface
        public void flushCookies() {
            runOnUiThread(() -> {
                try {
                    CookieManager.getInstance().flush();
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void nativePlay(String streamPath, long startPosMs, float speed) {
            runOnUiThread(() -> startNativeAudio(streamPath, startPosMs, speed));
        }

        @JavascriptInterface
        public void nativePause() {
            runOnUiThread(TvPlayerActivity.this::pauseNativeAudio);
        }

        @JavascriptInterface
        public void nativeResume() {
            runOnUiThread(TvPlayerActivity.this::resumeNativeAudio);
        }

        @JavascriptInterface
        public void nativeSeekTo(long posMs) {
            runOnUiThread(() -> seekNativeAudio(posMs));
        }

        @JavascriptInterface
        public void nativeSetSpeed(float speed) {
            runOnUiThread(() -> setNativeAudioSpeed(speed));
        }

        @JavascriptInterface
        public void nativeStop() {
            runOnUiThread(TvPlayerActivity.this::stopNativeAudio);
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

    private void stopProgressTicker() {
        mainHandler.removeCallbacks(progressTicker);
    }

    private void startProgressTicker() {
        mainHandler.removeCallbacks(progressTicker);
        mainHandler.postDelayed(progressTicker, 1000L);
    }

    private void notifyNativeAudio(String event, double posSec, double durSec, String detail) {
        String safeEvent = event == null ? "" : event.replace("'", "");
        String safeDetail = detail == null ? "" : detail.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ");
        evalJs("window.songarrTvApp && window.songarrTvApp._onNativeAudio && window.songarrTvApp._onNativeAudio('"
                + safeEvent + "'," + posSec + "," + durSec + ",'" + safeDetail + "');");
    }

    private void releaseMediaPlayer() {
        stopProgressTicker();
        nativePrepared = false;
        nativePlaying = false;
        nativePlayRequested = false;
        MediaPlayer mp = mediaPlayer;
        mediaPlayer = null;
        if (mp != null) {
            try {
                mp.setOnPreparedListener(null);
                mp.setOnCompletionListener(null);
                mp.setOnErrorListener(null);
                mp.setOnInfoListener(null);
                if (mp.isPlaying()) mp.stop();
            } catch (Exception ignored) {
            }
            try {
                mp.reset();
            } catch (Exception ignored) {
            }
            try {
                mp.release();
            } catch (Exception ignored) {
            }
        }
    }

    private String resolveStreamUrl(String streamPath) {
        if (streamPath == null || streamPath.trim().isEmpty()) return "";
        String trimmed = streamPath.trim();
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            return isSameServer(Uri.parse(trimmed)) ? trimmed : "";
        }
        if (trimmed.startsWith("/") && !server.isEmpty()) {
            return server + trimmed;
        }
        return "";
    }

    private void startNativeAudio(String streamPath, long startPosMs, float speed) {
        final int seq = ++nativeSessionSeq;
        releaseMediaPlayer();

        String fullUrl = resolveStreamUrl(streamPath);
        if (fullUrl.isEmpty()) {
            notifyNativeAudio("error", 0, 0, "Invalid stream URL");
            return;
        }

        nativePendingSeekMs = Math.max(0L, startPosMs);
        nativePlaybackSpeed = (speed >= 0.5f && speed <= 2.0f) ? speed : 1.0f;
        nativePlayRequested = activityStarted;

        String cookie = null;
        try {
            cookie = CookieManager.getInstance().getCookie(fullUrl);
            if ((cookie == null || cookie.isEmpty()) && !server.isEmpty()) {
                cookie = CookieManager.getInstance().getCookie(server);
            }
        } catch (Exception ignored) {
        }

        Map<String, String> headers = new HashMap<>();
        headers.put("User-Agent", "SongArrFireTV");
        if (cookie != null && !cookie.isEmpty()) {
            headers.put("Cookie", cookie);
        }

        MediaPlayer mp = new MediaPlayer();
        mediaPlayer = mp;
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            mp.setAudioAttributes(attrs);
            mp.setVolume(nativeVolume, nativeVolume);

            mp.setOnPreparedListener(preparedMp -> {
                if (seq != nativeSessionSeq || mediaPlayer != preparedMp) return;
                nativePrepared = true;
                try {
                    if (nativePendingSeekMs > 0L) {
                        int durMs = preparedMp.getDuration();
                        int target = durMs > 0 ? (int) Math.min(nativePendingSeekMs, Math.max(0, durMs - 250)) : (int) nativePendingSeekMs;
                        if (target > 0) preparedMp.seekTo(target);
                    }
                    nativePendingSeekMs = 0L;
                    startPreparedNativeAudio();
                } catch (Exception ex) {
                    nativePlaying = false;
                    nativePlayRequested = false;
                    notifyNativeAudio("error", 0, 0, ex.getMessage() != null ? ex.getMessage() : "Start failed");
                }
            });

            mp.setOnCompletionListener(doneMp -> {
                if (seq != nativeSessionSeq || mediaPlayer != doneMp) return;
                nativePlaying = false;
                nativePlayRequested = false;
                stopProgressTicker();
                double dur = 0;
                try {
                    dur = Math.max(0, doneMp.getDuration()) / 1000.0;
                } catch (Exception ignored) {
                }
                notifyNativeAudio("ended", dur, dur, "");
            });

            mp.setOnInfoListener((infoMp, what, extra) -> {
                if (seq != nativeSessionSeq || mediaPlayer != infoMp) return false;
                double pos = 0;
                double dur = 0;
                try {
                    if (nativePrepared) {
                        pos = Math.max(0, infoMp.getCurrentPosition()) / 1000.0;
                        dur = Math.max(0, infoMp.getDuration()) / 1000.0;
                    }
                } catch (Exception ignored) {
                }
                if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START && nativePlayRequested) {
                    notifyNativeAudio("waiting", pos, dur, "");
                } else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END && nativePlaying) {
                    notifyNativeAudio("playing", pos, dur, "");
                }
                return false;
            });

            mp.setOnErrorListener((errMp, what, extra) -> {
                if (seq != nativeSessionSeq || mediaPlayer != errMp) return true;
                nativePlaying = false;
                nativePrepared = false;
                nativePlayRequested = false;
                stopProgressTicker();
                notifyNativeAudio("error", what, extra, "MediaPlayer error (" + what + "/" + extra + ")");
                return true;
            });

            mp.setDataSource(TvPlayerActivity.this, Uri.parse(fullUrl), headers);
            mp.prepareAsync();
            notifyNativeAudio(nativePlayRequested ? "waiting" : "pause", 0, 0, "");
        } catch (Exception ex) {
            releaseMediaPlayer();
            notifyNativeAudio("error", 0, 0, ex.getMessage() != null ? ex.getMessage() : "Could not open stream");
        }
    }

    private void pauseNativeAudio() {
        nativePlayRequested = false;
        nativePlaying = false;
        pausedByTransientFocusLoss = false;
        stopProgressTicker();
        if (mediaPlayer == null) return;

        double pos = -1;
        double dur = 0;
        if (nativePrepared) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.pause();
                }
                pos = Math.max(0, mediaPlayer.getCurrentPosition()) / 1000.0;
                dur = Math.max(0, mediaPlayer.getDuration()) / 1000.0;
            } catch (Exception ignored) {
            }
        }
        notifyNativeAudio("pause", pos, dur, "");
    }

    private void resumeNativeAudio() {
        if (mediaPlayer == null || !activityStarted) {
            notifyNativeAudio("pause", -1, 0, "");
            return;
        }
        nativePlayRequested = true;
        if (!nativePrepared) {
            notifyNativeAudio("waiting", -1, 0, "");
            return;
        }
        try {
            startPreparedNativeAudio();
        } catch (Exception ex) {
            nativePlayRequested = false;
            nativePlaying = false;
            notifyNativeAudio("error", 0, 0, ex.getMessage() != null ? ex.getMessage() : "Resume failed");
        }
    }

    private void startPreparedNativeAudio() {
        if (!activityStarted || !nativePlayRequested) return;
        requestMediaAudioFocus();
        if (!hasAudioFocus) {
            pauseNativeAudio();
            return;
        }
        mediaPlayer.start();
        nativePlaying = true;
        setNativeAudioSpeed(nativePlaybackSpeed);
        double pos = Math.max(0, mediaPlayer.getCurrentPosition()) / 1000.0;
        double dur = Math.max(0, mediaPlayer.getDuration()) / 1000.0;
        notifyNativeAudio("playing", pos, dur, "");
        startProgressTicker();
    }

    private void seekNativeAudio(long posMs) {
        if (mediaPlayer != null && nativePrepared) {
            try {
                int durMs = mediaPlayer.getDuration();
                int target = durMs > 0
                        ? (int) Math.max(0L, Math.min(posMs, durMs))
                        : (int) Math.max(0L, posMs);
                mediaPlayer.seekTo(target);
                double pos = target / 1000.0;
                double dur = Math.max(0, durMs) / 1000.0;
                notifyNativeAudio("seeked", pos, dur, "");
            } catch (Exception ignored) {
            }
        } else {
            nativePendingSeekMs = Math.max(0L, posMs);
        }
    }

    private void setNativeAudioSpeed(float speed) {
        nativePlaybackSpeed = (speed >= 0.5f && speed <= 2.0f) ? speed : 1.0f;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && mediaPlayer != null && nativePrepared && nativePlaying) {
            try {
                PlaybackParams params = mediaPlayer.getPlaybackParams();
                params.setSpeed(nativePlaybackSpeed);
                mediaPlayer.setPlaybackParams(params);
            } catch (Exception ignored) {
            }
        }
    }

    private void stopNativeAudio() {
        nativeSessionSeq++;
        releaseMediaPlayer();
        abandonMediaAudioFocus();
    }

    @SuppressWarnings("deprecation")
    private void requestMediaAudioFocus() {
        if (!activityStarted || audioManager == null || hasAudioFocus) return;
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
                            .setOnAudioFocusChangeListener(audioFocusChangeListener, mainHandler)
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
            audioFocusRegistered = hasAudioFocus;
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonMediaAudioFocus() {
        if (audioManager == null || !audioFocusRegistered) return;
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
        audioFocusRegistered = false;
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

        firstMenuButton = makeMenuButton("Home", () -> openTab("home"));
        list.addView(firstMenuButton);
        list.addView(makeMenuButton("Discover", () -> openTab("discover")));
        list.addView(makeMenuButton("Library", () -> openTab("library")));
        list.addView(makeMenuButton("Search", () -> openTab("search")));
        list.addView(makeMenuButton("Playlists", () -> openTab("playlists")));
        list.addView(makeMenuButton("Requests", () -> openTab("requests")));
        list.addView(makeMenuButton("Now Playing (Couch Mode)", () -> openTab("nowPlaying")));
        list.addView(makeMenuButton("Play / Pause", () -> sendMediaCommand("toggle")));
        list.addView(makeMenuButton("Ambient Couch Mode (" + (ambientEnabled ? "ON" : "OFF") + ")", () -> {
            ambientEnabled = !ambientEnabled;
            getPreferences(MODE_PRIVATE).edit().putBoolean("ambient", ambientEnabled).apply();
            evalJs("window.songarrTvRemote && window.songarrTvRemote.setAmbient(" + ambientEnabled + ");");
            Toast.makeText(this, "Ambient Couch Mode: " + (ambientEnabled ? "ON" : "OFF"), Toast.LENGTH_SHORT).show();
            rebuildMenuOverlay();
        }));
        list.addView(makeMenuButton("Open Full Web App", () -> {
            if (webView != null && !server.isEmpty()) {
                webView.loadUrl(server + "/");
            }
        }));
        list.addView(makeMenuButton("Reload SongArr", () -> {
            if (webView != null) {
                webView.clearCache(true);
                webView.loadUrl(server + TV_PREFIX + "index.html");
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
        webView.setBackgroundColor(Color.rgb(5, 8, 16));
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        webView.addJavascriptInterface(new TvJsBridge(), "SongArrTV");

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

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
        settings.setLoadWithOverviewMode(false);
        settings.setTextZoom(100);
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
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                view.evaluateJavascript(
                        "window.songarrTvRemote && window.songarrTvRemote.setAmbient(" + ambientEnabled + ");",
                        null);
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
        webView.loadUrl(server + TV_PREFIX + "index.html");
        webView.requestFocus();

        final View splash = splashOverlay;
        root.postDelayed(() -> {
            if (splashOverlay == splash) hideSplash();
        }, 3500);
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
        nativeVolume = clamped;
        if (mediaPlayer != null) {
            try {
                mediaPlayer.setVolume(clamped, clamped);
            } catch (Exception ignored) {
            }
        }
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
                if (rep && isDpadNav) {
                    long nowMs = SystemClock.uptimeMillis();
                    if (nowMs - lastDpadRepeatMs < 85L) {
                        return true;
                    }
                    lastDpadRepeatMs = nowMs;
                } else if (!rep && isDpadNav) {
                    lastDpadRepeatMs = SystemClock.uptimeMillis();
                }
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
            String currentUrl = webView.getUrl();
            Uri parsed = currentUrl != null ? Uri.parse(currentUrl) : null;
            if (!server.isEmpty() && !isTvUrl(parsed)) {
                webView.loadUrl(server + TV_PREFIX + "index.html");
                return;
            }
            webView.evaluateJavascript(
                    "Boolean(window.songarrTvApp && window.songarrTvApp.back())",
                    res -> {
                        if ("true".equals(res)) return;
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
    protected void onStart() {
        super.onStart();
        activityStarted = true;
    }

    @Override
    protected void onStop() {
        activityStarted = false;
        super.onStop();
        if (nativePlayRequested || nativePlaying) {
            pauseNativeAudio();
        } else if (wasPlaying) {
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
        nativeSessionSeq++;
        releaseMediaPlayer();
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
