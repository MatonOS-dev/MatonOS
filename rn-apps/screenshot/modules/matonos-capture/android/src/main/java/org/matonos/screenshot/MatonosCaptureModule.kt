package org.matonos.screenshot

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Rect
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.Log
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import org.matonos.systembridge.ISystemBridge
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class MatonosCaptureModule : Module() {
  private companion object { const val TAG = "MatonosScreenshot" }

  override fun definition() = ModuleDefinition {
    Name("MatonosCapture")

    Function("getDisplayId") {
      appContext.currentActivity?.display?.displayId ?: 0
    }
    AsyncFunction("visibleWindows") { displayId: Int ->
      withBridge { bridge ->
        val encoded = bridge.listVisibleWindows(displayId)
        val list = JSONArray(encoded)
        (0 until list.length()).map { index ->
          val item = list.getJSONObject(index)
          mapOf(
            "taskId" to item.getInt("taskId"), "title" to item.getString("title"),
            "packageName" to item.getString("packageName"), "displayId" to item.getInt("displayId"),
            "left" to item.getInt("left"), "top" to item.getInt("top"),
            "right" to item.getInt("right"), "bottom" to item.getInt("bottom"),
          )
        }
      }
    }
    AsyncFunction("capture") { delayMs: Int, displayId: Int ->
      require(delayMs == 0 || delayMs == 3000 || delayMs == 5000 || delayMs == 10000) { "Unsupported capture delay: $delayMs" }
      val activity = appContext.currentActivity
      val mainHandler = Handler(Looper.getMainLooper())
      val changed = CountDownLatch(1)
      if (activity != null) {
        mainHandler.post {
          try {
            val attributes = activity.window.attributes
            attributes.alpha = 0f
            activity.window.attributes = attributes
          } finally { changed.countDown() }
        }
        check(changed.await(2, TimeUnit.SECONDS)) { "Timed out hiding Screenshot window" }
      }
      try {
        if (delayMs > 0) Thread.sleep(delayMs.toLong())
        Thread.sleep(300)
        withBridge { bridge ->
          val pipe = bridge.captureScreenshot(displayId) ?: error("System Bridge returned no screenshot pipe")
          val directory = File(requireContext().cacheDir, "screenshots").apply { check(mkdirs() || isDirectory) { "Cannot create screenshot cache directory: $absolutePath" } }
          val output = File(directory, "capture-${System.currentTimeMillis()}.png")
          val pipeFd = pipe.fd
          ParcelFileDescriptor.AutoCloseInputStream(pipe).use { input ->
            try {
              FileOutputStream(output).use { destination -> input.copyTo(destination) }
            } finally {
              Log.i(TAG, "close fd=$pipeFd at MatonosCaptureModule.capture")
            }
          }
          check(output.length() > 0) { "System Bridge returned an empty screenshot" }
          output.toURI().toString()
        }
      } finally {
        if (activity != null) {
          val restored = CountDownLatch(1)
          mainHandler.post {
            try {
              val attributes = activity.window.attributes
              attributes.alpha = 1f
              activity.window.attributes = attributes
            } finally { restored.countDown() }
          }
          check(restored.await(2, TimeUnit.SECONDS)) { "Timed out restoring Screenshot window" }
        }
      }
    }
    AsyncFunction("crop") { uri: String, left: Int, top: Int, right: Int, bottom: Int ->
      val source = BitmapFactory.decodeFile(File(Uri.parse(uri).path ?: uri).absolutePath)
        ?: error("Cannot decode screenshot image")
      try {
        val x = left.coerceIn(0, source.width - 1)
        val y = top.coerceIn(0, source.height - 1)
        val width = (right.coerceIn(x + 1, source.width) - x).coerceAtLeast(1)
        val height = (bottom.coerceIn(y + 1, source.height) - y).coerceAtLeast(1)
        val result = Bitmap.createBitmap(source, x, y, width, height)
        writeCachePng(result)
      } finally { source.recycle() }
    }
    AsyncFunction("imageSize") { uri: String ->
      val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(File(Uri.parse(uri).path ?: uri).absolutePath, options)
      check(options.outWidth > 0 && options.outHeight > 0) { "Cannot read screenshot dimensions" }
      mapOf("width" to options.outWidth, "height" to options.outHeight)
    }
    AsyncFunction("save") { uri: String ->
      val context = requireContext()
      val name = "Screenshot_${java.text.SimpleDateFormat("yyyyMMdd_HHmmss", java.util.Locale.ROOT).format(java.util.Date())}.png"
      val values = android.content.ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, name)
        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Screenshots")
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val content = context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        ?: error("Could not create screenshot in Pictures/Screenshots")
      try {
        context.contentResolver.openOutputStream(content, "w")?.use { output ->
          File(Uri.parse(uri).path ?: uri).inputStream().use { it.copyTo(output) }
        } ?: error("Could not open saved screenshot output")
        values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0)
        check(context.contentResolver.update(content, values, null, null) == 1) { "Could not finish writing screenshot" }
        content.toString()
      } catch (error: Exception) {
        context.contentResolver.delete(content, null, null)
        throw error
      }
    }
    AsyncFunction("copy") { uri: String ->
      val context = requireContext()
      val file = File(Uri.parse(uri).path ?: uri)
      val content = FileProvider.getUriForFile(context, "${context.packageName}.screenshot-files", file)
      context.grantUriPermission("com.android.shell", content, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      val clip = ClipData.newUri(context.contentResolver, "Screenshot", content)
      context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
      true
    }
    AsyncFunction("share") { uri: String ->
      val context = requireContext()
      val file = File(Uri.parse(uri).path ?: uri)
      val content = FileProvider.getUriForFile(context, "${context.packageName}.screenshot-files", file)
      val intent = Intent(Intent.ACTION_SEND).setType("image/png")
        .putExtra(Intent.EXTRA_STREAM, content)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(Intent.createChooser(intent, "Share screenshot").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    }
  }

  private fun requireContext(): Context = requireNotNull(appContext.reactContext) { "Screenshot application context is unavailable" }

  private fun <T> withBridge(block: (ISystemBridge) -> T): T {
    val context = requireContext()
    val ready = CountDownLatch(1)
    val result = AtomicReference<ISystemBridge?>()
    val failure = AtomicReference<Throwable?>()
    val connection = object : android.content.ServiceConnection {
      override fun onServiceConnected(name: ComponentName, binder: android.os.IBinder) {
        result.set(ISystemBridge.Stub.asInterface(binder)); ready.countDown()
      }
      override fun onServiceDisconnected(name: ComponentName) {
        failure.compareAndSet(null, IllegalStateException("System Bridge disconnected: $name"))
      }
      override fun onBindingDied(name: ComponentName) {
        failure.compareAndSet(null, IllegalStateException("System Bridge binding died: $name")); ready.countDown()
      }
      override fun onNullBinding(name: ComponentName) {
        failure.compareAndSet(null, IllegalStateException("System Bridge returned a null binding: $name")); ready.countDown()
      }
    }
    val intent = Intent("org.matonos.systembridge.BIND").setPackage("org.matonos.systembridge")
    check(context.bindService(intent, connection, Context.BIND_AUTO_CREATE)) { "Could not bind to System Bridge" }
    try {
      check(ready.await(8, TimeUnit.SECONDS)) { "Timed out binding to System Bridge" }
      failure.get()?.let { throw it }
      return block(result.get() ?: error("System Bridge connection produced no Binder"))
    } finally {
      context.unbindService(connection)
    }
  }

  private fun writeCachePng(bitmap: Bitmap): String {
    val directory = File(requireContext().cacheDir, "screenshots").apply { check(mkdirs() || isDirectory) { "Cannot create screenshot cache directory: $absolutePath" } }
    val output = File(directory, "crop-${System.currentTimeMillis()}.png")
    FileOutputStream(output).use { stream -> check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)) { "PNG encoding failed" } }
    return output.toURI().toString()
  }
}

class ScreenshotTileService : android.service.quicksettings.TileService() {
  override fun onClick() {
    super.onClick()
    val launch = packageManager.getLaunchIntentForPackage(packageName)
      ?: error("Screenshot app has no launch intent")
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.parse("matonos-screenshot://capture/region")
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    startActivityAndCollapse(launch)
  }
}
