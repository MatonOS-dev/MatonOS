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
import android.view.MenuItem;
import android.widget.PopupMenu;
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
    private boolean selecting;
    private boolean mouseSelecting;
    private boolean longPressed;
    private boolean draggingStartHandle;
    private int selectionStartX, selectionStartY, selectionEndX, selectionEndY;
    private int clickCount;
    private long lastClickTime;
    private float touchY;
    private final GestureDetector gestures;

    public RemoteTerminalView(Context context) { super(context); gestures = new GestureDetector(context, new ScrollGesture()); initialize(); }
    public RemoteTerminalView(Context context, AttributeSet attrs) { super(context, attrs); gestures = new GestureDetector(context, new ScrollGesture()); initialize(); }
    private void initialize() {
        setFocusable(true);
        setFocusableInTouchMode(true);
        setBackgroundColor(Color.rgb(16, 16, 16));
        selectionHandlePaint.setColor(0xff80cbc4);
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
                allSelected ? 0 : (selecting ? Math.min(selectionStartX, selectionEndX) : -1),
                allSelected ? -session.emulator().getScreen().getActiveTranscriptRows() : (selecting ? Math.min(selectionStartY, selectionEndY) : -1),
                allSelected ? session.emulator().mColumns - 1 : (selecting ? Math.max(selectionStartX, selectionEndX) : -1),
                allSelected ? session.emulator().mRows - 1 : (selecting ? Math.max(selectionStartY, selectionEndY) : -1));
        if (selecting && !allSelected) {
            float radius = Math.max(7, renderer.mFontWidth * .35f);
            canvas.drawCircle((selectionStartX + .5f) * renderer.mFontWidth,
                    (selectionStartY - topRow + 1) * renderer.mFontLineSpacing, radius, selectionHandlePaint);
            canvas.drawCircle((selectionEndX + .5f) * renderer.mFontWidth,
                    (selectionEndY - topRow + 1) * renderer.mFontLineSpacing, radius, selectionHandlePaint);
        }
    }

    public void redraw() { postInvalidateOnAnimation(); }

    private final android.graphics.Paint selectionHandlePaint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);

    public void copyTranscript() {
        if (session == null) return;
        String text = session.emulator().getScreen().getTranscriptText();
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("terminal", text));
    }

    public void selectAll() { allSelected = true; invalidate(); }

    public void copySelection() {
        if (session == null || (!allSelected && !selecting)) return;
        int startY = Math.min(selectionStartY, selectionEndY), endY = Math.max(selectionStartY, selectionEndY);
        int startX = selectionStartY <= selectionEndY ? selectionStartX : selectionEndX;
        int endX = selectionStartY <= selectionEndY ? selectionEndX : selectionStartX;
        String text = allSelected ? session.emulator().getScreen().getTranscriptText()
                : session.emulator().getScreen().getSelectedText(startX, startY, endX, endY);
        if (text == null || text.isEmpty()) return;
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("terminal", text));
    }

    public boolean hasSelection() { return allSelected || selecting; }

    private int[] cellAt(float x, float y) {
        int col = Math.max(0, Math.min(session.emulator().mColumns - 1, (int) (x / renderer.mFontWidth)));
        int row = Math.max(-session.emulator().getScreen().getActiveTranscriptRows(), Math.min(session.emulator().mRows - 1, topRow + (int) (y / renderer.mFontLineSpacing)));
        return new int[]{col, row};
    }

    private void beginSelection(float x, float y, int kind) {
        int[] cell = cellAt(x, y);
        allSelected = false; selecting = true;
        if (kind == 1) {
            String word = session.emulator().getScreen().getWordAtLocation(cell[0], cell[1]);
            if (word != null && !word.isEmpty()) {
                int start = Math.max(0, cell[0] - word.length() / 2);
                selectionStartX = start; selectionEndX = Math.min(session.emulator().mColumns - 1, start + word.length() - 1);
                selectionStartY = selectionEndY = cell[1]; invalidate(); return;
            }
        }
        if (kind == 2) { cell[0] = 0; selectionEndX = session.emulator().mColumns - 1; }
        selectionStartX = selectionEndX = cell[0]; selectionStartY = selectionEndY = cell[1]; invalidate();
    }

    private void updateSelection(float x, float y) {
        if (!selecting) return;
        int[] cell = cellAt(x, y);
        if (draggingStartHandle) { selectionStartX = cell[0]; selectionStartY = cell[1]; }
        else { selectionEndX = cell[0]; selectionEndY = cell[1]; }
        if (y < 0) topRow = Math.min(0, topRow - 1);
        else if (y > getHeight()) topRow = Math.max(-session.emulator().getScreen().getActiveTranscriptRows(), topRow + 1);
        invalidate();
    }

    private void openSelectionMenu(float x, float y) {
        PopupMenu menu = new PopupMenu(getContext(), this);
        menu.getMenu().add("Copy").setOnMenuItemClickListener(item -> { copySelection(); return true; });
        menu.getMenu().add("Paste").setOnMenuItemClickListener(item -> { pasteClipboard(); return true; });
        menu.getMenu().add("Select all").setOnMenuItemClickListener(item -> { selectAll(); return true; });
        menu.show();
    }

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
        if (session == null) return true;
        boolean mouse = event.isFromSource(android.view.InputDevice.SOURCE_MOUSE);
        if (mouse && session.emulator().isMouseTrackingActive() && (event.getMetaState() & KeyEvent.META_SHIFT_ON) == 0) {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_UP) {
                int button = action == MotionEvent.ACTION_MOVE ? TerminalEmulator.MOUSE_LEFT_BUTTON_MOVED : TerminalEmulator.MOUSE_LEFT_BUTTON;
                int[] cell = cellAt(event.getX(), event.getY());
                session.emulator().sendMouseEvent(button, cell[0] + 1, cell[1] - topRow + 1, action != MotionEvent.ACTION_UP);
                return true;
            }
        }
        if (mouse && event.getActionMasked() == MotionEvent.ACTION_DOWN) {
            if (event.getButtonState() == MotionEvent.BUTTON_SECONDARY) openSelectionMenu(event.getX(), event.getY());
            else if (event.getButtonState() == MotionEvent.BUTTON_TERTIARY) pasteClipboard();
            else { mouseSelecting = true; beginSelection(event.getX(), event.getY(), 0); }
            return true;
        }
        if (mouse && event.getActionMasked() == MotionEvent.ACTION_MOVE && mouseSelecting) { updateSelection(event.getX(), event.getY()); return true; }
        if (mouse && event.getActionMasked() == MotionEvent.ACTION_UP) { mouseSelecting = false; return true; }
        gestures.onTouchEvent(event);
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
            touchY = event.getY();
            longPressed = false;
            draggingStartHandle = selecting && Math.abs(event.getX() - (selectionStartX + .5f) * renderer.mFontWidth) < renderer.mFontWidth * 2
                    && Math.abs(event.getY() - (selectionStartY - topRow + 1) * renderer.mFontLineSpacing) < renderer.mFontLineSpacing * 2;
            long now = System.currentTimeMillis(); clickCount = now - lastClickTime < 450 ? clickCount + 1 : 1; lastClickTime = now;
            if (clickCount >= 2) beginSelection(event.getX(), event.getY(), clickCount >= 3 ? 2 : 1);
            requestFocus();
        } else if (event.getActionMasked() == MotionEvent.ACTION_MOVE && selecting && (clickCount > 1 || longPressed || draggingStartHandle)) {
            updateSelection(event.getX(), event.getY());
        } else if (event.getActionMasked() == MotionEvent.ACTION_UP && selecting && (clickCount > 1 || longPressed || draggingStartHandle)) {
            clickCount = 0;
            draggingStartHandle = false;
        } else if (event.getActionMasked() == MotionEvent.ACTION_UP && Math.abs(event.getY() - touchY) < 12) {
            performClick();
            InputMethodManager input = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            input.showSoftInput(this, InputMethodManager.SHOW_IMPLICIT);
        }
        return true;
    }

    @Override public boolean onGenericMotionEvent(MotionEvent event) {
        if (session != null && event.isFromSource(android.view.InputDevice.SOURCE_MOUSE) && event.getAction() == MotionEvent.ACTION_SCROLL) {
            if (session.emulator().isMouseTrackingActive() && (event.getMetaState() & KeyEvent.META_SHIFT_ON) == 0) {
                int code = event.getAxisValue(MotionEvent.AXIS_VSCROLL) > 0 ? TerminalEmulator.MOUSE_WHEELUP_BUTTON : TerminalEmulator.MOUSE_WHEELDOWN_BUTTON;
                int[] cell = cellAt(event.getX(), event.getY()); session.emulator().sendMouseEvent(code, cell[0] + 1, cell[1] - topRow + 1, true);
            } else {
                int delta = event.getAxisValue(MotionEvent.AXIS_VSCROLL) > 0 ? -3 : 3;
                topRow = Math.max(-session.emulator().getScreen().getActiveTranscriptRows(), Math.min(0, topRow + delta)); invalidate();
            }
            return true;
        }
        return super.onGenericMotionEvent(event);
    }

    @Override public boolean performClick() {
        super.performClick();
        return true;
    }

    private final class ScrollGesture extends GestureDetector.SimpleOnGestureListener {
        @Override public boolean onDown(MotionEvent event) { return true; }
        @Override public void onLongPress(MotionEvent event) { if (session != null) { longPressed = true; beginSelection(event.getX(), event.getY(), 0); } }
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
        boolean ctrl = (event.getMetaState() & KeyEvent.META_CTRL_ON) != 0 || ctrlDown;
        boolean meta = (event.getMetaState() & KeyEvent.META_META_ON) != 0;
        if ((ctrl && event.isShiftPressed() && keyCode == KeyEvent.KEYCODE_C) || (meta && keyCode == KeyEvent.KEYCODE_C)) { copySelection(); return true; }
        if (ctrl && event.isShiftPressed() && keyCode == KeyEvent.KEYCODE_V || meta && keyCode == KeyEvent.KEYCODE_V) { pasteClipboard(); return true; }
        if (!ctrl || keyCode != KeyEvent.KEYCODE_C) { allSelected = false; if (keyCode != KeyEvent.KEYCODE_CTRL_LEFT && keyCode != KeyEvent.KEYCODE_CTRL_RIGHT) selecting = false; }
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
