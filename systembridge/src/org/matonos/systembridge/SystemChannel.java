package org.matonos.systembridge;

import android.app.usage.ExternalStorageStats;
import android.app.usage.StorageStats;
import android.app.usage.StorageStatsManager;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.IPackageDataObserver;
import android.content.pm.PackageManager;
import android.os.Binder;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.IVoldTaskListener;
import android.os.PersistableBundle;
import android.os.ServiceManager;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.os.storage.StorageEventListener;
import android.os.storage.DiskInfo;
import android.os.storage.IStorageManager;
import android.os.storage.VolumeInfo;
import android.os.StatFs;
import android.system.Os;
import android.system.StructStatVfs;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Framework backed system usage, drive inventory and maintenance channel. */
final class SystemChannel extends vendor.matonos.channel.IChannel.Stub {
    static final String TARGET = "system";
    private static final String TAG = "MatonSystemChannel";
    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final CopyOnWriteArrayList<Subscription> listeners = new CopyOnWriteArrayList<>();
    private final ExecutorService driveWorker = Executors.newSingleThreadExecutor(r -> new Thread(r, "maton-system-drives"));
    private final Map<String, long[]> previousCpu = new HashMap<>();
    private boolean usageWatching;
    private boolean drivesWatching;
    private boolean storageListenerRegistered;
    private final StorageEventListener storageListener = new StorageEventListener() {
        @Override public void onDiskScanned(DiskInfo disk, int volumeCount) { dispatchDrivesRefresh(); }
        @Override public void onDiskDestroyed(DiskInfo disk) { dispatchDrivesRefresh(); }
        @Override public void onVolumeStateChanged(VolumeInfo volume, int oldState, int newState) { dispatchDrivesRefresh(); }
    };
    private final Runnable usageTick = new Runnable() {
        @Override public void run() {
            if (!hasTopic("usage")) { usageWatching = false; return; }
            try {
                emit("usage", usage().toString());
            } catch (Exception e) {
                Log.e(TAG, "Usage sample failed", e);
            }
            handler.postDelayed(this, 1000);
        }
    };

    SystemChannel(Context context) { this.context = context; }

    @Override public int getInterfaceVersion() { return vendor.matonos.channel.IChannel.VERSION; }
    @Override public String getInterfaceHash() { return vendor.matonos.channel.IChannel.HASH; }

    @Override public String call(String command, String jsonArgs) {
        long token = Binder.clearCallingIdentity();
        try {
            JSONObject args = new JSONObject(jsonArgs == null ? "{}" : jsonArgs);
            switch (command) {
                case "usage": return usage().toString();
                case "drives": return drives().toString();
                case "optimise_storage":
                    return startStorageOptimisation().toString();
                case "clear_caches": return clearCaches().toString();
                case "quick_self_test": {
                    String disk = args.optString("disk", "");
                    JSONObject result = diskHealthRequest("quick_self_test", disk);
                    if (result.optString("message", "").contains("started"))
                        saveLastRun("quick_self_test_" + disk, System.currentTimeMillis());
                    return result.toString();
                }
                default: throw new IllegalArgumentException("unknown system command: " + command);
            }
        } catch (JSONException e) {
            Log.e(TAG, "System channel JSON operation failed command=" + command, e);
            throw new IllegalArgumentException("invalid system arguments for " + command, e);
        } catch (Exception e) {
            Log.e(TAG, "System channel operation failed command=" + command, e);
            throw new IllegalStateException("system operation failed: " + command, e);
        } finally { Binder.restoreCallingIdentity(token); }
    }

    @Override public void subscribe(String topic, vendor.matonos.channel.IChannelListener listener) {
        if (!"usage".equals(topic) && !"drives".equals(topic) && !"maintenance".equals(topic))
            throw new IllegalArgumentException("unknown system topic: " + topic);
        listeners.addIfAbsent(new Subscription(topic, listener));
        handler.post(this::updateWatching);
    }

    @Override public void unsubscribe(String topic, vendor.matonos.channel.IChannelListener listener) {
        listeners.remove(new Subscription(topic, listener));
        handler.post(this::updateWatching);
    }

