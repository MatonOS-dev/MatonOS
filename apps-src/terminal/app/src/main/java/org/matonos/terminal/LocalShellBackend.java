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

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** In-process local shell backend. Each session runs as Terminal's Android app UID. */
public final class LocalShellBackend extends Service {
    private static final String TAG = "TerminalLocalShell";
    static { System.loadLibrary("maton_terminal_pty"); }
    private final ExecutorService workers = Executors.newCachedThreadPool();

    private static native int[] nativeOpen(String home, String cache, int cols, int rows) throws IOException;
    private static native int nativeRead(int fd, byte[] bytes) throws IOException;
    private static native void nativeWrite(int fd, byte[] bytes) throws IOException;
    private static native void nativeResize(int fd, int cols, int rows) throws IOException;
    private static native int nativeCloseAndWait(int fd, int pid) throws IOException;
    private static native void nativeStop(int pid) throws IOException;

    private final ITerminalBackend.Stub binder = new ITerminalBackend.Stub() {
        @Override public Bundle info() {
            Bundle info = new Bundle();
            info.putString("id", "org.matonos.terminal.local");
            info.putString("label", "Local shell");
            info.putInt("icon", android.R.drawable.ic_menu_view);
            info.putStringArray("capabilities", new String[]{"pty", "resize", "local"});
            info.putBoolean("available", true);
            return info;
        }
        @Override public ITerminalSession open(int cols, int rows, ITerminalClient client) throws RemoteException {
            try {
                int[] process = nativeOpen(getFilesDir().getAbsolutePath(), getCacheDir().getAbsolutePath(), cols, rows);
                if (process == null || process.length != 2) throw new IOException("PTY open returned no process handles");
                Session session = new Session(process[0], process[1], client);
                workers.execute(session::readLoop);
                return session;
            } catch (Exception error) {
                Log.e(TAG, "Opening local PTY failed cols=" + cols + " rows=" + rows, error);
                throw new RemoteException("Could not open local shell: " + error.getMessage());
            }
        }
    };

    @Override public IBinder onBind(Intent intent) { return binder; }
    @Override public void onDestroy() { workers.shutdownNow(); super.onDestroy(); }

    private final class Session extends ITerminalSession.Stub {
        private final int fd, pid;
        private final ITerminalClient client;
        private volatile boolean closed;
        Session(int fd, int pid, ITerminalClient client) { this.fd = fd; this.pid = pid; this.client = client; }
        @Override public void write(byte[] bytes) throws RemoteException {
            if (closed) return;
            try { nativeWrite(fd, bytes); }
            catch (IOException error) { Log.e(TAG, "Writing local PTY failed fd=" + fd + " pid=" + pid, error); throw new RemoteException(error.getMessage()); }
        }
        @Override public void resize(int cols, int rows) {
            if (closed) return;
            try { nativeResize(fd, cols, rows); }
            catch (IOException error) { Log.e(TAG, "Resizing local PTY failed fd=" + fd + " pid=" + pid + " cols=" + cols + " rows=" + rows, error); }
        }
        void readLoop() {
            int exit = -1;
            byte[] buffer = new byte[4096];
            try {
                while (!closed) {
                    int count = nativeRead(fd, buffer);
                    if (count <= 0) break;
                    byte[] chunk = new byte[count];
                    System.arraycopy(buffer, 0, chunk, 0, count);
                    client.output(chunk);
                }
            } catch (Exception error) { if (!closed) Log.e(TAG, "Reading local PTY failed fd=" + fd + " pid=" + pid, error); }
            try { exit = nativeCloseAndWait(fd, pid); }
            catch (IOException error) { Log.e(TAG, "Reaping local shell failed fd=" + fd + " pid=" + pid, error); }
            closed = true;
            try { client.exited(exit); }
            catch (RemoteException error) { Log.e(TAG, "Reporting local shell exit failed pid=" + pid + " status=" + exit, error); }
        }
        @Override public void close() {
            if (closed) return;
            closed = true;
            try { nativeStop(pid); }
            catch (IOException error) { Log.e(TAG, "Stopping local shell failed fd=" + fd + " pid=" + pid, error); }
        }
    }
}
