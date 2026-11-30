package org.matonos.systembridge;

import android.content.Context;
import android.os.Binder;
import android.provider.Settings;
import android.os.SystemProperties;
import android.util.Log;
import android.util.Pair;

import java.util.concurrent.CopyOnWriteArrayList;

import org.json.JSONException;
import org.json.JSONObject;

import vendor.matonos.channel.IChannel;
import vendor.matonos.channel.IChannelListener;

/**
 * The "hardware" target: what hardware the MatonOS daemons really found. Android's own
 * feature checks say yes for spoofed Wi-Fi/Bluetooth; the daemons publish the truth in
 * vendor.maton.<area>.* properties, which apps cannot read. A field is null until its
 * daemon has published a result.
 */
final class HardwareChannel extends IChannel.Stub {
    static final String TARGET = "hardware";
    private static final String TAG = "MatonHardwareChannel";
    /** Topics: "speakers" (network speaker list changed), "cameras" (a camera came or went). */
    private static final CopyOnWriteArrayList<Pair<String, IChannelListener>> listeners =
            new CopyOnWriteArrayList<>();

    /** Tell subscribers of topic that its data changed; they re-read with call(). */
    static void emit(String topic) {
        for (Pair<String, IChannelListener> entry : listeners) {
            if (!entry.first.equals(topic)) continue;
            try { entry.second.onEvent(topic, "{}"); }
            catch (Exception e) {
                Log.e(TAG, "hardware/" + topic + " event delivery failed; dropping listener", e);
                listeners.remove(entry);
            }
        }
    }

    static final String AUDIO_OUTPUT_SETTING = "matonos_audio_output";
    static final String AUDIO_INPUT_SETTING = "matonos_audio_input";
    private final Context context;

    HardwareChannel(Context context) { this.context = context; }

    @Override public int getInterfaceVersion() { return IChannel.VERSION; }
    @Override public String getInterfaceHash() { return IChannel.HASH; }

    @Override public String call(String command, String jsonArgs) {
        if ("security".equals(command)) return security();
        if ("network_speakers".equals(command)) return NetworkSpeakerDiscovery.discovered;
        if ("network_speaker_setup".equals(command)) {
            NetworkSpeakerDiscovery discovery = NetworkSpeakerDiscovery.active;
            if (discovery == null) throw new IllegalStateException("network speaker discovery not running");
            String id;
            try { id = new JSONObject(jsonArgs).getString("id"); }
            catch (JSONException e) { throw new IllegalArgumentException("network_speaker_setup needs an id", e); }
            discovery.setUp(id);
            return "{}";
        }
        if ("network_speaker_forget".equals(command)) {
            NetworkSpeakerDiscovery discovery = NetworkSpeakerDiscovery.active;
            if (discovery == null) throw new IllegalStateException("network speaker discovery not running");
            discovery.forgetSpeaker(stringArg(jsonArgs, "id", command));
            return "{}";
        }
        // Preferred output/microphone by HAL address ("" = automatic); SystemBridgeService
        // observes both settings and reroutes.
        if ("get_audio_defaults".equals(command)) {
            long token = Binder.clearCallingIdentity();
            try {
                return new JSONObject()
                        .put("output", nonNull(Settings.Secure.getString(context.getContentResolver(), AUDIO_OUTPUT_SETTING)))
                        .put("input", nonNull(Settings.Secure.getString(context.getContentResolver(), AUDIO_INPUT_SETTING)))
                        .toString();
            } catch (JSONException e) {
                throw new IllegalStateException("audio defaults encoding failed", e);
            } finally {
                Binder.restoreCallingIdentity(token);
            }
        }
        if ("set_default_output".equals(command) || "set_default_input".equals(command)) {
            String setting = "set_default_output".equals(command) ? AUDIO_OUTPUT_SETTING : AUDIO_INPUT_SETTING;
            String address = stringArg(jsonArgs, "address", command);
            long token = Binder.clearCallingIdentity();
            try {
                if (!Settings.Secure.putString(context.getContentResolver(), setting, address))
                    throw new IllegalStateException(setting + " write returned false address=" + address);
            } finally {
                Binder.restoreCallingIdentity(token);
            }
            return "{}";
        }
        if (!"summary".equals(command)) throw new IllegalArgumentException("unknown hardware command: " + command);
        try {
            JSONObject result = new JSONObject();
            String wifiPresent = SystemProperties.get("vendor.maton.wifi.present");
            String wifiSelected = SystemProperties.get("vendor.maton.wifi.selected");
            boolean wifiVirtual = wifiSelected.startsWith("hwsim") || wifiSelected.startsWith("virt_wifi");
            result.put("wifi", new JSONObject()
                    .put("present", wifiPresent.isEmpty() ? JSONObject.NULL : "1".equals(wifiPresent) && !wifiVirtual)
                    .put("virtual", wifiPresent.isEmpty() ? JSONObject.NULL : wifiVirtual));
            String btPresent = SystemProperties.get("vendor.maton.bluetooth.present");
            result.put("bluetooth", new JSONObject()
                    .put("present", btPresent.isEmpty() ? JSONObject.NULL : "1".equals(btPresent))
                    .put("virtual", btPresent.isEmpty() ? JSONObject.NULL
                            : "1".equals(SystemProperties.get("vendor.maton.bluetooth.virtual"))));
            boolean audioDone = "1".equals(SystemProperties.get("vendor.maton.audio.selector_done"));
            result.put("audio", new JSONObject().put("present", audioDone
                    ? "found".equals(SystemProperties.get("vendor.maton.audio.selector_result")) : JSONObject.NULL));
            boolean gpuDone = !SystemProperties.get("vendor.maton.graphics.mode").isEmpty();
            boolean software = "true".equals(SystemProperties.get("vendor.maton.graphics.software"));
            result.put("gpu", new JSONObject()
                    .put("present", gpuDone ? !software : JSONObject.NULL)
                    .put("software", gpuDone ? software : JSONObject.NULL));
            return result.toString();
        } catch (JSONException e) {
            throw new IllegalStateException("hardware summary encoding failed", e);
        }
    }

