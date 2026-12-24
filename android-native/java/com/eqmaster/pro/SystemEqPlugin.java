package com.eqmaster.pro;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.List;

/**
 * Capacitor bridge exposing Android system-wide background audio EQ control
 * to the EQ Master PRO web UI.
 */
@CapacitorPlugin(
        name = "SystemEq",
        permissions = {
                @Permission(
                        alias = "notifications",
                        strings = {Manifest.permission.POST_NOTIFICATIONS}
                )
        }
)
public class SystemEqPlugin extends Plugin {

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("supported", true);
        ret.put("apiLevel", Build.VERSION.SDK_INT);
        ret.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
        ret.put("hasDynamicsProcessing", Build.VERSION.SDK_INT >= 28);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
            return;
        }
        startServiceInternal(call);
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        // Even if notification permission is declined, start audio effect service cleanly
        startServiceInternal(call);
    }

    private void startServiceInternal(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent intent = new Intent(ctx, SystemEqService.class);
            intent.setAction(SystemEqService.ACTION_START);
            if (Build.VERSION.SDK_INT >= 26) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }

            JSObject ret = buildStatusObject();
            ret.put("running", true);
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("running", false);
            ret.put("error", t.getMessage() != null ? t.getMessage() : "Cannot start SystemEqService");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent intent = new Intent(ctx, SystemEqService.class);
            intent.setAction(SystemEqService.ACTION_STOP);
            ctx.startService(intent);
            ctx.stopService(new Intent(ctx, SystemEqService.class));
        } catch (Throwable ignored) {}
        JSObject ret = buildStatusObject();
        ret.put("running", false);
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void applySettings(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        JSArray bandsArr = call.getArray("bands10Db");
        float[] bands = new float[10];
        if (bandsArr != null) {
            for (int i = 0; i < Math.min(10, bandsArr.length()); i++) {
                try {
                    bands[i] = (float) bandsArr.getDouble(i);
                } catch (Throwable ignored) {
                    bands[i] = 0f;
                }
            }
        }

        float preGainDb = call.getDouble("preGainDb", 0.0).floatValue();
        int bassStrength = call.getInt("bassStrength", 0);
        int virtualizerStrength = call.getInt("virtualizerStrength", 0);
        int loudnessMb = call.getInt("loudnessMb", 0);
        boolean limiterEnabled = call.getBoolean("limiterEnabled", true);
        float limiterThresholdDb = call.getDouble("limiterThresholdDb", -1.0).floatValue();
        boolean mbcEnabled = call.getBoolean("mbcEnabled", false);

        SystemEqService.updateParameters(
                enabled,
                bands,
                preGainDb,
                bassStrength,
                virtualizerStrength,
                loudnessMb,
                limiterEnabled,
                limiterThresholdDb,
                mbcEnabled
        );

        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", ctx.getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", t.getMessage());
            call.resolve(ret);
        }
    }

    private JSObject buildStatusObject() {
        JSObject ret = new JSObject();
        ret.put("running", SystemEqService.isRunning());
        ret.put("enabled", SystemEqService.isDspEnabled());
        ret.put("mode", SystemEqService.getActiveMode());
        ret.put("activeSessions", SystemEqService.getActiveSessionCount());
        ret.put("lastError", SystemEqService.getLastError());
        JSArray pkgs = new JSArray();
        List<String> list = SystemEqService.getActivePackages();
        for (String p : list) {
            pkgs.put(p);
        }
        ret.put("sessionPackages", pkgs);
        return ret;
    }
}
