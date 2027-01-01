package com.qa.adbime;

import android.graphics.Color;
import android.inputmethodservice.InputMethodService;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputConnection;
import android.widget.LinearLayout;
import android.widget.TextView;

public class AdbImeService extends InputMethodService {
    static volatile AdbImeService INSTANCE;

    @Override
    public void onCreate() {
        super.onCreate();
        INSTANCE = this;
    }

    @Override
    public boolean onEvaluateInputViewShown() {
        // The emulator advertises a hardware keyboard; force the soft input view so the
        // runner can verify real keyboard occlusion instead of silently getting none.
        return true;
    }

    @Override
    public View onCreateInputView() {
        // A deterministic, fixed-height input view so keyboard-occlusion screenshots and
        // back-key behavior match a real soft keyboard. Text is still injected over the
        // InputConnection broadcast channel; no key handling is needed.
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.rgb(232, 233, 237));
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 760));
        root.setMinimumHeight(760);

        TextView label = new TextView(this);
        label.setText("QA ADB IME");
        label.setTextColor(Color.rgb(96, 99, 108));
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        label.setGravity(Gravity.CENTER);
        root.addView(label, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 760));

        return root;
    }

    @Override
    public void onDestroy() {
        if (INSTANCE == this) INSTANCE = null;
        super.onDestroy();
    }

    void commitTextNow(String text) {
        InputConnection ic = getCurrentInputConnection();
        if (ic == null) return;
        ic.beginBatchEdit();
        ic.commitText(text, 1);
        ic.endBatchEdit();
    }

    void clearNow() {
        InputConnection ic = getCurrentInputConnection();
        if (ic == null) return;
        ic.beginBatchEdit();
        ic.performContextMenuAction(android.R.id.selectAll);
        ic.commitText("", 1);
        ic.endBatchEdit();
    }

    void backspaceNow(int count) {
        InputConnection ic = getCurrentInputConnection();
        if (ic == null) return;
        for (int i = 0; i < count; i++) ic.deleteSurroundingText(1, 0);
    }
}
