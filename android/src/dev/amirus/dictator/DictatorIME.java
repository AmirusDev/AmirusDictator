package dev.amirus.dictator;

import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.inputmethodservice.InputMethodService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputMethodManager;
import android.widget.LinearLayout;
import android.widget.TextView;

/** A voice keyboard: pick it in any app, tap the mic, and speech is typed into the focused field. */
public class DictatorIME extends InputMethodService implements Dictation.Sink {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private Dictation dictation;
    private boolean composing;
    private String leadForPhrase = "";
    private TextView status, langKey, endKey;
    private MicView mic;
    private int cKey, cInk;

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("settings", MODE_PRIVATE);
        dictation = new Dictation(this, prefs, this);
    }

    @Override
    public boolean onEvaluateFullscreenMode() {
        return false;
    }

    /** A voice keyboard is still wanted when a physical keyboard is attached, so always show it. */
    @Override
    public boolean onEvaluateInputViewShown() {
        super.onEvaluateInputViewShown();
        return true;
    }

    // ---------- keyboard UI ----------
    @Override
    public View onCreateInputView() {
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int cBg = dark ? 0xFF111413 : 0xFFF5F3EE;
        cKey = dark ? 0xFF242927 : 0xFFFFFFFF;
        cInk = dark ? 0xFFECEAE4 : 0xFF1D1C1A;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(cBg);
        root.setPadding(dp(6), dp(6), dp(6), dp(10));

        status = new TextView(this);
        status.setTextColor(dark ? 0xFF9A9890 : 0xFF6D6B65);
        status.setTextSize(13);
        status.setSingleLine(true);
        status.setEllipsize(TextUtils.TruncateAt.END);
        status.setGravity(Gravity.CENTER);
        status.setPadding(dp(8), dp(2), dp(8), dp(4));
        root.addView(status, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        LinearLayout top = row(root);
        langKey = key("", v -> {
            endComposing();
            dictation.toggleLanguage();
        });
        langKey.setTextSize(16);
        add(top, langKey, 1);
        mic = new MicView(this, dark ? 0xFF14B8A6 : 0xFF0F766E, 0xFFD92D20);
        mic.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            if (dictation.listening()) dictation.stop();
            else dictation.start();
        });
        LinearLayout.LayoutParams micLp = new LinearLayout.LayoutParams(dp(68), dp(68));
        micLp.setMargins(dp(18), dp(2), dp(18), dp(2));
        top.addView(mic, micLp);
        TextView switchKey = key("⌨", v -> switchKeyboard());
        switchKey.setContentDescription("Switch keyboard");
        switchKey.setOnLongClickListener(v -> {
            picker();
            return true;
        });
        add(top, switchKey, 1);

        LinearLayout bottom = row(root);
        add(bottom, key(",", v -> typeKey(",")), 1);
        endKey = key("।", v -> typeKey(endKey.getText().toString()));
        add(bottom, endKey, 1);
        add(bottom, key("?", v -> typeKey("?")), 1);
        TextView space = key("space", v -> typeKey(" "));
        space.setTextSize(13);
        add(bottom, space, 2.4f);
        TextView back = key("⌫", null);
        back.setContentDescription("Backspace");
        back.setOnTouchListener(this::onBackspaceTouch);
        add(bottom, back, 1.2f);
        TextView enter = key("⏎", v -> enter());
        enter.setContentDescription("Enter");
        add(bottom, enter, 1.2f);

        state(dictation.listening(), dictation.status());
        return root;
    }

    private LinearLayout row(LinearLayout root) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        root.addView(row, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return row;
    }

    private void add(LinearLayout row, View v, float weight) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(48), weight);
        lp.setMargins(dp(3), dp(3), dp(3), dp(3));
        row.addView(v, lp);
    }

    private TextView key(String label, View.OnClickListener onClick) {
        TextView t = new TextView(this);
        t.setText(label);
        t.setTextColor(cInk);
        t.setTextSize(20);
        t.setGravity(Gravity.CENTER);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(cKey);
        shape.setCornerRadius(dp(10));
        t.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33808080), shape, null));
        if (onClick != null) {
            t.setOnClickListener(v -> {
                v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
                onClick.onClick(v);
            });
        }
        return t;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onStartInputView(EditorInfo info, boolean restarting) {
        super.onStartInputView(info, restarting);
        composing = false;
        state(dictation.listening(), dictation.status());
        if (!dictation.listening() && !restarting && prefs.getBoolean("autoStart", false)) dictation.start();
    }

    @Override
    public void onFinishInputView(boolean finishingInput) {
        super.onFinishInputView(finishingInput);
        endComposing();
        if (dictation.listening()) dictation.cancel();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        dictation.destroy();
        super.onDestroy();
    }

    // ---------- manual keys ----------
    /** A key press while a phrase is still being recognized keeps what is shown and restarts listening. */
    private void settle() {
        if (!composing) return;
        endComposing();
        dictation.restart();
    }

    private void typeKey(String text) {
        settle();
        InputConnection ic = getCurrentInputConnection();
        if (ic != null) ic.commitText(text, 1);
    }

    private void enter() {
        settle();
        InputConnection ic = getCurrentInputConnection();
        EditorInfo info = getCurrentInputEditorInfo();
        if (ic == null) return;
        int action = info == null ? EditorInfo.IME_ACTION_NONE : info.imeOptions & EditorInfo.IME_MASK_ACTION;
        boolean noAction = info == null || (info.imeOptions & EditorInfo.IME_FLAG_NO_ENTER_ACTION) != 0
                || action == EditorInfo.IME_ACTION_NONE || action == EditorInfo.IME_ACTION_UNSPECIFIED;
        if (noAction) sendDownUpKeyEvents(KeyEvent.KEYCODE_ENTER);
        else ic.performEditorAction(action);
    }

    private final Runnable repeatDelete = new Runnable() {
        @Override
        public void run() {
            sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL);
            handler.postDelayed(this, 60);
        }
    };

    private boolean onBackspaceTouch(View v, MotionEvent e) {
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            v.setPressed(true);
            v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            settle();
            sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL);
            handler.postDelayed(repeatDelete, 400);
        } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            v.setPressed(false);
            handler.removeCallbacks(repeatDelete);
        }
        return true;
    }

    private void switchKeyboard() {
        if (Build.VERSION.SDK_INT >= 28 && switchToPreviousInputMethod()) return;
        picker();
    }

    private void picker() {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null) imm.showInputMethodPicker();
    }

    // ---------- text from the recognizer ----------
    private void endComposing() {
        if (!composing) return;
        composing = false;
        InputConnection ic = getCurrentInputConnection();
        if (ic != null) ic.finishComposingText();
    }

    @Override
    public void partial(String text) {
        InputConnection ic = getCurrentInputConnection();
        if (ic == null) return;
        if (!composing) {
            CharSequence before = ic.getTextBeforeCursor(1, 0);
            leadForPhrase = before != null && before.length() > 0 && !Character.isWhitespace(before.charAt(0)) ? " " : "";
            composing = true;
        }
        ic.setComposingText(leadForPhrase + text, 1);
    }

    @Override
    public void result(String text) {
        InputConnection ic = getCurrentInputConnection();
        if (text.isEmpty() || ic == null) {
            endComposing();
            return;
        }
        ic.beginBatchEdit();
        if (composing) {
            ic.commitText("", 1);
            composing = false;
        }
        CharSequence before = ic.getTextBeforeCursor(80, 0);
        String out = TextFix.process(text, before == null ? "" : before.toString(), dictation.bengali(), prefs);
        if (!out.isEmpty()) ic.commitText(out, 1);
        ic.endBatchEdit();
    }

    @Override
    public void state(boolean listening, String message) {
        if (status == null) return;
        boolean bn = dictation.bengali();
        langKey.setText(bn ? "বাংলা" : "English");
        endKey.setText(bn && prefs.getBoolean("dari", true) ? "।" : ".");
        mic.setLive(listening);
        status.setText(message);
    }
}
