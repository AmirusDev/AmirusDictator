package dev.amirus.dictator;

import android.accessibilityservice.AccessibilityService;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.SharedPreferences;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Toast;

/**
 * A small mic bubble drawn over other apps. It appears while a text box is focused, so dictation works with
 * the user's normal keyboard. It is an accessibility service because that is the only way Android lets an
 * app that is not the keyboard put text into another app's text box; it reads nothing except that box.
 */
public class FloatingMic extends AccessibilityService implements Dictation.Sink {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable syncLater = this::sync;
    private SharedPreferences prefs;
    private WindowManager windows;
    private WindowManager.LayoutParams place;
    private MicView bubble;
    private Dictation dictation;
    private boolean shown;

    // The text box being dictated into, and its text on either side of where the current phrase goes.
    private AccessibilityNodeInfo target;
    private String before = "", after = "", lead = "";

    @Override
    protected void onServiceConnected() {
        prefs = getSharedPreferences("settings", MODE_PRIVATE);
        dictation = new Dictation(this, prefs, this);
        windows = (WindowManager) getSystemService(WINDOW_SERVICE);

        DisplayMetrics screen = getResources().getDisplayMetrics();
        int size = dp(56);
        place = new WindowManager.LayoutParams(size, size,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        place.gravity = Gravity.TOP | Gravity.START;
        place.x = prefs.getInt("bubbleX", screen.widthPixels - size - dp(12));
        place.y = prefs.getInt("bubbleY", screen.heightPixels / 3);

        bubble = new MicView(this, 0xFF0F766E, 0xFFD92D20);
        bubble.setOnTouchListener(new View.OnTouchListener() {
            private float downX, downY;
            private int startX, startY;
            private boolean dragged;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = e.getRawX();
                        downY = e.getRawY();
                        startX = place.x;
                        startY = place.y;
                        dragged = false;
                        v.setPressed(true);
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                        if (!dragged && Math.hypot(dx, dy) < ViewConfiguration.get(v.getContext()).getScaledTouchSlop()) return true;
                        dragged = true;
                        place.x = startX + Math.round(dx);
                        place.y = startY + Math.round(dy);
                        if (shown) windows.updateViewLayout(bubble, place);
                        return true;
                    case MotionEvent.ACTION_UP:
                        v.setPressed(false);
                        if (dragged) {
                            prefs.edit().putInt("bubbleX", place.x).putInt("bubbleY", place.y).apply();
                        } else if (e.getEventTime() - e.getDownTime() > ViewConfiguration.getLongPressTimeout()) {
                            v.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
                            dictation.toggleLanguage();
                            toast(dictation.bengali() ? "বাংলা" : "English");
                        } else {
                            v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
                            tap();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        v.setPressed(false);
                        return true;
                    default:
                        return false;
                }
            }
        });
        sync();
    }

    private void tap() {
        if (dictation.listening()) {
            dictation.stop();
        } else {
            target = null;
            dictation.start();
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    // ---------- showing and hiding the bubble ----------
    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        handler.removeCallbacks(syncLater);
        handler.postDelayed(syncLater, 120);
    }

    @Override
    public void onInterrupt() {
    }

    private AccessibilityNodeInfo focusedTextBox() {
        AccessibilityNodeInfo node = findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (node == null || !node.isEditable() || node.isPassword()) return null;
        return node;
    }

    /** The bubble is on screen while a text box has focus, and always while it is listening. */
    private void sync() {
        if (bubble == null) return;
        boolean wanted = dictation.listening() || focusedTextBox() != null;
        try {
            if (wanted && !shown) {
                windows.addView(bubble, place);
                shown = true;
            } else if (!wanted && shown) {
                windows.removeView(bubble);
                shown = false;
            }
        } catch (RuntimeException ignored) {
            // The window can vanish during a configuration change; the next event puts it back.
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (dictation != null) dictation.destroy();
        if (shown) {
            try {
                windows.removeView(bubble);
            } catch (RuntimeException ignored) {
            }
            shown = false;
        }
        super.onDestroy();
    }

    // ---------- putting text into the focused box ----------
    /** Remembers the focused box and its text around the cursor, once per phrase. */
    private boolean aim() {
        if (target != null) return true;
        AccessibilityNodeInfo node = focusedTextBox();
        if (node == null) return false;
        CharSequence current = node.getText();
        boolean hint = Build.VERSION.SDK_INT >= 26 && node.isShowingHintText();
        String text = current == null || hint ? "" : current.toString();
        int a = node.getTextSelectionStart(), b = node.getTextSelectionEnd();
        if (a < 0 || b < 0 || a > text.length() || b > text.length()) a = b = text.length();
        before = text.substring(0, Math.min(a, b));
        after = text.substring(Math.max(a, b));
        lead = !before.isEmpty() && !Character.isWhitespace(before.charAt(before.length() - 1)) ? " " : "";
        target = node;
        return true;
    }

    private boolean write(String chunk) {
        Bundle text = new Bundle();
        text.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, before + chunk + after);
        if (!target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, text)) return false;
        Bundle cursor = new Bundle();
        int at = before.length() + chunk.length();
        cursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, at);
        cursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, at);
        target.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, cursor);
        return true;
    }

    @Override
    public void partial(String text) {
        if (aim()) write(lead + text);
    }

    @Override
    public void result(String text) {
        if (text.isEmpty()) {
            target = null;
            return;
        }
        if (!aim()) {
            toast("Tap a text box first");
            return;
        }
        String out = TextFix.process(text, before, dictation.bengali(), prefs);
        if (!out.isEmpty() && !write(out)) {
            // Some apps refuse direct text changes; pasting works in most of those.
            ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText("dictation", out));
                target.performAction(AccessibilityNodeInfo.ACTION_PASTE);
            }
        }
        target = null;
    }

    @Override
    public void state(boolean listening, String status) {
        if (bubble == null) return;
        bubble.setLive(listening);
        // Anything other than the two routine messages is a problem the user needs to read.
        if (!listening && !status.startsWith("Tap the mic")) toast(status);
        sync();
    }
}