    @Override public String stageUpdate(String[] names, android.os.ParcelFileDescriptor[] files) {
        throw new UnsupportedOperationException("system channel does not stage updates");
    }
    @Override public String finalizeUpdate() { throw new UnsupportedOperationException("system channel does not stage updates"); }
    @Override public String getUpdateStatus() { throw new UnsupportedOperationException("system channel does not stage updates"); }

    private void updateWatching() {
        boolean wantUsage = hasTopic("usage");
        if (wantUsage && !usageWatching) { usageWatching = true; handler.post(usageTick); }
        if (!wantUsage && usageWatching) { usageWatching = false; handler.removeCallbacks(usageTick); }
        boolean wantDrives = hasTopic("drives");
        if (wantDrives && !drivesWatching) {
            drivesWatching = true;
            context.getSystemService(StorageManager.class).registerListener(storageListener);
            storageListenerRegistered = true;
        } else if (!wantDrives && drivesWatching) {
            drivesWatching = false;
            if (storageListenerRegistered) context.getSystemService(StorageManager.class).unregisterListener(storageListener);
            storageListenerRegistered = false;
        }
    }

    private void dispatchDrivesRefresh() {
        handler.postDelayed(() -> driveWorker.execute(() -> emit("drives", safeDrives())), 400);
    }

    private boolean hasTopic(String topic) {
        for (Subscription subscription : listeners) if (topic.equals(subscription.topic)) return true;
        return false;
    }
    private void emit(String topic, String json) {
        for (Subscription subscription : listeners) if (topic.equals(subscription.topic)) {
            try { subscription.listener.onEvent(topic, json); }
            catch (Exception e) { Log.e(TAG, "System listener event failed topic=" + topic, e); }
        }
    }
    private String safeDrives() {
        try { return drives().toString(); }
        catch (Exception e) { Log.e(TAG, "Drive hotplug refresh failed", e); return "{\"disks\":[],\"storage\":{}}"; }
    }

    private JSONObject usage() throws Exception {
        JSONObject root = new JSONObject();
        Map<String, Long> mem = readMemInfo();
        long total = mem.getOrDefault("MemTotal", 0L) * 1024;
        long available = mem.getOrDefault("MemAvailable", 0L) * 1024;
        long cached = (mem.getOrDefault("Cached", 0L) + mem.getOrDefault("SReclaimable", 0L)) * 1024;
        long swapTotal = mem.getOrDefault("SwapTotal", 0L) * 1024;
        long swapFree = mem.getOrDefault("SwapFree", 0L) * 1024;
        root.put("memory", new JSONObject().put("total", total).put("available", available)
                .put("used", Math.max(0, total - available)).put("cached", cached)
                .put("swapTotal", swapTotal).put("swapUsed", Math.max(0, swapTotal - swapFree)));
        root.put("cpu", cpuState());
        root.put("gpus", gpuState());
        return root;
    }

