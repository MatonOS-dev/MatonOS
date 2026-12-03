#define _GNU_SOURCE
#include <jni.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>
#include <android/log.h>

#define CLOSE_FD(fd) do { \
    int value = (fd); \
    __android_log_print(ANDROID_LOG_INFO, "TerminalLocalShell", "close fd=%d at %s:%d", value, __FILE__, __LINE__); \
    close(value); \
} while (0)

static void child_fail(const char *operation) {
    int error = errno;
    __android_log_print(ANDROID_LOG_ERROR, "TerminalLocalShell", "%s failed pid=%d errno=%d (%s)", operation, getpid(), error, strerror(error));
    dprintf(STDERR_FILENO, "Terminal local shell: %s failed errno=%d (%s)\r\n", operation, error, strerror(error));
    _exit(126);
}

static void throw_io(JNIEnv *env, const char *operation, int error) {
    char message[256];
    snprintf(message, sizeof(message), "%s failed: errno=%d (%s)", operation, error, strerror(error));
    jclass cls = (*env)->FindClass(env, "java/io/IOException");
    if (cls != NULL) (*env)->ThrowNew(env, cls, message);
}

JNIEXPORT jintArray JNICALL
Java_org_matonos_terminal_LocalShellBackend_nativeOpen(JNIEnv *env, jclass cls,
        jstring home_value, jstring cache_value, jint cols, jint rows) {
    (void) cls;
    const char *home = (*env)->GetStringUTFChars(env, home_value, NULL);
    const char *cache = (*env)->GetStringUTFChars(env, cache_value, NULL);
    if (home == NULL || cache == NULL) {
        if (home != NULL) (*env)->ReleaseStringUTFChars(env, home_value, home);
        if (cache != NULL) (*env)->ReleaseStringUTFChars(env, cache_value, cache);
        throw_io(env, "reading PTY environment paths", ENOMEM);
        return NULL;
    }
    int master = posix_openpt(O_RDWR | O_NOCTTY | O_CLOEXEC);
    if (master < 0) {
        int error = errno;
        (*env)->ReleaseStringUTFChars(env, home_value, home);
        (*env)->ReleaseStringUTFChars(env, cache_value, cache);
        throw_io(env, "posix_openpt", error);
        return NULL;
    }
    if (grantpt(master) < 0 || unlockpt(master) < 0) {
        int error = errno;
        CLOSE_FD(master);
        (*env)->ReleaseStringUTFChars(env, home_value, home);
        (*env)->ReleaseStringUTFChars(env, cache_value, cache);
        throw_io(env, "grantpt/unlockpt", error);
        return NULL;
    }
    char *slave_name = ptsname(master);
    if (slave_name == NULL) {
        int error = errno;
        CLOSE_FD(master);
        (*env)->ReleaseStringUTFChars(env, home_value, home);
        (*env)->ReleaseStringUTFChars(env, cache_value, cache);
        throw_io(env, "ptsname", error);
        return NULL;
    }
    pid_t pid = fork();
    if (pid < 0) {
        int error = errno;
        CLOSE_FD(master);
        (*env)->ReleaseStringUTFChars(env, home_value, home);
        (*env)->ReleaseStringUTFChars(env, cache_value, cache);
        throw_io(env, "fork", error);
        return NULL;
    }
    if (pid == 0) {
        CLOSE_FD(master);
        if (setsid() < 0) child_fail("setsid");
        int slave = open(slave_name, O_RDWR);
        if (slave < 0) child_fail("open PTY slave");
        if (ioctl(slave, TIOCSCTTY, 0) < 0) child_fail("TIOCSCTTY");
        struct winsize size = {.ws_col = (unsigned short) cols, .ws_row = (unsigned short) rows};
        if (ioctl(slave, TIOCSWINSZ, &size) < 0) child_fail("TIOCSWINSZ");
        if (dup2(slave, STDIN_FILENO) < 0 || dup2(slave, STDOUT_FILENO) < 0 || dup2(slave, STDERR_FILENO) < 0) child_fail("dup2 PTY");
        if (slave > STDERR_FILENO) CLOSE_FD(slave);
        if (chdir(home) < 0) child_fail("chdir HOME");
        char *const argv[] = {"sh", "-l", NULL};
        char home_env[4096], tmp_env[4096];
        snprintf(home_env, sizeof(home_env), "HOME=%s", home);
        snprintf(tmp_env, sizeof(tmp_env), "TMPDIR=%s", cache);
        char term_env[] = "TERM=xterm-256color";
        char path_env[] = "PATH=/system/bin:/system/xbin";
        char *const child_env[] = {home_env, term_env, path_env, tmp_env, NULL};
        execve("/system/bin/sh", argv, child_env);
        child_fail("execve /system/bin/sh");
    }
    (*env)->ReleaseStringUTFChars(env, home_value, home);
    (*env)->ReleaseStringUTFChars(env, cache_value, cache);
    jint values[2] = {master, (jint) pid};
    jintArray result = (*env)->NewIntArray(env, 2);
    if (result == NULL) {
        CLOSE_FD(master);
        kill(pid, SIGHUP);
        waitpid(pid, NULL, 0);
        return NULL;
    }
    (*env)->SetIntArrayRegion(env, result, 0, 2, values);
    return result;
}

