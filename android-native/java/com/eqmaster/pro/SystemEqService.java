package com.eqmaster.pro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.BassBoost;
import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.media.audiofx.LoudnessEnhancer;
import android.media.audiofx.Virtualizer;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Foreground Android service that applies EQ Master PRO DSP settings
 * across YouTube Music, YouTube Premium, Spotify, and other background audio apps.
 *
 * Strategy:
 * 1. Attaches to global output mix (session 0) immediately.
 * 2. Listens to ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION / CLOSE broadcasts
 *    to attach directly to per-app sessions (Spotify, YouTube Music, Poweramp, etc.).
 * 3. Uses DynamicsProcessing (API 28+) for 10-band EQ + 3-band MBC + Limiter,
 *    with Equalizer fallback for older/restricted devices, plus BassBoost, Virtualizer,
 *    and LoudnessEnhancer.
 */
public class SystemEqService extends Service {
    private static final String TAG = "EqMasterSystemEq";
    public static final String CHANNEL_ID = "eq_master_system_eq_channel";
    public static final int NOTIFICATION_ID = 7042;
    public static final String ACTION_START = "com.eqmaster.pro.ACTION_START_EQ";
    public static final String ACTION_STOP = "com.eqmaster.pro.ACTION_STOP_EQ";

    private static final float[] EQ_CENTER_HZ = {
            31f, 63f, 125f, 250f, 500f, 1000f, 2000f, 4000f, 8000f, 16000f
    };
    private static final float[] EQ_CUTOFF_HZ = {
            45f, 90f, 180f, 355f, 710f, 1400f, 2800f, 5600f, 11200f, 20000f
    };
    private static final float[] MBC_CUTOFF_HZ = {250f, 2500f, 20000f};

    // Shared runtime snapshot read by SystemEqPlugin
    private static volatile boolean running = false;
    private static volatile boolean dspEnabled = true;
    private static volatile float[] bands10Db = new float[10];
    private static volatile float preGainDb = 0f;
    private static volatile int bassStrength = 0;       // 0..1000
    private static volatile int virtualizerStrength = 0; // 0..1000
    private static volatile int loudnessMb = 0;         // 0..1200
    private static volatile boolean limiterEnabled = true;
    private static volatile float limiterThresholdDb = -1.0f;
    private static volatile boolean mbcEnabled = false;
    private static volatile String activeMode = "IDLE";
    private static volatile String lastError = "";

    private static final Object LOCK = new Object();
    private static final Map<Integer, SessionEffects> sessionMap = new HashMap<>();
    private static final Map<Integer, String> sessionPackages = new HashMap<>();
    private static volatile SystemEqService instance = null;

    private BroadcastReceiver sessionReceiver;
    private boolean receiverRegistered = false;

    private static final class SessionEffects {
        final int sessionId;
        DynamicsProcessing dp;
        Equalizer eq;
        BassBoost bass;
        Virtualizer virt;
        LoudnessEnhancer loud;

        SessionEffects(int sessionId) {
            this.sessionId = sessionId;
        }

        void release() {
            try {
                if (dp != null) {
                    dp.setEnabled(false);
                    dp.release();
                }
            } catch (Throwable ignored) {}
            try {
                if (eq != null) {
                    eq.setEnabled(false);
                    eq.release();
                }
            } catch (Throwable ignored) {}
            try {
                if (bass != null) {
                    bass.setEnabled(false);
                    bass.release();
                }
            } catch (Throwable ignored) {}
            try {
                if (virt != null) {
                    virt.setEnabled(false);
                    virt.release();
                }
            } catch (Throwable ignored) {}
            try {
                if (loud != null) {
                    loud.setEnabled(false);
                    loud.release();
                }
            } catch (Throwable ignored) {}
            dp = null;
            eq = null;
            bass = null;
            virt = null;
            loud = null;
        }
    }

    public static boolean isRunning() {
        return running;
    }

    public static boolean isDspEnabled() {
        return dspEnabled;
    }

    public static String getActiveMode() {
        return activeMode;
    }

    public static String getLastError() {
        return lastError;
    }