    private Map<String, Long> readMemInfo() throws Exception {
        Map<String, Long> values = new HashMap<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream("/proc/meminfo"), StandardCharsets.US_ASCII))) {
            String line;
            while ((line = reader.readLine()) != null) {
                int colon = line.indexOf(':');
                if (colon <= 0) continue;
                String[] fields = line.substring(colon + 1).trim().split("\\s+");
                values.put(line.substring(0, colon), Long.parseLong(fields[0]));
            }
        }
        return values;
    }

    private JSONObject cpuState() throws Exception {
        JSONArray perCore = new JSONArray();
        JSONArray frequencies = new JSONArray();
        List<String> cpuLines = new ArrayList<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream("/proc/stat"), StandardCharsets.US_ASCII))) {
            String line; while ((line = reader.readLine()) != null && line.startsWith("cpu")) cpuLines.add(line);
        }
        double totalPercent = 0;
        for (String line : cpuLines) {
            String[] fields = line.trim().split("\\s+");
            if (fields.length < 5) continue;
            long[] counters = new long[fields.length - 1];
            for (int i = 1; i < fields.length; i++) counters[i - 1] = Long.parseLong(fields[i]);
            long[] old = previousCpu.put(fields[0], counters);
            long percent = 0;
            if (old != null && old.length == counters.length) {
                long oldIdle = old[3] + (old.length > 4 ? old[4] : 0);
                long idle = counters[3] + (counters.length > 4 ? counters[4] : 0);
                long oldTotal = 0, nowTotal = 0;
                for (long value : old) oldTotal += value;
                for (long value : counters) nowTotal += value;
                long delta = nowTotal - oldTotal;
                if (delta > 0) percent = Math.max(0, Math.min(100, Math.round((double) (delta - (idle - oldIdle)) * 100 / delta)));
            }
            if ("cpu".equals(fields[0])) totalPercent = percent;
            else if (fields[0].matches("cpu[0-9]+")) {
                perCore.put(percent);
                long frequency = readLong("/sys/devices/system/cpu/" + fields[0] + "/cpufreq/scaling_cur_freq", -1);
                frequencies.put(frequency < 0 ? JSONObject.NULL : frequency / 1000.0);
            }
        }
        String model = "Unknown processor";
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream("/proc/cpuinfo"), StandardCharsets.US_ASCII))) {
            String line; while ((line = reader.readLine()) != null) if (line.startsWith("model name")) { model = line.substring(line.indexOf(':') + 1).trim(); break; }
        }
        return new JSONObject().put("model", model).put("cores", perCore.length())
                .put("totalPercent", totalPercent).put("perCorePercent", perCore).put("freqMHz", frequencies);
    }

    private JSONArray gpuState() throws Exception {
        JSONArray result = new JSONArray();
        File[] cards = new File("/sys/class/drm").listFiles((dir, name) -> name.matches("card[0-9]+"));
        if (cards == null) return result;
        for (File card : cards) {
            File device = new File(card, "device");
            File resolved = device.getCanonicalFile();
            String driver = "";
            File driverLink = new File(device, "driver");
            if (driverLink.exists()) driver = driverLink.getCanonicalFile().getName();
            long vendor = parseHex(readText(new File(resolved, "vendor")));
            long id = parseHex(readText(new File(resolved, "device")));
            String vendorId = String.format(Locale.ROOT, "%04x", vendor);
            String deviceId = String.format(Locale.ROOT, "%04x", id);
            String name = "";
            String detectedGpu = android.os.SystemProperties.get("vendor.maton.graphics.gpu", "");
            String detectedName = android.os.SystemProperties.get("vendor.maton.graphics.gpu_name", "");
            if (detectedGpu.equals(vendorId + ":" + deviceId)) name = detectedName;
            if (name.isEmpty()) name = String.format(Locale.ROOT, "PCI %04x:%04x", vendor, id);
            JSONObject gpu = new JSONObject().put("name", name).put("driver", driver)
                    .put("vendorId", vendorId)
                    .put("deviceId", deviceId)
                    .put("busyPercent", JSONObject.NULL).put("vramUsed", JSONObject.NULL).put("vramTotal", JSONObject.NULL);
            if ("amdgpu".equals(driver)) {
                long busy = readLong(new File(resolved, "gpu_busy_percent").getPath(), -1);
                if (busy >= 0) gpu.put("busyPercent", busy);
                long used = readLong(new File(resolved, "mem_info_vram_used").getPath(), -1);
                long capacity = readLong(new File(resolved, "mem_info_vram_total").getPath(), -1);
                if (used >= 0) gpu.put("vramUsed", used);
                if (capacity >= 0) gpu.put("vramTotal", capacity);
            }
            result.put(gpu);
        }
        return result;
    }

    private JSONObject drives() throws Exception {
        JSONArray disks = new JSONArray();
        File[] block = new File("/sys/block").listFiles();
        if (block != null) for (File entry : block) {
            String name = entry.getName();
            if (name.startsWith("loop") || name.startsWith("ram") || name.startsWith("zram") || name.startsWith("dm-")) continue;
            JSONObject disk = new JSONObject();
            String model = firstNonEmpty(readText(new File(entry, "device/model")), readText(new File(entry, "device/name")), name);
            String serial = readText(new File(entry, "device/serial"));
            long size = readLong(new File(entry, "size").getPath(), 0) * 512;
            String transport = transport(entry);
            JSONArray partitions = new JSONArray();
            File[] children = entry.listFiles();
            if (children != null) for (File child : children) if (new File(child, "partition").exists()) {
                String partName = child.getName();
                JSONObject partition = new JSONObject().put("name", partName).put("mountPoint", JSONObject.NULL)
                        .put("filesystem", JSONObject.NULL).put("used", JSONObject.NULL).put("free", JSONObject.NULL);
                fillMount(partition, partName);
                partitions.put(partition);
            }
            JSONObject health = diskHealthRequest("get_health", name);
            JSONObject testStatus = diskHealthRequest("get_test_status", name);
            String healthValue = health.optString("health", "Not available");
            if ("USB".equals(transport) && "Not available".equals(healthValue))
                healthValue = "Not available over this USB adapter";
            disk.put("name", name).put("model", model).put("serialLast4", serial.length() > 4 ? serial.substring(serial.length() - 4) : serial)
                    .put("size", size).put("transport", transport)
                    .put("rotational", sysfsBoolean(new File(entry, "queue/rotational")))
                    .put("removable", sysfsBoolean(new File(entry, "removable")))
                    .put("partitions", partitions).put("health", healthValue)
                    .put("smart", health.optJSONObject("smart") == null ? new JSONObject() : health.optJSONObject("smart"))
                    .put("testStatus", testStatus.optString("testStatus", "Not available"));
            disks.put(disk);
        }
        JSONObject storage = storageBreakdown();
        JSONObject lastRuns = new JSONObject();
        android.content.SharedPreferences preferences = context.getSharedPreferences("system-maintenance", Context.MODE_PRIVATE);
        try {
            for (String key : preferences.getAll().keySet()) lastRuns.put(key, preferences.getLong(key, 0));
        } catch (JSONException e) { throw new IllegalStateException("maintenance timestamps encoding failed", e); }
        return new JSONObject().put("disks", disks).put("storage", storage).put("lastRuns", lastRuns);
    }

    private void fillMount(JSONObject partition, String name) throws Exception {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream("/proc/mounts"), StandardCharsets.UTF_8))) {
            String line; while ((line = reader.readLine()) != null) {
                String[] fields = line.split("\\s+");
                if (fields.length < 3 || !fields[0].endsWith("/" + name)) continue;
                File point = new File(fields[1]);
                StructStatVfs stats = Os.statvfs(point.getAbsolutePath());
                long total = stats.f_blocks * stats.f_frsize;
                long free = stats.f_bavail * stats.f_frsize;
                partition.put("mountPoint", point.getAbsolutePath()).put("filesystem", fields[2])
                        .put("used", Math.max(0, total - free)).put("free", free);
                return;
            }
        }
    }

    private JSONObject storageBreakdown() {
        JSONObject result = new JSONObject();
        Map<String, Long> values = new LinkedHashMap<>();
        for (String key : new String[]{"apps", "linuxApps", "images", "videos", "audio", "documents", "system", "free"}) values.put(key, 0L);
        long total = 0, used = 0;
        try {
            StorageStatsManager manager = context.getSystemService(StorageStatsManager.class);
            UUID volume = StorageManager.UUID_DEFAULT;
            StorageStats userStats = manager.queryStatsForUser(volume, Process.myUserHandle());
            used = userStats.getAppBytes() + userStats.getDataBytes() + userStats.getCacheBytes();
            total = new File("/data").getTotalSpace();
            long free = new File("/data").getUsableSpace();
            PackageManager pm = context.getPackageManager();
            for (PackageInfo info : pm.getInstalledPackages(0)) {
                if (info.applicationInfo == null) continue;
                try {
                    StorageStats stats = manager.queryStatsForPackage(volume, info.packageName, Process.myUserHandle());
                    long bytes = stats.getAppBytes() + stats.getDataBytes() + stats.getCacheBytes();
                    if (isLinuxPackage(info.packageName)) values.put("linuxApps", values.get("linuxApps") + bytes);
                    else values.put("apps", values.get("apps") + bytes);
                } catch (Exception e) { Log.w(TAG, "Package storage query failed package=" + info.packageName, e); }
            }
            ExternalStorageStats external = manager.queryExternalStatsForUser(volume, Process.myUserHandle());
            values.put("images", external.getImageBytes());
            values.put("videos", external.getVideoBytes());
            values.put("audio", external.getAudioBytes());
            values.put("documents", Math.max(0, external.getTotalBytes() - external.getImageBytes() - external.getVideoBytes() - external.getAudioBytes()));
            long categorized = 0;
            for (Map.Entry<String, Long> entry : values.entrySet()) if (!"system".equals(entry.getKey()) && !"free".equals(entry.getKey())) categorized += entry.getValue();
            values.put("system", Math.max(0, used - categorized));
            values.put("free", free);
            result.put("total", total).put("used", used).put("free", free);
            JSONObject categories = new JSONObject(); for (Map.Entry<String, Long> entry : values.entrySet()) categories.put(entry.getKey(), entry.getValue());
            result.put("categories", categories);
            JSONArray volumes = new JSONArray();
            for (StorageVolume storageVolume : context.getSystemService(StorageManager.class).getStorageVolumes()) {
                File directory = storageVolume.getDirectory();
                if (directory == null) continue;
                try {
                    StatFs stat = new StatFs(directory.getAbsolutePath());
                    long volumeTotal = stat.getTotalBytes();
                    long volumeFree = stat.getAvailableBytes();
                    volumes.put(new JSONObject().put("id", storageVolume.getUuid() == null ? "private" : storageVolume.getUuid())
                            .put("description", storageVolume.getDescription(context)).put("mountPoint", directory.getAbsolutePath())
                            .put("total", volumeTotal).put("used", Math.max(0, volumeTotal - volumeFree)).put("free", volumeFree));
                } catch (Exception e) { Log.e(TAG, "Volume space query failed path=" + directory, e); }
            }
            result.put("volumes", volumes);
        } catch (Exception e) {
            Log.e(TAG, "Storage usage query failed", e);
            try { result.put("total", total).put("used", used).put("free", 0).put("categories", new JSONObject()); }
            catch (JSONException encoding) { Log.e(TAG, "Storage error result encoding failed", encoding); }
        }
        return result;
    }

    private JSONObject clearCaches() throws Exception {
        StorageStatsManager stats = context.getSystemService(StorageStatsManager.class);
        long before = stats.queryStatsForUser(StorageManager.UUID_DEFAULT, Process.myUserHandle()).getCacheBytes();
        long targetFreeBytes = new File("/data").getTotalSpace();
        saveLastRun("clear_caches", System.currentTimeMillis());
        context.getPackageManager().freeStorageAndNotify(targetFreeBytes,
                new IPackageDataObserver.Stub() {
                    @Override public void onRemoveCompleted(String packageName, boolean succeeded) {
                        try {
                            long after = stats.queryStatsForUser(StorageManager.UUID_DEFAULT, Process.myUserHandle()).getCacheBytes();
                            long freed = Math.max(0, before - after);
                            emit("maintenance", new JSONObject().put("command", "clear_caches")
                                    .put("succeeded", succeeded).put("freedBytes", freed).toString());
                        } catch (Exception e) { Log.e(TAG, "Cache cleanup completion query failed succeeded=" + succeeded, e); }
                    }
                });
        return new JSONObject().put("message", "Cache cleanup started.").put("pending", true);
    }

    private JSONObject startStorageOptimisation() throws Exception {
        IStorageManager storage = IStorageManager.Stub.asInterface(ServiceManager.getService("mount"));
        if (storage == null) throw new IllegalStateException("mount service is unavailable for fstrim");
        saveLastRun("optimise_storage", System.currentTimeMillis());
        storage.fstrim(0, new IVoldTaskListener.Stub() {
            @Override public void onStatus(int status, PersistableBundle extras) {
                // Progress is not exposed by vold; completion below reports the final result.
            }
            @Override public void onFinished(int status, PersistableBundle extras) {
                try {
                    if (extras != null) extras.size();
                    emit("maintenance", new JSONObject().put("command", "optimise_storage")
                            .put("succeeded", status == 0).toString());
                } catch (JSONException e) { Log.e(TAG, "Storage optimisation result encoding failed status=" + status, e); }
            }
        });
        return new JSONObject().put("message", "Storage optimisation started.").put("pending", true);
    }

    private void saveLastRun(String key, long time) {
        context.getSharedPreferences("system-maintenance", Context.MODE_PRIVATE).edit().putLong(key, time).apply();
    }

    private JSONObject diskHealthRequest(String command, String disk) {
        // The init-created socket is optional. A missing service is a normal no-SMART fallback.
        try (android.net.LocalSocket socket = new android.net.LocalSocket()) {
            socket.connect(new android.net.LocalSocketAddress("matonos-diskhealth", android.net.LocalSocketAddress.Namespace.RESERVED));
            socket.setSoTimeout(3000);
            socket.getOutputStream().write((new JSONObject().put("command", command).put("disk", disk).toString() + "\n").getBytes(StandardCharsets.UTF_8));
            socket.getOutputStream().flush();
            BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            String response = reader.readLine();
            if (response == null) throw new IllegalStateException("disk health daemon returned EOF command=" + command + " disk=" + disk);
            return new JSONObject(response);
        } catch (Exception e) {
            Log.w(TAG, "Disk health unavailable command=" + command + " disk=" + disk + ": " + e);
            try { return new JSONObject().put("health", "Not available").put("smart", new JSONObject()); }
            catch (JSONException encoding) { throw new IllegalStateException("disk fallback JSON failed", encoding); }
        }
    }

    private static boolean isLinuxPackage(String name) {
        // Stub package identity uses the documented flatpak.<app id> prefix.
        return "org.matonos.linux".equals(name) || name.startsWith("flatpak.");
    }
    private static String transport(File entry) throws Exception {
        String path = entry.getCanonicalPath().toLowerCase(Locale.ROOT);
        if (path.contains("nvme")) return "NVMe";
        if (path.contains("usb")) return "USB";
        if (path.contains("virtio") || entry.getName().startsWith("vd")) return "virtio";
        if (path.contains("ata") || path.contains("sata")) return "SATA";
        if (entry.getName().startsWith("sd")) return "SCSI";
        return "Other";
    }
    private static Object sysfsBoolean(File file) {
        String value = readText(file);
        if ("1".equals(value)) return true;
        if ("0".equals(value)) return false;
        return JSONObject.NULL;
    }
    private static String readText(File file) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String value = reader.readLine(); return value == null ? "" : value.trim();
        } catch (java.io.FileNotFoundException e) {
            if (file.exists()) Log.e(TAG, "Sysfs/proc entry could not be opened path=" + file, e);
            return "";
        } catch (Exception e) {
            Log.e(TAG, "Sysfs/proc entry read failed path=" + file, e);
            return "";
        }
    }
    private static long readLong(String path, long fallback) {
        String value = readText(new File(path));
        if (value.isEmpty()) return fallback;
        try { return Long.parseLong(value); }
        catch (NumberFormatException e) { Log.e(TAG, "Numeric sysfs/proc value invalid path=" + path + " value=" + value, e); return fallback; }
    }
    private static long parseHex(String value) { try { return Long.parseLong(value.startsWith("0x") ? value.substring(2) : value, 16); } catch (NumberFormatException e) { return 0; } }
    private static String firstNonEmpty(String... values) { for (String value : values) if (value != null && !value.isEmpty()) return value; return ""; }
    private static final class Subscription {
        final String topic; final vendor.matonos.channel.IChannelListener listener;
        Subscription(String topic, vendor.matonos.channel.IChannelListener listener) { this.topic = topic; this.listener = listener; }
        @Override public boolean equals(Object other) { return other instanceof Subscription && topic.equals(((Subscription) other).topic) && listener.asBinder().equals(((Subscription) other).listener.asBinder()); }
        @Override public int hashCode() { return topic.hashCode() * 31 + listener.asBinder().hashCode(); }
    }
}