JNIEXPORT jint JNICALL
Java_org_matonos_terminal_LocalShellBackend_nativeRead(JNIEnv *env, jclass cls, jint fd, jbyteArray bytes) {
    (void) cls;
    jsize capacity = (*env)->GetArrayLength(env, bytes);
    jbyte *buffer = (*env)->GetByteArrayElements(env, bytes, NULL);
    if (buffer == NULL) return -1;
    ssize_t count;
    do { count = read(fd, buffer, (size_t) capacity); } while (count < 0 && errno == EINTR);
    int error = errno;
    (*env)->ReleaseByteArrayElements(env, bytes, buffer, count > 0 ? 0 : JNI_ABORT);
    if (count < 0 && error != EIO) { throw_io(env, "PTY read", error); return -1; }
    return count < 0 ? 0 : (jint) count;
}

JNIEXPORT void JNICALL
Java_org_matonos_terminal_LocalShellBackend_nativeWrite(JNIEnv *env, jclass cls, jint fd, jbyteArray bytes) {
    (void) cls;
    jsize length = (*env)->GetArrayLength(env, bytes);
    jbyte *buffer = (*env)->GetByteArrayElements(env, bytes, NULL);
    if (buffer == NULL) { throw_io(env, "mapping PTY input", ENOMEM); return; }
    jsize offset = 0;
    while (offset < length) {
        ssize_t count = write(fd, buffer + offset, (size_t) (length - offset));
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) { int error = errno; (*env)->ReleaseByteArrayElements(env, bytes, buffer, JNI_ABORT); throw_io(env, "PTY write", error); return; }
        offset += (jsize) count;
    }
    (*env)->ReleaseByteArrayElements(env, bytes, buffer, JNI_ABORT);
}

JNIEXPORT void JNICALL
Java_org_matonos_terminal_LocalShellBackend_nativeResize(JNIEnv *env, jclass cls, jint fd, jint cols, jint rows) {
    (void) cls;
    struct winsize size = {.ws_col = (unsigned short) cols, .ws_row = (unsigned short) rows};
    if (ioctl(fd, TIOCSWINSZ, &size) < 0) throw_io(env, "PTY TIOCSWINSZ", errno);
}

JNIEXPORT jint JNICALL
Java_org_matonos_terminal_LocalShellBackend_nativeCloseAndWait(JNIEnv *env, jclass cls, jint fd, jint pid) {
    (void) cls;
    CLOSE_FD(fd);
    int status;
    pid_t result;
    do { result = waitpid((pid_t) pid, &status, 0); } while (result < 0 && errno == EINTR);
    if (result < 0) { throw_io(env, "waitpid", errno); return -1; }
    return WIFEXITED(status) ? WEXITSTATUS(status) : (WIFSIGNALED(status) ? 128 + WTERMSIG(status) : -1);
}

JNIEXPORT void JNICALL
Java_org_matonos_terminal_LocalShellBackend_nativeStop(JNIEnv *env, jclass cls, jint pid) {
    (void) cls;
    if (kill(-(pid_t) pid, SIGHUP) < 0 && errno != ESRCH) throw_io(env, "sending SIGHUP to shell process group", errno);
}
