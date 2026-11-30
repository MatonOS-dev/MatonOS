package org.matonos.docs

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.provider.OpenableColumns
import android.util.Log
import android.view.KeyEvent
import android.view.Window
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.lang.reflect.InvocationHandler
import java.lang.reflect.Proxy

class MatonDocsModule : Module() {
  private var originalWindowCallback: Window.Callback? = null
  private var wrappedWindow: Window? = null
  private var wrappedCallback: Window.Callback? = null

  override fun definition() = ModuleDefinition {
    Name("MatonDocs")
    Events("saveShortcut", "pdfZoomIn", "pdfZoomOut", "pdfFitWidth")

    OnActivityEntersForeground {
      val activity = appContext.currentActivity ?: return@OnActivityEntersForeground
      val window = activity.window
      if (wrappedWindow !== window) {
        restoreKeyListener()
        val original = window.callback
        val handler = InvocationHandler { proxy, method, args ->
          val key = args?.firstOrNull() as? KeyEvent
          if (method.name == "dispatchKeyEvent" && key?.action == KeyEvent.ACTION_DOWN && (key.isCtrlPressed || key.isMetaPressed)) {
            val event = when (key.keyCode) {
              KeyEvent.KEYCODE_S -> "saveShortcut"
              KeyEvent.KEYCODE_PLUS, KeyEvent.KEYCODE_EQUALS, KeyEvent.KEYCODE_NUMPAD_ADD -> "pdfZoomIn"
              KeyEvent.KEYCODE_MINUS, KeyEvent.KEYCODE_NUMPAD_SUBTRACT -> "pdfZoomOut"
              KeyEvent.KEYCODE_0, KeyEvent.KEYCODE_NUMPAD_0 -> "pdfFitWidth"
              else -> null
            }
            if (event != null) { sendEvent(event, emptyMap<String, Any>()); true } else method.invoke(original, *(args ?: emptyArray()))
          } else if (method.declaringClass == Any::class.java) {
            when (method.name) {
              "hashCode" -> System.identityHashCode(proxy)
              "equals" -> proxy === args?.firstOrNull()
              "toString" -> "MatonDocsWindowCallback"
              else -> method.invoke(original, *(args ?: emptyArray()))
            }
          } else method.invoke(original, *(args ?: emptyArray()))
        }
        val wrapped = Proxy.newProxyInstance(Window.Callback::class.java.classLoader, arrayOf(Window.Callback::class.java), handler) as Window.Callback
        originalWindowCallback = original
        wrappedWindow = window
        wrappedCallback = wrapped
        window.callback = wrapped
      }
    }
    OnActivityEntersBackground { restoreKeyListener() }
    OnDestroy { restoreKeyListener() }

    AsyncFunction("readText") { uriString: String ->
      val context = requireNotNull(appContext.reactContext)
      val uri = android.net.Uri.parse(uriString)
      try {
        val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
          ?: throw IllegalStateException("Provider returned no input stream for $uriString")
        val (encoding, offset) = when {
          bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte() -> Pair("utf-8", 3)
          bytes.size >= 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xFE.toByte() -> Pair("utf-16le", 2)
          bytes.size >= 2 && bytes[0] == 0xFE.toByte() && bytes[1] == 0xFF.toByte() -> Pair("utf-16be", 2)
          else -> Pair("utf-8", 0)
        }
        val charset = when (encoding) { "utf-16le" -> Charsets.UTF_16LE; "utf-16be" -> Charsets.UTF_16BE; else -> Charsets.UTF_8 }
        val content = String(bytes, offset, bytes.size - offset, charset)
        val writable = try {
          context.contentResolver.openOutputStream(uri, "wa")?.use { true } ?: false
        } catch (error: SecurityException) {
          Log.i("MatonDocs", "Document is read-only uri=$uriString reason=${error.message}")
          false
        } catch (error: java.io.FileNotFoundException) {
          Log.i("MatonDocs", "Document is read-only uri=$uriString reason=${error.message}")
          false
        } catch (error: Exception) {
          Log.e("MatonDocs", "write access probe failed uri=$uriString", error)
          throw IllegalStateException("Could not determine document write access: ${error.message}", error)
        }
        val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) cursor.getString(0) else null
        } ?: uri.lastPathSegment ?: "Text file"
        val lineEnding = when { content.contains("\r\n") -> "\r\n"; content.contains('\r') -> "\r"; else -> "\n" }
        mapOf("content" to content, "encoding" to encoding, "bom" to (offset > 0), "lineEnding" to lineEnding, "writable" to writable, "name" to name)
      } catch (error: Exception) {
        Log.e("MatonDocs", "readText failed uri=$uriString", error)
        throw IllegalStateException("Could not read document: ${error.message}", error)
      }
    }

    AsyncFunction("writeText") { uriString: String, content: String, encoding: String, bom: Boolean ->
      val context = requireNotNull(appContext.reactContext)
      try {
        val bytes = when (encoding) {
          "utf-16le" -> (if (bom) byteArrayOf(0xFF.toByte(), 0xFE.toByte()) else byteArrayOf()) + content.toByteArray(Charsets.UTF_16LE)
          "utf-16be" -> (if (bom) byteArrayOf(0xFE.toByte(), 0xFF.toByte()) else byteArrayOf()) + content.toByteArray(Charsets.UTF_16BE)
          else -> (if (bom) byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) else byteArrayOf()) + content.toByteArray(Charsets.UTF_8)
        }
        context.contentResolver.openOutputStream(android.net.Uri.parse(uriString), "wt")?.use { it.write(bytes); it.flush() }
          ?: throw IllegalStateException("Provider returned no output stream")
      } catch (error: Exception) {
        Log.e("MatonDocs", "writeText failed uri=$uriString", error)
        throw IllegalStateException("Could not save document: ${error.message}", error)
      }
    }

    AsyncFunction("getIncomingDocument") {
      val intent = appContext.currentActivity?.intent ?: return@AsyncFunction null
      val uri = intent.data ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
      if (uri != null) retainUriPermission(uri, intent.flags)
      if (uri == null) null else mapOf("uri" to uri.toString(), "action" to (intent.action ?: Intent.ACTION_VIEW), "type" to intent.type)
    }

    AsyncFunction("persistPermission") { uriString: String ->
      val uri = android.net.Uri.parse(uriString)
      retainUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    }

    AsyncFunction("getPdfInfo") { uriString: String ->
      val context = requireNotNull(appContext.reactContext)
      try {
        val name = context.contentResolver.query(android.net.Uri.parse(uriString), arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) cursor.getString(0) else null
        } ?: "PDF document"
        val descriptor = context.contentResolver.openFileDescriptor(android.net.Uri.parse(uriString), "r")
          ?: throw IllegalStateException("Provider returned no PDF descriptor")
        val pageCount = PdfRenderer(descriptor).use { renderer -> renderer.pageCount }
        mapOf("pageCount" to pageCount, "name" to name)
      } catch (error: Exception) {
        Log.e("MatonDocs", "getPdfInfo failed uri=$uriString", error)
        val detail = if (error.message?.contains("password", ignoreCase = true) == true) "PDF is password-protected" else "Could not open PDF: ${error.message}"
        throw IllegalStateException(detail, error)
      }
    }

    AsyncFunction("renderPdfPage") { uriString: String, pageNumber: Int, width: Int ->
      val context = requireNotNull(appContext.reactContext)
      try {
        val descriptor = context.contentResolver.openFileDescriptor(android.net.Uri.parse(uriString), "r")
          ?: throw IllegalStateException("Provider returned no PDF descriptor")
        PdfRenderer(descriptor).use { renderer ->
          require(pageNumber >= 0 && pageNumber < renderer.pageCount) { "Page $pageNumber is outside the PDF" }
          renderer.openPage(pageNumber).use { page ->
            val height = (width.toDouble() * page.height / page.width).toInt()
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            val file = File(context.cacheDir, "matonos-pdf-${uriString.hashCode()}-$pageNumber-$width.png")
            file.outputStream().use { output -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, output) }
            bitmap.recycle()
            "file://${file.absolutePath}"
          }
        }
      } catch (error: Exception) {
        Log.e("MatonDocs", "renderPdfPage failed uri=$uriString page=$pageNumber width=$width", error)
        throw IllegalStateException("Could not render PDF page: ${error.message}", error)
      }
    }
  }

  private fun restoreKeyListener() {
    val window = wrappedWindow
    val original = originalWindowCallback
    if (window != null && original != null && window.callback === wrappedCallback) window.callback = original
    wrappedWindow = null
    originalWindowCallback = null
    wrappedCallback = null
  }

  private fun retainUriPermission(uri: android.net.Uri, flags: Int): Boolean {
    val context = requireNotNull(appContext.reactContext)
    val modes = flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    if (flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION == 0 || modes == 0) return false
    return try {
      context.contentResolver.takePersistableUriPermission(uri, modes)
      true
    } catch (error: SecurityException) {
      Log.i("MatonDocs", "URI grant is not persistable uri=$uri reason=${error.message}")
      false
    }
  }
}