    /** Read-only security status for the Settings Security page; values the Settings app
     * cannot read itself because it is not platform-signed. Empty properties are null. */
    private static String security() {
        try {
            JSONObject result = new JSONObject();
            result.put("selinux", !android.os.SELinux.isSELinuxEnabled() ? "Disabled"
                    : android.os.SELinux.isSELinuxEnforced() ? "Enforcing" : "Permissive");
            String cryptoState = SystemProperties.get("ro.crypto.state");
            String cryptoType = SystemProperties.get("ro.crypto.type");
            boolean metadata = SystemProperties.getBoolean("ro.crypto.metadata.enabled", false);
            result.put("encryption", cryptoState.isEmpty() ? JSONObject.NULL
                    : !"encrypted".equals(cryptoState) ? "Not encrypted"
                    : "file".equals(cryptoType) ? (metadata ? "Encrypted (file + metadata)" : "Encrypted (file)")
                    : "Encrypted (" + cryptoType + ")");
            String vendorPatch = SystemProperties.get("ro.vendor.build.security_patch");
            result.put("vendorSecurityPatch", vendorPatch.isEmpty() ? JSONObject.NULL : vendorPatch);
            String bootState = SystemProperties.get("ro.boot.verifiedbootstate");
            String deviceState = SystemProperties.get("ro.boot.vbmeta.device_state");
            result.put("verifiedBoot", bootState.isEmpty() ? JSONObject.NULL
                    : ("locked".equals(deviceState) ? "Locked" : deviceState.isEmpty() ? "Unknown lock state" : "Unlocked")
                    + ", " + ("green".equals(bootState) ? "verified" : bootState));
            return result.toString();
        } catch (JSONException e) {
            throw new IllegalStateException("security status encoding failed", e);
        }
    }

    @Override public void subscribe(String topic, IChannelListener listener) {
        if (!"speakers".equals(topic) && !"cameras".equals(topic))
            throw new IllegalArgumentException("unknown hardware topic: " + topic);
        listeners.addIfAbsent(Pair.create(topic, listener));
    }
    @Override public void unsubscribe(String topic, IChannelListener listener) {
        listeners.remove(Pair.create(topic, listener));
    }
    @Override public String stageUpdate(String[] names, android.os.ParcelFileDescriptor[] files) {
        throw new UnsupportedOperationException("hardware does not stage updates");
    }
    @Override public String finalizeUpdate() { throw new UnsupportedOperationException("hardware does not stage updates"); }
    @Override public String getUpdateStatus() { throw new UnsupportedOperationException("hardware does not stage updates"); }

    private static String nonNull(String value) { return value == null ? "" : value; }

    private static String stringArg(String jsonArgs, String name, String command) {
        try { return new JSONObject(jsonArgs).getString(name); }
        catch (JSONException e) { throw new IllegalArgumentException(command + " needs " + name, e); }
    }
}
