package org.matonos.terminal;

import android.content.Context;
import android.os.Build;

import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.util.concurrent.TimeUnit;

import io.github.muntashirakon.adb.AbsAdbConnectionManager;

final class TerminalAdbManager extends AbsAdbConnectionManager {
    private final AdbIdentity identity;

    TerminalAdbManager(Context context) throws Exception {
        identity = AdbIdentity.loadOrCreate(context);
        setApi(Build.VERSION.SDK_INT);
        setTimeout(15, TimeUnit.SECONDS);
        setThrowOnUnauthorised(true);
    }

    @Override protected PrivateKey getPrivateKey() { return identity.privateKey(); }
    @Override protected Certificate getCertificate() { return identity.certificate(); }
    @Override protected String getDeviceName() { return "MatonOS Terminal"; }
}
