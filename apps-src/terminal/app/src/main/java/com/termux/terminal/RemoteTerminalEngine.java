package com.termux.terminal;

import android.util.Log;

/** Termux VT emulator adapter for bytes from a remote ADB stream. */
public final class RemoteTerminalEngine extends TerminalOutput {
    private static final String TAG = "MatonTerminal.VT";

    public interface Input {
        void write(byte[] bytes);
        void resize(int columns, int rows);
        void bell();
        void copy(String text);
        void paste();
    }

    private final Input input;
    private final TerminalEmulator emulator;

    public RemoteTerminalEngine(Input input) {
        this.input = input;
        emulator = new TerminalEmulator(this, 80, 24, null, null);
    }

    @Override public void write(byte[] data, int offset, int count) {
        input.write(java.util.Arrays.copyOfRange(data, offset, offset + count));
    }
    @Override public void titleChanged(String oldTitle, String newTitle) {
        Log.i(TAG, "Remote shell title changed title=" + newTitle);
    }
    @Override public void onCopyTextToClipboard(String text) { input.copy(text); }
    @Override public void onPasteTextFromClipboard() { input.paste(); }
    @Override public void onBell() { input.bell(); }
    @Override public void onColorsChanged() { }

    public TerminalEmulator emulator() { return emulator; }
    public void append(byte[] bytes, int length) { emulator.append(bytes, length); }
    public void resize(int columns, int rows) {
        emulator.resize(columns, rows);
        input.resize(columns, rows);
    }
}
