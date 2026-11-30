package org.matonos.terminal;

import android.app.Activity;
import android.content.Intent;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Bundle;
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
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import io.github.muntashirakon.adb.AdbStream;
import com.termux.terminal.RemoteTerminalEngine;
import com.termux.view.RemoteTerminalView;
import org.conscrypt.Conscrypt;
import java.security.Security;

/** Local-only Wireless debugging pairing and adb shell client. */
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
        showSetup();
    }

    private void showSetup() {
        root = column();
        root.setPadding(18, 14, 18, 8);
        setContentView(root);
        TextView title = text("Terminal · local ADB shell", 22, true);
        root.addView(title);
        TextView help = text("On this device, turn on Developer options → Wireless debugging → Pair device with pairing code. Pairing and shell connections are restricted to this device’s local addresses or 127.0.0.1.", 15, false);
        root.addView(help);
        addButton(root, "Open Developer options", this::openDeveloperOptions);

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
        addButton(toolbar, "＋", () -> connectFromField());
        addButton(toolbar, "−", () -> changeFont(-1));
        addButton(toolbar, "+", () -> changeFont(1));
        addButton(toolbar, "Copy", () -> { if (output != null) output.copyTranscript(); });
        addButton(toolbar, "Paste", () -> { if (output != null) output.pasteClipboard(); });
        addButton(toolbar, "Setup", this::showSetup);
        root.addView(toolbar);
        status = text("Connected to this device’s Wireless debugging service.", 12, false);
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

    private ShellSession openShell(TerminalAdbManager manager) throws IOException, InterruptedException {
        AdbStream stream;
        boolean shellV2;
        try {
            stream = manager.openStream("shell,v2,TERM=xterm-256color,raw:");
            shellV2 = true;
        } catch (Exception e) {
            Log.e(TAG, "ADB shell-v2 open failed; trying documented shell-v1 fallback", e);
            stream = manager.openStream("shell:");
            shellV2 = false;
        }
        return new ShellSession(stream, shellV2);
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

    @Override protected void onDestroy() {
        for (ShellSession session : sessions) session.close();
        try { if (adb != null) adb.close(); }
        catch (IOException e) { Log.e(TAG, "Closing ADB connection failed", e); }
        io.shutdownNow();
        super.onDestroy();
    }

    private final class ShellSession {
        final AdbStream stream;
        final InputStream input;
        final OutputStream outputStream;
        final boolean shellV2;
        final RemoteTerminalEngine engine;
        RemoteTerminalView view;
        private final Object writeLock = new Object();

        ShellSession(AdbStream stream, boolean shellV2) {
            this.stream = stream;
            this.shellV2 = shellV2;
            input = stream.openInputStream();
            outputStream = stream.openOutputStream();
            engine = new RemoteTerminalEngine(new RemoteTerminalEngine.Input() {
                @Override public void write(byte[] bytes) { sendBytes(bytes); }
                @Override public void resize(int columns, int rows) { sendWindowSize(columns, rows); }
                @Override public void bell() { runOnUiThread(() -> android.widget.Toast.makeText(TerminalActivity.this, "Terminal bell", Toast.LENGTH_SHORT).show()); }
                @Override public void copy(String text) {
                    runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("terminal", text)));
                }
                @Override public void paste() {
                    runOnUiThread(() -> {
                        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                        if (clipboard.hasPrimaryClip()) {
                            CharSequence text = clipboard.getPrimaryClip().getItemAt(0).coerceToText(TerminalActivity.this);
                            if (text != null) engine.emulator().paste(text.toString());
                        }
                    });
                }
            });
        }

        void startReader() {
            io.execute(() -> {
                byte[] buffer = new byte[4096];
                try {
                    if (shellV2) readShellV2(buffer);
                    else readShellV1(buffer);
                    Log.i(TAG, "ADB shell ended normally session=" + sessions.indexOf(this));
                    runOnUiThread(() -> setStatus("Shell ended. Connect again to open another session."));
                } catch (Exception e) {
                    if (e instanceof IOException && "Stream closed.".equals(e.getMessage())) {
                        Log.i(TAG, "ADB shell peer closed session=" + sessions.indexOf(this));
                        runOnUiThread(() -> setStatus("Shell ended. Connect again to open another session."));
                    } else {
                        Log.e(TAG, "ADB shell reader failed session=" + sessions.indexOf(this), e);
                        runOnUiThread(() -> setStatus("Shell disconnected: " + e.getClass().getSimpleName()));
                    }
                }
            });
        }

        private void readShellV1(byte[] buffer) throws IOException {
            int count;
            while ((count = input.read(buffer)) >= 0) {
                byte[] received = java.util.Arrays.copyOf(buffer, count);
                runOnUiThread(() -> {
                    engine.append(received, received.length);
                    if (view != null && selectedSession >= 0 && sessions.get(selectedSession) == this) view.redraw();
                });
            }
        }

        private void readShellV2(byte[] buffer) throws IOException {
            byte[] header = new byte[5];
            while (readFully(input, header, 0, header.length)) {
                int id = header[0] & 0xff;
                int length = (header[1] & 0xff) | ((header[2] & 0xff) << 8)
                        | ((header[3] & 0xff) << 16) | ((header[4] & 0xff) << 24);
                if (length < 0) throw new IOException("Invalid shell-v2 packet length " + length);
                byte[] payload = new byte[length];
                if (!readFully(input, payload, 0, length)) throw new IOException("Truncated shell-v2 payload");
                if (id == 1 || id == 2) {
                    runOnUiThread(() -> {
                        engine.append(payload, payload.length);
                        if (view != null && selectedSession >= 0 && sessions.get(selectedSession) == this) view.redraw();
                    });
                } else if (id == 3) {
                    int exit = payload.length > 0 ? payload[0] & 0xff : -1;
                    runOnUiThread(() -> setStatus("Shell exited with status " + exit + "."));
                    return;
                }
            }
        }

        private boolean readFully(InputStream in, byte[] bytes, int offset, int length) throws IOException {
            int done = 0;
            while (done < length) {
                int count = in.read(bytes, offset + done, length - done);
                if (count < 0) return false;
                done += count;
            }
            return true;
        }

        private void sendBytes(byte[] bytes) {
            io.execute(() -> {
                try { synchronized (writeLock) {
                    if (shellV2) {
                        outputStream.write(0);
                        writeLength(bytes.length);
                    }
                    outputStream.write(bytes);
                    outputStream.flush();
                }
                } catch (Exception e) {
                    Log.e(TAG, "ADB shell write failed session=" + sessions.indexOf(this), e);
                    runOnUiThread(() -> setStatus("Could not send input to shell: " + e.getClass().getSimpleName()));
                }
            });
        }

        private void sendWindowSize(int columns, int rows) {
            if (!shellV2) return;
            io.execute(() -> {
                try { synchronized (writeLock) {
                    outputStream.write(5);
                    writeLength(16);
                    writeInt(rows);
                    writeInt(columns);
                    writeInt(0);
                    writeInt(0);
                    outputStream.flush();
                }
                } catch (Exception e) {
                    Log.e(TAG, "ADB shell window-size update failed columns=" + columns + " rows=" + rows, e);
                }
            });
        }

        private void writeLength(int length) throws IOException {
            outputStream.write(length & 0xff);
            outputStream.write((length >>> 8) & 0xff);
            outputStream.write((length >>> 16) & 0xff);
            outputStream.write((length >>> 24) & 0xff);
        }
        private void writeInt(int value) throws IOException { writeLength(value); }

        void close() {
            try { stream.close(); }
            catch (IOException e) { Log.e(TAG, "Closing ADB shell stream failed session=" + sessions.indexOf(this), e); }
        }
    }
}