    public static int getActiveSessionCount() {
        synchronized (LOCK) {
            return sessionMap.size();
        }
    }

    public static List<String> getActivePackages() {
        synchronized (LOCK) {
            Set<String> pkgs = new HashSet<>(sessionPackages.values());
            List<String> list = new ArrayList<>(pkgs);
            Collections.sort(list);
            return list;
        }
    }

    public static void updateParameters(
            boolean enabled,
            float[] newBands10,
            float newPreGainDb,
            int newBassStrength,
            int newVirtualizerStrength,
            int newLoudnessMb,
            boolean newLimiterEnabled,
            float newLimiterThresholdDb,
            boolean newMbcEnabled
    ) {
        dspEnabled = enabled;
        if (newBands10 != null && newBands10.length == 10) {
            float[] copy = new float[10];
            for (int i = 0; i < 10; i++) {
                float v = newBands10[i];
                if (Float.isNaN(v) || Float.isInfinite(v)) v = 0f;
                copy[i] = Math.max(-15f, Math.min(15f, v));
            }
            bands10Db = copy;
        }
        preGainDb = clampFloat(newPreGainDb, -18f, 12f);
        bassStrength = clampInt(newBassStrength, 0, 1000);
        virtualizerStrength = clampInt(newVirtualizerStrength, 0, 1000);
        loudnessMb = clampInt(newLoudnessMb, 0, 1200);
        limiterEnabled = newLimiterEnabled;
        limiterThresholdDb = clampFloat(newLimiterThresholdDb, -12f, 0f);
        mbcEnabled = newMbcEnabled;

        synchronized (LOCK) {
            for (SessionEffects fx : sessionMap.values()) {
                applyToSession(fx);
            }
        }
        SystemEqService svc = instance;
        if (svc != null && running) {
            svc.refreshNotification();
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createNotificationChannel();
        registerSessionReceiver();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            shutdownEffects();
            running = false;
            activeMode = "IDLE";
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        startForegroundCompat();
        running = true;
        lastError = "";

        // Attach global output mix (session 0) so apps without session broadcasts work too
        attachSession(0, "system-mix");
        refreshNotification();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        shutdownEffects();
        unregisterSessionReceiver();
        running = false;
        activeMode = "IDLE";
        if (instance == this) {
            instance = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void registerSessionReceiver() {
        if (receiverRegistered) return;
        sessionReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                String action = intent.getAction();
                int sessionId = intent.getIntExtra(AudioEffect.EXTRA_AUDIO_SESSION, -1);
                String pkg = intent.getStringExtra(AudioEffect.EXTRA_PACKAGE_NAME);
                if (sessionId < 0) return;

                if (AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION.equals(action)) {
                    Log.i(TAG, "Audio session opened: " + sessionId + " pkg=" + pkg);
                    attachSession(sessionId, pkg != null ? pkg : "app");
                    refreshNotification();
                } else if (AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION.equals(action)) {
                    Log.i(TAG, "Audio session closed: " + sessionId + " pkg=" + pkg);
                    if (sessionId != 0) {
                        detachSession(sessionId);
                        refreshNotification();
                    }
                }
            }
        };

        IntentFilter filter = new IntentFilter();
        filter.addAction(AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION);
        filter.addAction(AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(sessionReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(sessionReceiver, filter);
        }
        receiverRegistered = true;
    }

    private void unregisterSessionReceiver() {
        if (!receiverRegistered || sessionReceiver == null) return;
        try {
            unregisterReceiver(sessionReceiver);
        } catch (Throwable ignored) {}
        receiverRegistered = false;
        sessionReceiver = null;
    }

    private static void attachSession(int sessionId, String pkg) {
        synchronized (LOCK) {
            SessionEffects existing = sessionMap.get(sessionId);
            if (existing != null) {
                if (pkg != null && !pkg.isEmpty()) {
                    sessionPackages.put(sessionId, pkg);
                }
                applyToSession(existing);
                return;
            }

            SessionEffects fx = new SessionEffects(sessionId);
            boolean attachedAny = false;

            if (Build.VERSION.SDK_INT >= 28) {
                try {
                    DynamicsProcessing.Config.Builder builder = new DynamicsProcessing.Config.Builder(
                            DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                            2,
                            true, 10,
                            true, 3,
                            false, 0,
                            true
                    );
                    builder.setPreferredFrameDuration(10.0f);
                    DynamicsProcessing dp = new DynamicsProcessing(1000, sessionId, builder.build());
                    fx.dp = dp;
                    activeMode = "DYNAMICS_PROCESSING";
                    attachedAny = true;
                } catch (Throwable t) {
                    Log.w(TAG, "DynamicsProcessing unavailable for session " + sessionId + ": " + t.getMessage());
                    if (lastError.isEmpty()) {
                        lastError = "DP: " + t.getMessage();
                    }
                }
            }

            if (fx.dp == null) {
                try {
                    Equalizer eq = new Equalizer(1000, sessionId);
                    fx.eq = eq;
                    if ("IDLE".equals(activeMode)) {
                        activeMode = "LEGACY_EQ";
                    }
                    attachedAny = true;
                } catch (Throwable t) {
                    Log.w(TAG, "Equalizer unavailable for session " + sessionId + ": " + t.getMessage());
                    if (lastError.isEmpty()) {
                        lastError = "EQ: " + t.getMessage();
                    }
                }
            }

            try {
                BassBoost bass = new BassBoost(1000, sessionId);
                fx.bass = bass;
                attachedAny = true;
            } catch (Throwable ignored) {}

            try {
                Virtualizer virt = new Virtualizer(1000, sessionId);
                fx.virt = virt;
                attachedAny = true;
            } catch (Throwable ignored) {}

            try {
                LoudnessEnhancer loud = new LoudnessEnhancer(sessionId);
                fx.loud = loud;
                attachedAny = true;
            } catch (Throwable ignored) {}

            if (attachedAny) {
                sessionMap.put(sessionId, fx);
                if (pkg != null && !pkg.isEmpty()) {
                    sessionPackages.put(sessionId, pkg);
                }
                applyToSession(fx);
            }
        }
    }

    private static void detachSession(int sessionId) {
        synchronized (LOCK) {
            SessionEffects fx = sessionMap.remove(sessionId);
            sessionPackages.remove(sessionId);
            if (fx != null) {
                fx.release();
            }
        }
    }

    private static void shutdownEffects() {
        synchronized (LOCK) {
            for (SessionEffects fx : sessionMap.values()) {
                fx.release();
            }
            sessionMap.clear();
            sessionPackages.clear();
        }
    }

    private static void applyToSession(SessionEffects fx) {
        boolean on = dspEnabled;
        float[] currentBands = bands10Db;

        if (Build.VERSION.SDK_INT >= 28 && fx.dp != null) {
            try {
                fx.dp.setInputGainAllChannelsTo(on ? preGainDb : 0f);

                DynamicsProcessing.Eq preEq = new DynamicsProcessing.Eq(true, on, 10);
                for (int i = 0; i < 10; i++) {
                    preEq.setBand(i, new DynamicsProcessing.EqBand(true, EQ_CUTOFF_HZ[i], on ? currentBands[i] : 0f));
                }
                fx.dp.setPreEqAllChannelsTo(preEq);

                DynamicsProcessing.Mbc mbc = new DynamicsProcessing.Mbc(true, on && mbcEnabled, 3);
                float[] ratios = {2.5f, 2.2f, 2.0f};
                float[] thresholds = {-18f, -16f, -14f};
                for (int i = 0; i < 3; i++) {
                    mbc.setBand(i, new DynamicsProcessing.MbcBand(
                            on && mbcEnabled,
                            MBC_CUTOFF_HZ[i],
                            12f,
                            120f,
                            ratios[i],
                            thresholds[i],
                            6f,
                            -60f,
                            1.0f,
                            0f,
                            0f
                    ));
                }
                fx.dp.setMbcAllChannelsTo(mbc);

                DynamicsProcessing.Limiter limiter = new DynamicsProcessing.Limiter(
                        true,
                        on && limiterEnabled,
                        0,
                        1.0f,
                        60.0f,
                        10.0f,
                        limiterThresholdDb,
                        0f
                );
                fx.dp.setLimiterAllChannelsTo(limiter);
                fx.dp.setEnabled(on);
            } catch (Throwable t) {
                Log.w(TAG, "Failed applying DynamicsProcessing on session " + fx.sessionId + ": " + t.getMessage());
            }
        }

        if (fx.eq != null) {
            try {
                short numBands = fx.eq.getNumberOfBands();
                short[] range = fx.eq.getBandLevelRange();
                short minMb = range != null && range.length >= 2 ? range[0] : -1500;
                short maxMb = range != null && range.length >= 2 ? range[1] : 1500;
                for (short b = 0; b < numBands; b++) {
                    float centerHz = fx.eq.getCenterFreq(b) / 1000f;
                    float targetDb = on ? sampleEqAtFreq(currentBands, centerHz) : 0f;
                    int targetMb = Math.round(targetDb * 100f);
                    short clamped = (short) clampInt(targetMb, minMb, maxMb);
                    fx.eq.setBandLevel(b, clamped);
                }
                fx.eq.setEnabled(on);
            } catch (Throwable t) {
                Log.w(TAG, "Failed applying Equalizer on session " + fx.sessionId + ": " + t.getMessage());
            }
        }

        if (fx.bass != null) {
            try {
                if (fx.bass.getStrengthSupported()) {
                    fx.bass.setStrength((short) (on ? bassStrength : 0));
                }
                fx.bass.setEnabled(on && bassStrength > 0);
            } catch (Throwable ignored) {}
        }

        if (fx.virt != null) {
            try {
                if (fx.virt.getStrengthSupported()) {
                    fx.virt.setStrength((short) (on ? virtualizerStrength : 0));
                }
                fx.virt.setEnabled(on && virtualizerStrength > 0);
            } catch (Throwable ignored) {}
        }

        if (fx.loud != null) {
            try {
                fx.loud.setTargetGain(on ? loudnessMb : 0);
                fx.loud.setEnabled(on && loudnessMb > 0);
            } catch (Throwable ignored) {}
        }
    }

    private static float sampleEqAtFreq(float[] bands, float freqHz) {
        if (freqHz <= EQ_CENTER_HZ[0]) return bands[0];
        if (freqHz >= EQ_CENTER_HZ[EQ_CENTER_HZ.length - 1]) return bands[bands.length - 1];
        double logF = Math.log(freqHz);
        for (int i = 0; i < EQ_CENTER_HZ.length - 1; i++) {
            float f0 = EQ_CENTER_HZ[i];
            float f1 = EQ_CENTER_HZ[i + 1];
            if (freqHz >= f0 && freqHz <= f1) {
                double t = (logF - Math.log(f0)) / (Math.log(f1) - Math.log(f0));
                return (float) (bands[i] + (bands[i + 1] - bands[i]) * t);
            }
        }
        return 0f;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "EQ Master PRO System Audio",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("ปรับเสียงเบื้องหลังสำหรับ YouTube Music, YouTube Premium และ Spotify");
            channel.setShowBadge(false);
            NotificationManager mgr = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (mgr != null) {
                mgr.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, SystemEqService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
                this,
                1,
                stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        int count = getActiveSessionCount();
        String title = dspEnabled
                ? "EQ Master PRO · กำลังปรับเสียงระบบ"
                : "EQ Master PRO · โหมด Bypass (ปิดชั่วคราว)";
        String text = "รองรับ YouTube Music / YouTube / Spotify · ช่องสัญญาณ: " + count;

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this);
        }

        builder.setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentIntent(openPending)
                .setOngoing(true)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "ปิด EQ", stopPending);

        return builder.build();
    }

    private void startForegroundCompat() {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void refreshNotification() {
        NotificationManager mgr = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (mgr != null && running) {
            try {
                mgr.notify(NOTIFICATION_ID, buildNotification());
            } catch (Throwable ignored) {}
        }
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    private static float clampFloat(float v, float min, float max) {
        if (Float.isNaN(v) || Float.isInfinite(v)) return 0f;
        return Math.max(min, Math.min(max, v));
    }

    private static int clampInt(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }
}
