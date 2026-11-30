package org.matonos.systembridge;

import android.app.ActivityManager;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.OutcomeReceiver;
import android.util.Log;
import android.window.ScreenCapture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Platform screen capture and visible task details for the Screenshot app. */
final class ScreenshotChannel {
    private static final String TAG = "MatonScreenshot";

    private ScreenshotChannel() { }

    static ParcelFileDescriptor capture(SystemBridgeService service, int displayId) {
        if (displayId < 0) throw new IllegalArgumentException("invalid displayId=" + displayId);
        final ParcelFileDescriptor[] pipe;
        try {
            pipe = ParcelFileDescriptor.createPipe();
        } catch (IOException e) {
            Log.e(TAG, "Could not create screenshot pipe displayId=" + displayId
                    + " pid=" + Process.myPid() + " errno=" + errno(e), e);
            throw new IllegalStateException("Could not create screenshot pipe", e);
        }
        final int writeFd = pipe[1].getFd();
        ExecutorService callbackExecutor = Executors.newSingleThreadExecutor(r -> {
            Thread thread = new Thread(r, "matonos-screenshot-" + displayId);
            thread.setDaemon(true);
            return thread;
        });
        try {
            ScreenCapture.ScreenCaptureParams params = new ScreenCapture.ScreenCaptureParams.Builder(displayId)
                    .setCaptureMode(ScreenCapture.ScreenCaptureParams.CAPTURE_MODE_NONE)
                    .setIncludeSystemOverlays(true)
                    .build();
            ScreenCapture.capture(params, callbackExecutor, new OutcomeReceiver<>() {
                @Override public void onResult(ScreenCapture.ScreenCaptureResult result) {
                    OutputStream output = null;
                    try {
                        output = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]);
                        HardwareBuffer buffer = result.getHardwareBuffer();
                        Bitmap bitmap = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                        if (bitmap == null) throw new IOException("Screenshot HardwareBuffer could not be mapped to a Bitmap");
                        try {
                            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
                                throw new IOException("Bitmap PNG encoding returned false");
                        } finally {
                            bitmap.recycle();
                            buffer.close();
                        }
                        output.flush();
                    } catch (Exception e) {
                        Log.e(TAG, "Screenshot encode/write failed displayId=" + displayId
                                + " fd=" + writeFd + " pid=" + Process.myPid()
                                + " errno=" + errno(e), e);
                    } finally {
                        if (output != null) {
                            Log.i(TAG, "close fd=" + writeFd + " at ScreenshotChannel.capture.onResult displayId=" + displayId);
                            try {
                                output.close();
                            } catch (IOException e) {
                                Log.e(TAG, "Could not close screenshot fd=" + writeFd + " displayId=" + displayId
                                        + " pid=" + Process.myPid() + " errno=" + errno(e), e);
                            }
                        } else {
                            closeQuietly(pipe[1], displayId, writeFd);
                        }
                        callbackExecutor.shutdown();
                    }
                }

                @Override public void onError(Exception error) {
                    Log.e(TAG, "Platform screenshot failed displayId=" + displayId
                            + " fd=" + writeFd + " pid=" + Process.myPid()
                            + " errno=" + errno(error), error);
                    closeQuietly(pipe[1], displayId, writeFd);
                    callbackExecutor.shutdown();
                }
            });
            return pipe[0];
        } catch (Exception e) {
            closeQuietly(pipe[0], displayId, pipe[0].getFd());
            closeQuietly(pipe[1], displayId, writeFd);
            callbackExecutor.shutdown();
            Log.e(TAG, "Could not request platform screenshot displayId=" + displayId
                    + " fd=" + writeFd + " pid=" + Process.myPid()
                    + " errno=" + errno(e), e);
            throw new IllegalStateException("Could not request platform screenshot", e);
        }
    }

    static String visibleWindows(SystemBridgeService service, int displayId) {
        if (displayId < 0) throw new IllegalArgumentException("invalid displayId=" + displayId);
        try {
            ActivityManager activityManager = service.getSystemService(ActivityManager.class);
            List<ActivityManager.RunningTaskInfo> tasks = activityManager.getRunningTasks(Integer.MAX_VALUE);
            JSONArray result = new JSONArray();
            for (ActivityManager.RunningTaskInfo task : tasks) {
                if (!task.isVisible || task.displayId != displayId || task.topActivity == null
                        || service.getPackageName().equals(task.topActivity.getPackageName())) continue;
                Rect bounds = task.configuration.windowConfiguration.getBounds();
                if (bounds == null || bounds.isEmpty()) continue;
                String packageName = task.topActivity.getPackageName();
                String title = packageName;
                try {
                    ApplicationInfo application = service.getPackageManager().getApplicationInfo(packageName, 0);
                    CharSequence label = service.getPackageManager().getApplicationLabel(application);
                    if (label != null && !label.toString().isBlank()) title = label.toString();
                } catch (Exception e) {
                    Log.w(TAG, "No application title for visible task=" + task.taskId
                            + " package=" + packageName + " displayId=" + displayId, e);
                }
                JSONObject item = new JSONObject();
                item.put("taskId", task.taskId);
                item.put("title", title);
                item.put("packageName", packageName);
                item.put("displayId", task.displayId);
                item.put("left", bounds.left);
                item.put("top", bounds.top);
                item.put("right", bounds.right);
                item.put("bottom", bounds.bottom);
                result.put(item);
            }
            return result.toString();
        } catch (Exception e) {
            Log.e(TAG, "Could not list visible windows displayId=" + displayId
                    + " pid=" + Process.myPid() + " errno=" + errno(e), e);
            throw new IllegalStateException("Could not list visible windows", e);
        }
    }

    private static void closeQuietly(ParcelFileDescriptor descriptor, int displayId, int fd) {
        if (descriptor == null) return;
        try {
            Log.i(TAG, "close fd=" + fd + " at ScreenshotChannel.closeQuietly displayId=" + displayId);
            descriptor.close();
        } catch (IOException e) {
            Log.e(TAG, "Could not close screenshot fd=" + fd + " displayId=" + displayId
                    + " pid=" + Process.myPid() + " errno=" + errno(e), e);
        }
    }

    private static String errno(Exception error) {
        if (error instanceof android.system.ErrnoException) {
            return Integer.toString(((android.system.ErrnoException) error).errno);
        }
        return "unavailable";
    }
}
