package org.matonos.terminal;

import android.app.Activity;
import android.content.Intent;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Bundle;
import android.os.IBinder;
import android.content.ComponentName;
import android.content.ServiceConnection;
import android.provider.Settings;
import android.text.InputType;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.content.ClipboardManager;
import android.content.ClipData;
import android.content.Context;
import android.graphics.Typeface;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.IOException;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.matonos.terminal.backend.ITerminalBackend;
import org.matonos.terminal.backend.ITerminalClient;
import org.matonos.terminal.backend.ITerminalSession;

import com.termux.terminal.RemoteTerminalEngine;
import com.termux.view.RemoteTerminalView;
import org.conscrypt.Conscrypt;
import java.security.Security;

/** Local app-UID shell with an optional local Wireless debugging backend. */
public final class TerminalActivity extends Activity {
    private static final String TAG = "MatonTerminal";
    private static final String PAIR_SERVICE = "_adb-tls-pairing._tcp.";
    private static final String CONNECT_SERVICE = "_adb-tls-connect._tcp.";
    private static final int LOCAL_NETWORK_PERMISSION_REQUEST = 42;
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final List<ShellSession> sessions = new ArrayList<>();
    private TerminalAdbManager adb;
    private LinearLayout root;
    private LinearLayout tabs;
    private TextView status;
    private EditText pairingCode;
    private EditText pairingPort;
    private EditText connectPort;
    private String pairingHost = "127.0.0.1";
    private RemoteTerminalView output;
    private int selectedSession = -1;
    private float fontSize = 14f;
    private NsdManager nsd;
    private NsdManager.DiscoveryListener discovery;
    private ITerminalBackend adbBackend;
    private final ServiceConnection backendConnection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder service) { adbBackend = ITerminalBackend.Stub.asInterface(service); }
        @Override public void onServiceDisconnected(ComponentName name) { adbBackend = null; Log.e(TAG, "ADB backend service disconnected component=" + name); }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        try {
            Conscrypt.setUseEngineSocketByDefault(true);
            Security.insertProviderAt(Conscrypt.newProvider(), 1);
            adb = new TerminalAdbManager(this);
        } catch (Exception e) {
            Log.e(TAG, "Failed to initialize persistent ADB identity / TLS provider", e);
        }
        nsd = (NsdManager) getSystemService(NSD_SERVICE);
        fontSize = getSharedPreferences("terminal", MODE_PRIVATE).getFloat("font_size", 14f);
        startService(new Intent(this, LocalShellBackend.class));
        bindService(new Intent(this, AdbBackendService.class), backendConnection, BIND_AUTO_CREATE);
        openDefaultBackend();
    }

    private void showSetup() {
        root = column();
        root.setPadding(18, 14, 18, 8);
        setContentView(root);
        TextView title = text("Terminal · ADB backend", 22, true);
        root.addView(title);
        TextView help = text("On this device, turn on Developer options → Wireless debugging → Pair device with pairing code. Pairing and shell connections are restricted to this device’s local addresses or 127.0.0.1.", 15, false);
        root.addView(help);
        addButton(root, "Open Developer options", this::openDeveloperOptions);
        addButton(root, "Backends", this::showBackends);
        addButton(root, "Open Local shell", () -> openExternalBackend(new ComponentName(this, LocalShellBackend.class)));

        LinearLayout discoverRow = row();
        addButton(discoverRow, "Discover pairing", () -> discover(PAIR_SERVICE, true));
        addButton(discoverRow, "Discover connection", () -> discover(CONNECT_SERVICE, false));
        root.addView(discoverRow);

        pairingCode = field("6-digit pairing code", InputType.TYPE_CLASS_NUMBER);
        pairingPort = field("Pairing port", InputType.TYPE_CLASS_NUMBER);
        root.addView(pairingCode);
        root.addView(pairingPort);
        addButton(root, "Pair this device", this::pair);

        connectPort = field("Wireless debugging connection port", InputType.TYPE_CLASS_NUMBER);
        root.addView(connectPort);
        addButton(root, "Connect and open shell", () -> connectFromField());
        status = text("Wireless debugging is not connected. Enable it in Developer options; Terminal will not enable it for you.", 14, false);
        root.addView(status);
    }

    private void discover(String serviceType, boolean forPairing) {
        if (!hasLocalNetworkPermission()) return;
        if (nsd == null) {
            setStatus("Network service discovery is unavailable. Enter the port shown by Wireless debugging.");
            return;
        }
        try {
            if (discovery != null) nsd.stopServiceDiscovery(discovery);
        } catch (IllegalArgumentException e) {
            Log.e(TAG, "Stopping previous NSD discovery failed", e);
        }
        discovery = new NsdManager.DiscoveryListener() {
            @Override public void onDiscoveryStarted(String type) { setStatus("Searching local addresses for " + type); }
            @Override public void onServiceFound(NsdServiceInfo service) {
                if (!serviceType.equals(service.getServiceType())) return;
                nsd.resolveService(service, new NsdManager.ResolveListener() {
                    @Override public void onResolveFailed(NsdServiceInfo found, int error) {
                        Log.e(TAG, "Resolve NSD service failed name=" + found.getServiceName() + " error=" + error);
                        setStatus("Could not resolve the local Wireless debugging service. Enter its displayed port.");
                    }
                    @Override public void onServiceResolved(NsdServiceInfo found) {
                        InetAddress address = found.getHost();
                        if (address == null || !isThisDevice(address)) {
                            Log.e(TAG, "Rejecting non-local NSD service address=" + address);
                            setStatus("A discovered service was not on this device; it was rejected.");
                            return;
                        }
                        if (forPairing) {
                            pairingPort.setText(Integer.toString(found.getPort()));
                            pairingHost = address.getHostAddress();
                        }
                        else connectPort.setText(Integer.toString(found.getPort()));
                        setStatus("Found this device’s " + (forPairing ? "pairing" : "connection") + " service on " + address.getHostAddress() + ".");
                        if (!forPairing) connect(address.getHostAddress(), found.getPort());
                    }
                });
            }
            @Override public void onServiceLost(NsdServiceInfo service) { Log.e(TAG, "Local Wireless debugging service lost: " + service); }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onStartDiscoveryFailed(String type, int error) {
                Log.e(TAG, "NSD discovery start failed type=" + type + " error=" + error);
                setStatus("Wireless debugging discovery failed. It may be off; turn it on in Developer options.");
                nsd.stopServiceDiscovery(this);
            }
            @Override public void onStopDiscoveryFailed(String type, int error) {
                Log.e(TAG, "NSD discovery stop failed type=" + type + " error=" + error);
            }
        };
        nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, discovery);
    }

    private void pair() {
        if (!hasLocalNetworkPermission()) return;
        if (!ready()) return;
        String code = pairingCode.getText().toString().trim();
        int port = parsePort(pairingPort);
        if (!code.matches("[0-9]{6}") || port < 1) {
            setStatus("Enter the six-digit pairing code and the pairing port shown on this device.");
            return;
        }
        io.execute(() -> {
            try {
                adb.setHostAddress("127.0.0.1");
                boolean paired = adb.pair(pairingHost, port, code);
                runOnUiThread(() -> setStatus(paired ? "Pairing succeeded. Use the separate Wireless debugging connection port to open a shell." : "Pairing did not complete. Check the code and port, then try again."));
            } catch (Exception e) {
                    Log.e(TAG, "Wireless debugging pairing failed host=" + pairingHost + " port=" + port, e);
                runOnUiThread(() -> setStatus("Pairing failed: " + e.getClass().getSimpleName() + ". Check the code/port and confirm Wireless debugging is on."));
            }
        });
    }

    private void connectFromField() {
        int port = parsePort(connectPort);
        if (port < 1) {
            setStatus("Enter the connection port shown on the Wireless debugging screen, or discover it.");
            return;
        }
        connect("127.0.0.1", port);
    }

    private void connect(String host, int port) {
        if (!hasLocalNetworkPermission()) return;
        if (!ready()) return;
        try {
            InetAddress address = InetAddress.getByName(host);
            if (!isThisDevice(address)) {
                setStatus("Connection refused: only localhost or this device’s own addresses are allowed.");
                Log.e(TAG, "Rejected non-local ADB connection host=" + host + " port=" + port);
                return;
            }
        } catch (Exception e) {
            Log.e(TAG, "Invalid local ADB address host=" + host + " port=" + port, e);
            setStatus("Could not validate the local address.");
            return;
        }
        io.execute(() -> {
            try {
                getSharedPreferences("terminal", MODE_PRIVATE).edit().putInt("adb_port", port).apply();
                adb.setHostAddress(host);
                if (!adb.isConnected() && !adb.connect(host, port)) {
                    throw new IOException("ADB connection returned false");
                }
                ShellSession session = openShell(adb);
                runOnUiThread(() -> {
                    sessions.add(session);
                    showTerminal(sessions.size() - 1);
                    setStatus("Connected to this device’s Wireless debugging service.");
                    session.startReader();
                });
            } catch (Exception e) {
                Log.e(TAG, "ADB TLS connection or shell open failed host=" + host + " port=" + port + "; errno unavailable", e);
                runOnUiThread(() -> setStatus("Could not open the local shell. Wireless debugging may be off or not paired: " + e.getClass().getSimpleName()));
            }
        });
    }

    private boolean ready() {
        if (adb == null) {
            setStatus("ADB identity setup failed. See the error log; clear app storage only if you want to create a new paired identity.");
            return false;
        }
        return true;
    }

    private boolean hasLocalNetworkPermission() {
        if (android.os.Build.VERSION.SDK_INT < 37
                || checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") ==
                android.content.pm.PackageManager.PERMISSION_GRANTED) return true;
        requestPermissions(new String[]{"android.permission.ACCESS_LOCAL_NETWORK"}, LOCAL_NETWORK_PERMISSION_REQUEST);
        setStatus("Allow local network access so Terminal can discover and connect to this device’s Wireless debugging service.");
        return false;
    }

    private void showTerminal(int index) {
        selectedSession = index;
        for (ShellSession session : sessions) session.view = null;
        root = column();
        root.setPadding(6, 4, 6, 4);
        setContentView(root);
        LinearLayout toolbar = row();
        addButton(toolbar, "＋", this::openDefaultBackend);
        addButton(toolbar, "New tab with…", this::showNewBackendMenu);
        addButton(toolbar, "−", () -> changeFont(-1));
        addButton(toolbar, "+", () -> changeFont(1));
        addButton(toolbar, "Copy", () -> { if (output != null) output.copyTranscript(); });
        addButton(toolbar, "Paste", () -> { if (output != null) output.pasteClipboard(); });
        addButton(toolbar, "ADB setup", this::showSetup);
        addButton(toolbar, "Backends", this::showBackends);
        root.addView(toolbar);
        status = text("Shell running.", 12, false);
        root.addView(status);
        tabs = row();
        for (int i = 0; i < sessions.size(); i++) {
            final int tab = i;
            Button button = new Button(this);
            button.setText("Shell " + (i + 1));
            button.setOnClickListener(v -> showTerminal(tab));
            tabs.addView(button, new LinearLayout.LayoutParams(0, dp(44), 1));
        }
        root.addView(tabs);
        output = new RemoteTerminalView(this);
        root.addView(output, new LinearLayout.LayoutParams(-1, 0, 1));
        sessions.get(index).view = output;
        output.attach(sessions.get(index).engine);
        output.setFontSize((int) fontSize);
        output.requestFocus();
    }

    private void changeFont(int delta) {
        fontSize = Math.max(8f, fontSize + delta);
        getSharedPreferences("terminal", MODE_PRIVATE).edit().putFloat("font_size", fontSize).apply();
        if (output != null) output.setFontSize((int) fontSize);
    }

    private void setDefaultFontSize() {
        fontSize = 14f;
        getSharedPreferences("terminal", MODE_PRIVATE).edit().putFloat("font_size", fontSize).apply();
        if (output != null) output.setFontSize((int) fontSize);
    }

    private void openDeveloperOptions() {
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS));
        } catch (Exception e) {
            Log.e(TAG, "Could not open Developer options settings", e);
            Toast.makeText(this, "Open Settings → System → Developer options → Wireless debugging", Toast.LENGTH_LONG).show();
        }
    }

    private boolean isThisDevice(InetAddress address) {
        if (address.isLoopbackAddress()) return true;
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (InetAddress own : Collections.list(network.getInetAddresses())) {
                    if (own.equals(address)) return true;
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "Could not enumerate local network addresses for ADB restriction", e);
        }
        return false;
    }

    private int parsePort(EditText edit) {
        try {
            int value = Integer.parseInt(edit.getText().toString().trim());
            return value >= 1 && value <= 65535 ? value : -1;
        } catch (Exception e) {
            return -1;
        }
    }

    private void setStatus(String message) {
        if (status != null) status.setText(message);
        else if (root != null) {
            status = text(message, 14, false);
            root.addView(status);
        }
    }

    private ShellSession openShell(TerminalAdbManager manager) throws Exception {
        if (adbBackend == null) throw new IOException("ADB backend service is not bound");
        Bundle info = adbBackend.info();
        if (!"org.matonos.terminal.adb".equals(info.getString("id"))) throw new IOException("Unexpected default backend");
        return new ShellSession(adbBackend);
    }

    private void showBackends() {
        root = column(); root.setPadding(18, 14, 18, 8); setContentView(root);
        root.addView(text("Terminal backends", 22, true));
        root.addView(text("Preinstalled backends are enabled by default. Newly installed backends must be enabled here before use.", 15, false));
        android.content.pm.PackageManager pm = getPackageManager();
        android.content.Intent query = new Intent("org.matonos.terminal.BACKEND");
        java.util.List<android.content.pm.ResolveInfo> found = pm.queryIntentServices(query, android.content.pm.PackageManager.ResolveInfoFlags.of(0));
        for (android.content.pm.ResolveInfo service : found) {
            String pkg = service.serviceInfo.packageName;
            String cls = service.serviceInfo.name;
            String component = pkg + "/" + cls;
            boolean preinstalled = (service.serviceInfo.applicationInfo.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) != 0;
            android.content.SharedPreferences prefs = getSharedPreferences("terminal", MODE_PRIVATE);
            boolean enabled = prefs.getBoolean("backend:" + component, preinstalled);
            android.widget.CheckBox checkbox = new android.widget.CheckBox(this);
            checkbox.setText(service.loadLabel(pm) + "  (" + pkg + ")"); checkbox.setTextColor(0xffeeeeee); checkbox.setChecked(enabled);
            checkbox.setOnCheckedChangeListener((button, checked) -> prefs.edit().putBoolean("backend:" + component, checked).apply());
            root.addView(checkbox);
            TextView reason = text("Checking backend availability…", 13, false);
            root.addView(reason);
            Intent backendIntent = new Intent("org.matonos.terminal.BACKEND")
                    .setComponent(new ComponentName(pkg, cls));
            ServiceConnection probe = new ServiceConnection() {
                @Override public void onServiceConnected(ComponentName name, IBinder binder) {
                    try {
                        Bundle info = ITerminalBackend.Stub.asInterface(binder).info();
                        runOnUiThread(() -> {
                            boolean available = info.getBoolean("available", false);
                            reason.setText(available ? "Available" : info.getString("reason", "Backend unavailable"));
                            if (!available) {
                                checkbox.setEnabled(false);
                                checkbox.setChecked(false);
                                prefs.edit().putBoolean("backend:" + component, false).apply();
                            }
                        });
                    } catch (Exception e) {
                        Log.e(TAG, "Reading backend availability failed component=" + name, e);
                        runOnUiThread(() -> { reason.setText("Could not read backend availability: " + e.getMessage()); checkbox.setEnabled(false); });
                    } finally { try { unbindService(this); } catch (Exception ignored) { } }
                }
                @Override public void onServiceDisconnected(ComponentName name) { runOnUiThread(() -> reason.setText("Backend disconnected")); }
            };
            if (!bindService(backendIntent, probe, BIND_AUTO_CREATE)) {
                reason.setText("Backend service could not be started"); checkbox.setEnabled(false);
            }
        }
        java.util.ArrayList<String> defaultLabels = new java.util.ArrayList<>();
        java.util.ArrayList<String> defaultComponents = new java.util.ArrayList<>();
        android.content.SharedPreferences prefs = getSharedPreferences("terminal", MODE_PRIVATE);
        for (android.content.pm.ResolveInfo service : found) {
            String component = service.serviceInfo.packageName + "/" + service.serviceInfo.name;
            boolean system = (service.serviceInfo.applicationInfo.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) != 0;
            if (!prefs.getBoolean("backend:" + component, system)) continue;
            defaultLabels.add(String.valueOf(service.loadLabel(pm))); defaultComponents.add(component);
        }
        addButton(root, "Choose default backend", () -> new android.app.AlertDialog.Builder(this)
                .setTitle("Default backend")
                .setItems(defaultLabels.toArray(new String[0]), (dialog, which) -> {
                    prefs.edit().putString("default_component", defaultComponents.get(which)).apply();
                    Toast.makeText(this, "Default backend: " + defaultLabels.get(which), Toast.LENGTH_SHORT).show();
                }).show());
        addButton(root, "Back", () -> {
            if (!sessions.isEmpty()) showTerminal(Math.min(Math.max(selectedSession, 0), sessions.size() - 1));
            else openDefaultBackend();
        });
    }

    private void showNewBackendMenu() {
        android.content.pm.PackageManager pm = getPackageManager();
        java.util.List<android.content.pm.ResolveInfo> services = pm.queryIntentServices(
                new Intent("org.matonos.terminal.BACKEND"), android.content.pm.PackageManager.ResolveInfoFlags.of(0));
        java.util.ArrayList<String> labels = new java.util.ArrayList<>();
        java.util.ArrayList<android.content.pm.ResolveInfo> enabled = new java.util.ArrayList<>();
        android.content.SharedPreferences prefs = getSharedPreferences("terminal", MODE_PRIVATE);
        for (android.content.pm.ResolveInfo item : services) {
            String key = item.serviceInfo.packageName + "/" + item.serviceInfo.name;
            boolean system = (item.serviceInfo.applicationInfo.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) != 0;
            if (!prefs.getBoolean("backend:" + key, system)) continue;
            enabled.add(item); labels.add(String.valueOf(item.loadLabel(pm)));
        }
        if (enabled.isEmpty()) { Toast.makeText(this, "No enabled terminal backends are installed.", Toast.LENGTH_LONG).show(); return; }
        new android.app.AlertDialog.Builder(this).setTitle("New tab with…")
                .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                    android.content.pm.ResolveInfo chosen = enabled.get(which);
                    if (chosen.serviceInfo.name.equals(AdbBackendService.class.getName())) connectFromField();
                    else openExternalBackend(new ComponentName(chosen.serviceInfo.packageName, chosen.serviceInfo.name));
                }).show();
    }

    private void openDefaultBackend() {
        String selected = getSharedPreferences("terminal", MODE_PRIVATE)
                .getString("default_component", getPackageName() + "/" + LocalShellBackend.class.getName());
        ComponentName component = ComponentName.unflattenFromString(selected);
        if (component == null) component = new ComponentName(this, LocalShellBackend.class);
        if (component.getClassName().equals(AdbBackendService.class.getName())) showSetup();
        else openExternalBackend(component);
    }

    private void openExternalBackend(ComponentName component) {
        Intent intent = new Intent("org.matonos.terminal.BACKEND").setComponent(component);
        ServiceConnection oneShot = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName name, IBinder binder) {
                unbindService(this);
                io.execute(() -> {
                    try {
                        ITerminalBackend backend = ITerminalBackend.Stub.asInterface(binder);
                        Bundle info = backend.info();
                        if (!info.getBoolean("available", false)) {
                            runOnUiThread(() -> Toast.makeText(TerminalActivity.this, info.getString("reason", "Backend unavailable"), Toast.LENGTH_LONG).show());
                            return;
                        }
                        ShellSession session = new ShellSession(backend);
                        runOnUiThread(() -> { sessions.add(session); showTerminal(sessions.size() - 1); });
                    } catch (Exception error) {
                        Log.e(TAG, "Opening plugin backend failed component=" + name, error);
                        runOnUiThread(() -> showBackendError("Backend failed: " + error.getMessage()));
                    } catch (LinkageError error) {
                        Log.e(TAG, "Loading selected backend failed component=" + name, error);
                        runOnUiThread(() -> showBackendError("Backend could not start: " + error.getMessage()));
                    }
                });
            }
            @Override public void onServiceDisconnected(ComponentName name) { Log.e(TAG, "Plugin backend disconnected component=" + name); }
        };
        if (!bindService(intent, oneShot, BIND_AUTO_CREATE)) {
            Log.e(TAG, "Binding plugin backend failed component=" + component);
            Toast.makeText(this, "Could not start the selected backend.", Toast.LENGTH_LONG).show();
        }
    }

    private void showBackendError(String message) {
        root = column();
        root.setPadding(18, 14, 18, 8);
        setContentView(root);
        root.addView(text("Terminal could not open a shell", 22, true));
        root.addView(text(message, 15, false));
        addButton(root, "Retry Local shell", () -> openExternalBackend(new ComponentName(this, LocalShellBackend.class)));
        addButton(root, "Backends", this::showBackends);
        addButton(root, "ADB setup", this::showSetup);
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        view.setBackgroundColor(0xff202124);
        return view;
    }
    private LinearLayout row() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.HORIZONTAL);
        return view;
    }
    private TextView text(String value, int size, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(0xffeeeeee);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        view.setPadding(5, 6, 5, 6);
        return view;
    }
    private EditText field(String hint, int type) {
        EditText view = new EditText(this);
        view.setSingleLine(true);
        view.setHint(hint);
        view.setInputType(type);
        view.setTextColor(0xffeeeeee);
        view.setHintTextColor(0xffaaaaaa);
        return view;
    }
    private void addButton(LinearLayout parent, String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(v -> action.run());
        parent.addView(button, new LinearLayout.LayoutParams(-2, dp(48)));
    }
    private int dp(int value) { return (int) (value * getResources().getDisplayMetrics().density + 0.5f); }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.isMetaPressed()) {
            switch (event.getKeyCode()) {
                case KeyEvent.KEYCODE_C:
                    if (output != null) output.copySelection();
                    return true;
                case KeyEvent.KEYCODE_V:
                    if (output != null) output.pasteClipboard();
                    return true;
                case KeyEvent.KEYCODE_A:
                    if (output != null) output.selectAll();
                    return true;
                case KeyEvent.KEYCODE_T:
                    showNewBackendMenu();
                    return true;
                case KeyEvent.KEYCODE_W:
                    closeSelectedSession();
                    return true;
                case KeyEvent.KEYCODE_PLUS:
                case KeyEvent.KEYCODE_EQUALS:
                    changeFont(1); return true;
                case KeyEvent.KEYCODE_MINUS:
                    changeFont(-1); return true;
                case KeyEvent.KEYCODE_0:
                    setDefaultFontSize(); return true;
                default: break;
            }
        }
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.isCtrlPressed()) {
            if (event.getKeyCode() == KeyEvent.KEYCODE_EQUALS || event.getKeyCode() == KeyEvent.KEYCODE_PLUS) { changeFont(1); return true; }
            if (event.getKeyCode() == KeyEvent.KEYCODE_MINUS) { changeFont(-1); return true; }
            if (event.isShiftPressed() && (event.getKeyCode() == KeyEvent.KEYCODE_C || event.getKeyCode() == KeyEvent.KEYCODE_V)) {
                if (event.getKeyCode() == KeyEvent.KEYCODE_C && output != null) output.copyTranscript();
                else if (output != null) output.pasteClipboard();
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void closeSelectedSession() {
        if (selectedSession < 0 || selectedSession >= sessions.size()) return;
        sessions.remove(selectedSession).close();
        if (sessions.isEmpty()) { selectedSession = -1; openDefaultBackend(); }
        else showTerminal(Math.min(selectedSession, sessions.size() - 1));
    }

    @Override protected void onDestroy() {
        for (ShellSession session : sessions) session.close();
        try { if (adb != null) adb.close(); }
        catch (IOException e) { Log.e(TAG, "Closing ADB connection failed", e); }
        try { unbindService(backendConnection); }
        catch (Exception e) { Log.e(TAG, "Unbinding ADB backend service failed", e); }
        stopService(new Intent(this, LocalShellBackend.class));
        io.shutdownNow();
        super.onDestroy();
    }

    private final class ShellSession {
        final ITerminalSession backendSession;
        final RemoteTerminalEngine engine;
        RemoteTerminalView view;
        ShellSession(ITerminalBackend backend) throws Exception {
            final RemoteTerminalEngine[] engineRef = new RemoteTerminalEngine[1];
            backendSession = backend.open(80, 24, new ITerminalClient.Stub() {
                @Override public void output(byte[] bytes) {
                    runOnUiThread(() -> { RemoteTerminalEngine current = engineRef[0]; if (current != null) { current.append(bytes, bytes.length); if (view != null) view.redraw(); } });
                }
                @Override public void exited(int code) { runOnUiThread(() -> setStatus("Shell exited with status " + code + ".")); }
            });
            engine = new RemoteTerminalEngine(new RemoteTerminalEngine.Input() {
                @Override public void write(byte[] bytes) { io.execute(() -> { try { backendSession.write(bytes); } catch (Exception e) { Log.e(TAG, "Backend write failed session=" + sessions.indexOf(ShellSession.this), e); } }); }
                @Override public void resize(int columns, int rows) { io.execute(() -> { try { backendSession.resize(columns, rows); } catch (Exception e) { Log.e(TAG, "Backend resize failed cols=" + columns + " rows=" + rows, e); } }); }
                @Override public void bell() { runOnUiThread(() -> Toast.makeText(TerminalActivity.this, "Terminal bell", Toast.LENGTH_SHORT).show()); }
                @Override public void copy(String text) { runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("terminal", text))); }
                @Override public void paste() { runOnUiThread(() -> { ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE); if (clipboard.hasPrimaryClip()) { CharSequence text = clipboard.getPrimaryClip().getItemAt(0).coerceToText(TerminalActivity.this); if (text != null) engineRef[0].emulator().paste(text.toString()); } }); }
            });
            engineRef[0] = engine;
        }
        void receive(byte[] bytes) { engine.append(bytes, bytes.length); }
        void startReader() { }
        void close() { try { backendSession.close(); } catch (Exception e) { Log.e(TAG, "Closing backend terminal session failed session=" + sessions.indexOf(this), e); } }
    }
}
