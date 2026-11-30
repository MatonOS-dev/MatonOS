package org.matonos.terminal;

import android.content.Context;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.math.BigInteger;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Date;

import android.sun.security.x509.AlgorithmId;
import android.sun.security.x509.CertificateAlgorithmId;
import android.sun.security.x509.CertificateSerialNumber;
import android.sun.security.x509.CertificateValidity;
import android.sun.security.x509.CertificateVersion;
import android.sun.security.x509.CertificateX509Key;
import android.sun.security.x509.X500Name;
import android.sun.security.x509.X509CertImpl;
import android.sun.security.x509.X509CertInfo;

/** App-private, persistent ADB host identity. */
final class AdbIdentity {
    private static final String TAG = "MatonTerminal.Identity";
    private static final String STORE_PASSWORD = "matonos-terminal-keystore";
    private static final String ALIAS = "matonos-adb-host";
    private final java.security.PrivateKey privateKey;
    private final Certificate certificate;

    private AdbIdentity(java.security.PrivateKey privateKey, Certificate certificate) {
        this.privateKey = privateKey;
        this.certificate = certificate;
    }

    static AdbIdentity loadOrCreate(Context context) throws Exception {
        File file = new File(context.getFilesDir(), "adb-host.p12");
        KeyStore store = KeyStore.getInstance("PKCS12");
        if (file.isFile()) {
            try (FileInputStream input = new FileInputStream(file)) {
                store.load(input, STORE_PASSWORD.toCharArray());
            }
            java.security.Key key = store.getKey(ALIAS, STORE_PASSWORD.toCharArray());
            Certificate cert = store.getCertificate(ALIAS);
            if (key instanceof java.security.PrivateKey && cert != null) {
                return new AdbIdentity((java.security.PrivateKey) key, cert);
            }
            throw new IllegalStateException("Stored ADB identity is incomplete: " + file);
        }

        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048, new SecureRandom());
        KeyPair pair = generator.generateKeyPair();
        X509Certificate cert = makeCertificate(pair);
        store.load(null, STORE_PASSWORD.toCharArray());
        store.setKeyEntry(ALIAS, pair.getPrivate(), STORE_PASSWORD.toCharArray(),
                new Certificate[]{cert});
        try (FileOutputStream output = new FileOutputStream(file)) {
            store.store(output, STORE_PASSWORD.toCharArray());
        }
        Log.i(TAG, "Created persistent app-private ADB identity at " + file.getName());
        return new AdbIdentity(pair.getPrivate(), cert);
    }

    private static X509Certificate makeCertificate(KeyPair pair) throws Exception {
        long now = System.currentTimeMillis();
        X500Name subject = new X500Name("CN=MatonOS Terminal");
        X509CertInfo info = new X509CertInfo();
        info.set(X509CertInfo.VERSION, new CertificateVersion(CertificateVersion.V3));
        info.set(X509CertInfo.SERIAL_NUMBER,
                new CertificateSerialNumber(new BigInteger(63, new SecureRandom())));
        info.set(X509CertInfo.ALGORITHM_ID,
                new CertificateAlgorithmId(AlgorithmId.get("SHA256withRSA")));
        info.set(X509CertInfo.SUBJECT, subject);
        info.set(X509CertInfo.ISSUER, subject);
        info.set(X509CertInfo.KEY, new CertificateX509Key(pair.getPublic()));
        info.set(X509CertInfo.VALIDITY,
                new CertificateValidity(new Date(now - 60_000L), new Date(now + 10L * 365 * 24 * 60 * 60 * 1000)));
        X509CertImpl certificate = new X509CertImpl(info);
        certificate.sign(pair.getPrivate(), "SHA256withRSA");
        return certificate;
    }

    java.security.PrivateKey privateKey() { return privateKey; }
    Certificate certificate() { return certificate; }
}
