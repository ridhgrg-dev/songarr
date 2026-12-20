package com.github.ridhgrgdev.songarr;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;

public final class MediaPlaybackService extends Service {
    public static final String CHANNEL_ID = "songarr_media_playback";
    public static final int NOTIFICATION_ID = 1001;

    public static final String ACTION_UPDATE = "com.github.ridhgrgdev.songarr.ACTION_UPDATE";
    public static final String ACTION_PLAY = "com.github.ridhgrgdev.songarr.ACTION_PLAY";
    public static final String ACTION_PAUSE = "com.github.ridhgrgdev.songarr.ACTION_PAUSE";
    public static final String ACTION_NEXT = "com.github.ridhgrgdev.songarr.ACTION_NEXT";
    public static final String ACTION_PREV = "com.github.ridhgrgdev.songarr.ACTION_PREV";
    public static final String ACTION_STOP = "com.github.ridhgrgdev.songarr.ACTION_STOP";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_ALBUM = "album";
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_POSITION_MS = "position_ms";
    public static final String EXTRA_DURATION_MS = "duration_ms";

    public interface CommandListener {
        void onMediaCommand(String command, long value);
    }

    private static volatile CommandListener commandListener;

    public static void setCommandListener(CommandListener listener) {
        commandListener = listener;
    }

    private MediaSession mediaSession;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean hasAudioFocus = false;
    private boolean resumeOnFocusGain = false;
    private boolean foregroundStarted = false;

    private String currentTitle = "SongArr";
    private String currentArtist = "";
    private String currentAlbum = "";
    private boolean isPlaying = false;
    private long positionMs = 0L;
    private long durationMs = 0L;

    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        switch (focusChange) {
            case AudioManager.AUDIOFOCUS_LOSS:
                hasAudioFocus = false;
                resumeOnFocusGain = false;
                dispatchCommand("pause", 0L);
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                hasAudioFocus = false;
                if (isPlaying) {
                    resumeOnFocusGain = true;
                    dispatchCommand("pause", 0L);
                }
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                dispatchCommand("duck", 1L);
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                hasAudioFocus = true;
                dispatchCommand("duck", 0L);
                if (resumeOnFocusGain) {
                    resumeOnFocusGain = false;
                    dispatchCommand("play", 0L);
                }
                break;
            default:
                break;
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        createNotificationChannel();

        mediaSession = new MediaSession(this, "SongArrMediaSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                dispatchCommand("play", 0L);
            }

            @Override
            public void onPause() {
                dispatchCommand("pause", 0L);
            }

            @Override
            public void onSkipToNext() {
                dispatchCommand("next", 0L);
            }

            @Override
            public void onSkipToPrevious() {
                dispatchCommand("prev", 0L);
            }

            @Override
            public void onStop() {
                dispatchCommand("stop", 0L);
                stopPlaybackService();
            }

            @Override
            public void onSeekTo(long pos) {
                dispatchCommand("seek", pos);
            }
        });
        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        String action = intent.getAction();
        if (action == null) return START_NOT_STICKY;

        switch (action) {
            case ACTION_PLAY:
                dispatchCommand("play", 0L);
                break;
            case ACTION_PAUSE:
                dispatchCommand("pause", 0L);
                break;
            case ACTION_NEXT:
                dispatchCommand("next", 0L);
                break;
            case ACTION_PREV:
                dispatchCommand("prev", 0L);
                break;
            case ACTION_STOP:
                dispatchCommand("stop", 0L);
                stopPlaybackService();
                return START_NOT_STICKY;
            case ACTION_UPDATE:
                currentTitle = nonEmpty(intent.getStringExtra(EXTRA_TITLE), "SongArr");
                currentArtist = nonEmpty(intent.getStringExtra(EXTRA_ARTIST), "");
                currentAlbum = nonEmpty(intent.getStringExtra(EXTRA_ALBUM), "");
                isPlaying = intent.getBooleanExtra(EXTRA_PLAYING, false);
                positionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, 0L));
                durationMs = Math.max(0L, intent.getLongExtra(EXTRA_DURATION_MS, 0L));
                if (isPlaying) {
                    requestAudioFocus();
                }
                updateMediaSessionAndNotification();
                break;
            default:
                break;
        }
        return START_NOT_STICKY;
    }

    private void dispatchCommand(String command, long value) {
        CommandListener listener = commandListener;
        if (listener != null) {
            listener.onMediaCommand(command, value);
        }
    }

    private void requestAudioFocus() {
        if (audioManager == null || hasAudioFocus) return;
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        if (focusRequest == null) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setWillPauseWhenDucked(false)
                    .setOnAudioFocusChangeListener(focusListener)
                    .build();
        }
        int res = audioManager.requestAudioFocus(focusRequest);
        hasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
    }

    private void abandonAudioFocus() {
        if (audioManager == null || focusRequest == null) return;
        audioManager.abandonAudioFocusRequest(focusRequest);
        hasAudioFocus = false;
        resumeOnFocusGain = false;
    }

    private void createNotificationChannel() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Music Playback",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("SongArr playback controls");
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
    }

    private PendingIntent actionIntent(String action, int requestCode) {
        Intent intent = new Intent(this, MediaPlaybackService.class).setAction(action);
        return PendingIntent.getService(
                this,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void updateMediaSessionAndNotification() {
        if (mediaSession == null) return;

        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum);
        if (durationMs > 0L) {
            meta.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
        }
        mediaSession.setMetadata(meta.build());

        long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_STOP
                | PlaybackState.ACTION_SEEK_TO;
        int state = isPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        mediaSession.setPlaybackState(new PlaybackState.Builder()
                .setActions(actions)
                .setState(state, positionMs, isPlaying ? 1.0f : 0.0f)
                .build());

        Intent launchIntent = new Intent(this, PlayerActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Action prevAction = new Notification.Action.Builder(
                android.R.drawable.ic_media_previous,
                "Previous",
                actionIntent(ACTION_PREV, 1)
        ).build();
        Notification.Action toggleAction = new Notification.Action.Builder(
                isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                isPlaying ? "Pause" : "Play",
                actionIntent(isPlaying ? ACTION_PAUSE : ACTION_PLAY, 2)
        ).build();
        Notification.Action nextAction = new Notification.Action.Builder(
                android.R.drawable.ic_media_next,
                "Next",
                actionIntent(ACTION_NEXT, 3)
        ).build();

        Notification notification = new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle(currentTitle)
                .setContentText(currentArtist.isEmpty() ? currentAlbum : currentArtist)
                .setSubText(currentAlbum.isEmpty() ? null : currentAlbum)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentIntent(contentIntent)
                .setOngoing(isPlaying)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(prevAction)
                .addAction(toggleAction)
                .addAction(nextAction)
                .setStyle(new Notification.MediaStyle()
                        .setMediaSession(mediaSession.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2))
                .build();

        if (isPlaying || !foregroundStarted) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            foregroundStarted = true;
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, notification);
            }
        }
    }

    private void stopPlaybackService() {
        abandonAudioFocus();
        if (foregroundStarted) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            foregroundStarted = false;
        }
        stopSelf();
    }

    private static String nonEmpty(String value, String fallback) {
        return value != null && !value.trim().isEmpty() ? value.trim() : fallback;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        abandonAudioFocus();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        super.onDestroy();
    }
}
