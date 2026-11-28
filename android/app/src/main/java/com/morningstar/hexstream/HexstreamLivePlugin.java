package com.morningstar.hexstream;

import android.Manifest;
import android.content.Intent;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

@CapacitorPlugin(
    name = "HexstreamLive",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class HexstreamLivePlugin extends Plugin {
    private static HexstreamLivePlugin instance;

    public static HexstreamLivePlugin getInstance() {
        return instance;
    }

    @Override
    public void load() {
        super.load();
        instance = this;
    }

    @PluginMethod
    public void startLiveService(PluginCall call) {
        String username = call.getString("username", "");
        try {
            Intent intent = new Intent(getContext(), HexstreamService.class);
            intent.setAction(HexstreamService.ACTION_START);
            intent.putExtra(HexstreamService.EXTRA_USERNAME, username);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Error iniciando servicio en segundo plano: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopLiveService(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), HexstreamService.class);
            intent.setAction(HexstreamService.ACTION_STOP);
            getContext().startService(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Error deteniendo servicio: " + e.getMessage());
        }
    }

    public void notifyDisconnect() {
        JSObject ret = new JSObject();
        ret.put("source", "notification_action");
        notifyListeners("liveDisconnectRequested", ret);
    }
}
