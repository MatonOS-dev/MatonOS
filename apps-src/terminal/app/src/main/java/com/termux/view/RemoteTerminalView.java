package com.termux.view;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.text.InputType;
import android.util.AttributeSet;
import android.view.KeyEvent;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.content.ClipboardManager;
import android.content.ClipData;

import com.termux.terminal.RemoteTerminalEngine;
import com.termux.terminal.TerminalEmulator;

/** Small ADB-stream-backed view using Termux's Apache-licensed terminal renderer. */
public final class RemoteTerminalView extends View {
    private RemoteTerminalEngine session;
    private TerminalRenderer renderer = new TerminalRenderer(14, Typeface.MONOSPACE);
    private boolean ctrlDown;
    private boolean altDown;
    private int topRow;
    private boolean allSelected;
    private float touchY;
    private final GestureDetector gestures;

    public RemoteTerminalView(Context context) { super(context); gestures = new GestureDetector(context, new ScrollGesture()); initialize(); }
    public RemoteTerminalView(Context context, AttributeSet attrs) { super(context, attrs); gestures = new GestureDetector(context, new ScrollGesture()); initialize(); }
    private void initialize() {
        setFocusable(true);
        setFocusableInTouchMode(true);
        setBackgroundColor(Color.rgb(16, 16, 16));
        setLayerType(View.LAYER_TYPE_SOFTWARE, null);
    }

    public void attach(RemoteTerminalEngine engine) {
        session = engine;
        topRow = 0;
        updateSize();
        invalidate();
    }

    public void setFontSize(int size) {
        renderer = new TerminalRenderer(size, Typeface.MONOSPACE);
        updateSize();
        invalidate();
    }

    private void updateSize() {
        if (session == null || getWidth() <= 0 || getHeight() <= 0) return;
        int cols = Math.max(2, (int) (getWidth() / renderer.mFontWidth));
        int rows = Math.max(2, getHeight() / Math.max(1, renderer.mFontLineSpacing));
        if (cols != session.emulator().mColumns || rows != session.emulator().mRows) {
            session.resize(cols, rows);
            requestLayout();
        }
    }

    @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) { updateSize(); }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.drawColor(0xff101010);
        if (session != null) renderer.render(session.emulator(), canvas, topRow,
                allSelected ? 0 : -1, allSelected ? 0 : -1,
                allSelected ? session.emulator().mColumns - 1 : -1,
                allSelected ? session.emulator().mRows - 1 : -1);
    }

    public void redraw() { postInvalidateOnAnimation(); }

    public void copyTranscript() {
        if (session == null) return;
        String text = session.emulator().getScreen().getTranscriptText();
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("terminal", text));
    }

    public void selectAll() { allSelected = true; invalidate(); }

    public void copySelection() { if (allSelected) copyTranscript(); }

    public void pasteClipboard() {
        if (session == null) return;
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard.hasPrimaryClip()) {
            CharSequence text = clipboard.getPrimaryClip().getItemAt(0).coerceToText(getContext());
            if (text != null) session.emulator().paste(text.toString());
        }
    }

    public RemoteTerminalEngine engine() { return session; }

    @Override public boolean onTouchEvent(MotionEvent event) {
        gestures.onTouchEvent(event);
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
            touchY = event.getY();
            requestFocus();
        } else if (event.getActionMasked() == MotionEvent.ACTION_UP && Math.abs(event.getY() - touchY) < 12) {
            performClick();
            InputMethodManager input = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            input.showSoftInput(this, InputMethodManager.SHOW_IMPLICIT);
        }
        return true;
    }

    @Override public boolean performClick() {
        super.performClick();
        return true;
    }

    private final class ScrollGesture extends GestureDetector.SimpleOnGestureListener {
        @Override public boolean onDown(MotionEvent event) { return true; }
        @Override public boolean onScroll(MotionEvent first, MotionEvent current, float distanceX, float distanceY) {
            if (session == null) return false;
            int delta = Math.round(distanceY / Math.max(1, renderer.mFontLineSpacing));
            int oldest = -session.emulator().getScreen().getActiveTranscriptRows();
            topRow = Math.max(oldest, Math.min(0, topRow + delta));
            invalidate();
            return true;
        }
    }

    @Override public boolean onCheckIsTextEditor() { return true; }
    @Override public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
        outAttrs.inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
        outAttrs.imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI;
        return new BaseInputConnection(this, false) {
            @Override public boolean commitText(CharSequence text, int newCursorPosition) {
                send(text.toString());
                return true;
            }
            @Override public boolean deleteSurroundingText(int beforeLength, int afterLength) {
                if (beforeLength > 0) send("\u007f");
                return true;
            }
            @Override public boolean sendKeyEvent(KeyEvent event) { return onKeyDown(event.getKeyCode(), event); }
        };
    }

    @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
        allSelected = false;
        if (keyCode == KeyEvent.KEYCODE_CTRL_LEFT || keyCode == KeyEvent.KEYCODE_CTRL_RIGHT) { ctrlDown = true; return true; }
        if (keyCode == KeyEvent.KEYCODE_ALT_LEFT || keyCode == KeyEvent.KEYCODE_ALT_RIGHT) { altDown = true; return true; }
        if (event.getAction() != KeyEvent.ACTION_DOWN) return true;
        String sequence = keySequence(keyCode, event);
        if (sequence != null) { send(sequence); return true; }
        int cp = event.getUnicodeChar(event.getMetaState());
        if (cp == 0) return super.onKeyDown(keyCode, event);
        if (ctrlDown && cp >= 'a' && cp <= 'z') cp -= 'a' - 'A';
        if (ctrlDown && cp >= '@' && cp <= '_') cp &= 0x1f;
        if (altDown) send("\u001b");
        send(new String(Character.toChars(cp)));
        return true;
    }

    @Override public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_CTRL_LEFT || keyCode == KeyEvent.KEYCODE_CTRL_RIGHT) { ctrlDown = false; return true; }
        if (keyCode == KeyEvent.KEYCODE_ALT_LEFT || keyCode == KeyEvent.KEYCODE_ALT_RIGHT) { altDown = false; return true; }
        return super.onKeyUp(keyCode, event);
    }

    private String keySequence(int keyCode, KeyEvent event) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_ENTER: return "\r";
            case KeyEvent.KEYCODE_DEL: return "\u007f";
            case KeyEvent.KEYCODE_ESCAPE: return "\u001b";
            case KeyEvent.KEYCODE_TAB: return "\t";
            case KeyEvent.KEYCODE_DPAD_UP: return session.emulator().isCursorKeysApplicationMode() ? "\u001bOA" : "\u001b[A";
            case KeyEvent.KEYCODE_DPAD_DOWN: return session.emulator().isCursorKeysApplicationMode() ? "\u001bOB" : "\u001b[B";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return session.emulator().isCursorKeysApplicationMode() ? "\u001bOC" : "\u001b[C";
            case KeyEvent.KEYCODE_DPAD_LEFT: return session.emulator().isCursorKeysApplicationMode() ? "\u001bOD" : "\u001b[D";
            case KeyEvent.KEYCODE_MOVE_HOME: return "\u001b[H";
            case KeyEvent.KEYCODE_MOVE_END: return "\u001b[F";
            case KeyEvent.KEYCODE_PAGE_UP: return "\u001b[5~";
            case KeyEvent.KEYCODE_PAGE_DOWN: return "\u001b[6~";
            default: return null;
        }
    }

    private void send(String text) {
        if (session != null && text != null && !text.isEmpty()) {
            byte[] bytes = text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            session.write(bytes, 0, bytes.length);
        }
    }
}
