package org.matonos.terminal;

import android.app.Service;
import android.content.Intent;
import android.os.Bundle;
import android.os.IBinder;
import android.os.RemoteException;
import android.util.Log;

import org.matonos.terminal.backend.ITerminalBackend;
import org.matonos.terminal.backend.ITerminalClient;
import org.matonos.terminal.backend.ITerminalSession;
import io.github.muntashirakon.adb.AdbStream;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Bundled local ADB implementation of the public Terminal backend contract. */
public final class AdbBackendService extends Service {
    private static final String TAG = "TerminalAdbBackend";
    private final ExecutorService workers = Executors.newCachedThreadPool();
    private TerminalAdbManager adb;

    private final ITerminalBackend.Stub binder = new ITerminalBackend.Stub() {
        @Override public Bundle info() {
            Bundle info = new Bundle();
            info.putString("id", "org.matonos.terminal.adb");
            info.putString("label", "Local ADB shell");
            info.putInt("icon", android.R.drawable.ic_menu_manage);
            info.putStringArray("capabilities", new String[]{"pty", "resize", "wireless-debugging"});
            info.putBoolean("available", true);
            return info;
        }

        @Override public ITerminalSession open(int cols, int rows, ITerminalClient client) throws RemoteException {
            try {
                if (adb == null) adb = new TerminalAdbManager(AdbBackendService.this);
                if (!adb.isConnected()) {
                    int port = getSharedPreferences("terminal", MODE_PRIVATE).getInt("adb_port", -1);
                    if (port < 1 || !adb.connect("127.0.0.1", port))
                        throw new IOException("Wireless debugging is off or not paired; pair and connect from Terminal first");
                }
                AdbStream stream = adb.openStream("shell,v2,TERM=xterm-256color,raw:");
                BackendSession session = new BackendSession(stream, client);
                session.resize(cols, rows);
                workers.execute(session::readLoop);
                return session;
            } catch (Exception error) {
                Log.e(TAG, "Opening local ADB shell failed cols=" + cols + " rows=" + rows, error);
                throw new RemoteException("Could not open local ADB shell: " + error.getMessage());
            }
        }
    };

    @Override public IBinder onBind(Intent intent) { return binder; }

    @Override public void onDestroy() {
        workers.shutdownNow();
        try { if (adb != null) adb.close(); }
        catch (IOException error) { Log.e(TAG, "Closing ADB backend connection failed", error); }
        super.onDestroy();
    }

    private static final class BackendSession extends ITerminalSession.Stub {
        private final AdbStream stream;
        private final ITerminalClient client;
        private final InputStream input;
        private final OutputStream output;
        private final Object lock = new Object();
        private volatile boolean closed;
        BackendSession(AdbStream stream, ITerminalClient client) {
            this.stream = stream; this.client = client;
            input = stream.openInputStream(); output = stream.openOutputStream();
        }
        @Override public void write(byte[] bytes) throws RemoteException {
            try { synchronized (lock) { if (!closed) { output.write(0); length(bytes.length); output.write(bytes); output.flush(); } } }
            catch (IOException error) { Log.e(TAG, "Writing shell-v2 stdin failed", error); throw new RemoteException(error.getMessage()); }
        }
        @Override public void resize(int cols, int rows) {
            try { synchronized (lock) { if (!closed) { output.write(5); length(16); integer(rows); integer(cols); integer(0); integer(0); output.flush(); } } }
            catch (IOException error) { Log.e(TAG, "Sending shell-v2 window size failed cols=" + cols + " rows=" + rows, error); }
        }
        private void length(int value) throws IOException { output.write(value & 255); output.write(value >>> 8 & 255); output.write(value >>> 16 & 255); output.write(value >>> 24 & 255); }
        private void integer(int value) throws IOException { length(value); }
        void readLoop() {
            int exit = -1;
            try {
                byte[] header = new byte[5];
                while (!closed && readFully(header)) {
                    int id = header[0] & 255;
                    int size = (header[1] & 255) | ((header[2] & 255) << 8) | ((header[3] & 255) << 16) | ((header[4] & 255) << 24);
                    if (size < 0) throw new IOException("Invalid shell-v2 payload size=" + size);
                    byte[] data = new byte[size];
                    if (!readFully(data)) throw new IOException("Truncated shell-v2 payload size=" + size);
                    if (id == 1 || id == 2) client.output(data);
                    else if (id == 3) { exit = data.length == 0 ? -1 : data[0] & 255; break; }
                }
            } catch (Exception error) { if (!closed) Log.e(TAG, "ADB shell-v2 reader failed", error); }
            try { client.exited(exit); } catch (RemoteException error) { Log.e(TAG, "Reporting ADB shell exit failed code=" + exit, error); }
            close();
        }
        private boolean readFully(byte[] data) throws IOException {
            int offset = 0;
            while (offset < data.length) { int count = input.read(data, offset, data.length - offset); if (count < 0) return false; offset += count; }
            return true;
        }
        @Override public void close() {
            if (closed) return;
            closed = true;
            try { stream.close(); } catch (IOException error) { Log.e(TAG, "Closing ADB backend stream failed", error); }
        }
    }
}
