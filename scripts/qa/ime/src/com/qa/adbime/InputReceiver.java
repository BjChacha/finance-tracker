package com.qa.adbime;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import java.nio.charset.StandardCharsets;

public class InputReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String op = intent.getStringExtra("op");
        if (op == null) op = "text";
        final String finalOp = op;
        String b64 = intent.getStringExtra("msg");
        final String text;
        if (b64 != null) {
            text = new String(Base64.decode(b64, Base64.DEFAULT), StandardCharsets.UTF_8);
        } else {
            text = "";
        }
        final int count = intent.getIntExtra("count", 1);
        final AdbImeService svc = AdbImeService.INSTANCE;
        if (svc == null) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            if ("clear".equals(finalOp)) svc.clearNow();
            else if ("del".equals(finalOp)) svc.backspaceNow(count);
            else svc.commitTextNow(text);
        });
    }
}
