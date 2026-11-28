package com.morningstar.hexstream;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@CapacitorPlugin(name = "HexstreamTts")
public class HexstreamTtsPlugin extends Plugin {
    private TextToSpeech tts;
    private boolean initialized = false;
    private final Map<String, PluginCall> pending = new ConcurrentHashMap<>();

    @Override
    public void load() {
        super.load();
        tts = new TextToSpeech(getContext(), status -> {
            initialized = status == TextToSpeech.SUCCESS;
            if (initialized) {
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String utteranceId) { }
                    @Override public void onDone(String utteranceId) { resolvePending(utteranceId, "done"); }
                    @Override public void onError(String utteranceId) { resolvePending(utteranceId, "error"); }
                });
            }
        });
    }

    private boolean waitForInit() {
        if (initialized && tts != null) return true;
        try {
            int attempts = 0;
            while ((!initialized || tts == null) && attempts < 12) {
                Thread.sleep(100);
                attempts++;
            }
        } catch (InterruptedException ignored) {}
        return initialized && tts != null;
    }

    @com.getcapacitor.PluginMethod
    public void getVoices(PluginCall call) {
        if (!waitForInit()) {
            call.reject("El motor de texto a voz de Android no está listo");
            return;
        }
        JSArray out = new JSArray();
        Set<Voice> voices = tts.getVoices();
        if (voices != null) {
            for (Voice voice : voices) {
                JSObject item = new JSObject();
                item.put("voiceURI", voice.getName());
                item.put("name", voice.getName());
                item.put("lang", voice.getLocale().toLanguageTag());
                item.put("localService", true);
                out.put(item);
            }
        }
        JSObject result = new JSObject();
        result.put("voices", out);
        result.put("available", true);
        call.resolve(result);
    }

    @com.getcapacitor.PluginMethod
    public void speak(PluginCall call) {
        if (!waitForInit()) {
            call.reject("El motor de texto a voz de Android no está listo");
            return;
        }
        String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.resolve(result("", "empty"));
            return;
        }
        String voiceName = call.getString("voiceURI", null);
        String lang = call.getString("lang", "es-MX");
        double rate = call.getDouble("rate", 1.0);
        double pitch = call.getDouble("pitch", 1.0);
        double volume = call.getDouble("volume", 1.0);
        String utteranceId = UUID.randomUUID().toString();

        try {
            if (voiceName != null && tts.getVoices() != null) {
                for (Voice voice : tts.getVoices()) {
                    if (voiceName.equals(voice.getName())) { tts.setVoice(voice); break; }
                }
            } else {
                tts.setLanguage(Locale.forLanguageTag(lang.replace('_', '-')));
            }
            tts.setSpeechRate((float) Math.max(0.1, Math.min(4.0, rate)));
            tts.setPitch((float) Math.max(0.1, Math.min(2.0, pitch)));
            Bundle params = new Bundle();
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, (float) Math.max(0.0, Math.min(1.0, volume)));
            pending.put(utteranceId, call);
            int status = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
            if (status == TextToSpeech.ERROR) {
                pending.remove(utteranceId);
                call.reject("Android no pudo iniciar la voz");
            }
        } catch (Exception e) {
            call.reject("No se pudo usar el motor de voz", e);
        }
    }

    @com.getcapacitor.PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) tts.stop();
        for (PluginCall waiting : pending.values()) waiting.resolve(result("", "stopped"));
        pending.clear();
        call.resolve();
    }

    private void resolvePending(String utteranceId, String status) {
        PluginCall waiting = pending.remove(utteranceId);
        if (waiting != null) waiting.resolve(result(utteranceId, status));
    }

    private JSObject result(String id, String status) {
        JSObject result = new JSObject();
        result.put("utteranceId", id);
        result.put("status", status);
        return result;
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) { tts.stop(); tts.shutdown(); }
        super.handleOnDestroy();
    }
}
