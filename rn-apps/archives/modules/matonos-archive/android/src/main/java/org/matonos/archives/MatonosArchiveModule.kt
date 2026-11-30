package org.matonos.archives

import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.documentfile.provider.DocumentFile
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.apache.commons.compress.archivers.ArchiveEntry
import org.apache.commons.compress.archivers.ArchiveInputStream
import org.apache.commons.compress.archivers.ArchiveStreamFactory
import org.apache.commons.compress.archivers.sevenz.SevenZFile
import org.apache.commons.compress.archivers.zip.ZipArchiveInputStream
import org.apache.commons.compress.archivers.zip.ZipFile
import org.apache.commons.compress.compressors.CompressorStreamFactory
import org.apache.commons.compress.compressors.gzip.GzipCompressorInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import org.apache.commons.compress.compressors.xz.XZCompressorInputStream
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream
import org.apache.commons.compress.archivers.zip.ZipArchiveOutputStream
import org.apache.commons.compress.archivers.tar.TarArchiveEntry
import java.io.File
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean

class MatonosArchiveModule : Module() {
  private val cancelled = AtomicBoolean(false)
  private val pickFolderCode = 7812

  override fun definition() = ModuleDefinition {
    Name("MatonosArchive")
    Events("progress")
    AsyncFunction("inspect") { rawUri: String, password: String? ->
      cancelled.set(false)
      val uri = Uri.parse(rawUri)
      val name = archiveName(uri)
      val file = if (requiresRandomAccess(name)) copyToCache(uri) else null
      try {
        val entries = if (file != null) readEntries(file) else readEntries(uri, name)
        entries.map { mapOf("name" to it.name, "size" to it.size, "modified" to it.lastModifiedDate, "directory" to it.isDirectory) }
      } catch (e: InterruptedException) { throw e }
      catch (e: Exception) { fail("inspect", name, e) }
      finally { if (file != null && file.exists() && !file.delete()) Log.e("MatonosArchive", "failed to delete cache file ${file.absolutePath}") }
    }
    AsyncFunction("pickFolder") { promise: expo.modules.kotlin.Promise ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("pickFolder: no foreground activity")
      ArchiveFolderPicker.promise = promise
      activity.startActivity(Intent(activity, ArchiveFolderPicker::class.java))
    }
    AsyncFunction("pickSave") { format: String, promise: expo.modules.kotlin.Promise ->
      val activity = appContext.currentActivity ?: throw IllegalStateException("pickSave: no foreground activity")
      ArchiveFolderPicker.promise = promise
      ArchiveFolderPicker.saveMode = format
      activity.startActivity(Intent(activity, ArchiveFolderPicker::class.java))
    }
    AsyncFunction("extract") { rawUri: String, rawFolderUri: String, selected: List<String>, password: String? ->
      cancelled.set(false)
      val uri = Uri.parse(rawUri)
      val name = archiveName(uri)
      val archive = if (requiresRandomAccess(name)) copyToCache(uri) else null
      try {
        val root = DocumentFile.fromTreeUri(appContext.reactContext!!, Uri.parse(rawFolderUri)) ?: error("extract: invalid destination")
        extractTo(uri, archive, name, root, selected.toSet())
      }
      catch (e: InterruptedException) { throw e }
      catch (e: Exception) { fail("extract", name, e) }
      finally { if (archive != null && archive.exists() && !archive.delete()) Log.e("MatonosArchive", "failed to delete cache file ${archive.absolutePath}") }
      true
    }
    AsyncFunction("create") { files: List<String>, outputRaw: String, format: String ->
      cancelled.set(false)
      val ctx = appContext.reactContext ?: error("create: no React context")
      try {
        val output = ctx.contentResolver.openOutputStream(Uri.parse(outputRaw), "w") ?: error("create: cannot open output")
        when (format) {
          "zip" -> ZipArchiveOutputStream(output).use { zip -> files.forEach { raw ->
            checkCancelled()
            val uri = Uri.parse(raw); val name = uri.lastPathSegment ?: "file"
            val entry = org.apache.commons.compress.archivers.zip.ZipArchiveEntry(name); zip.putArchiveEntry(entry)
            ctx.contentResolver.openInputStream(uri)?.use { copyCancelable(it, zip, name) } ?: error("create: cannot read $name"); zip.closeArchiveEntry()
          } }
          "tar.gz" -> CompressorStreamFactory().createCompressorOutputStream(CompressorStreamFactory.GZIP, output).use { gzip -> TarArchiveOutputStream(gzip).use { tar -> files.forEach { raw ->
            checkCancelled()
            val uri = Uri.parse(raw); val name = uri.lastPathSegment ?: "file"
            val staged = File(ctx.cacheDir, "archive-create-${System.nanoTime()}")
            val input = ctx.contentResolver.openInputStream(uri) ?: error("create: cannot read $name")
            try {
              input.use { source -> staged.outputStream().use { copyCancelable(source, it, name) } }
              val entry = TarArchiveEntry(name); entry.size = staged.length(); tar.putArchiveEntry(entry); staged.inputStream().use { copyCancelable(it, tar, name) }; tar.closeArchiveEntry()
            } finally { if (staged.exists() && !staged.delete()) Log.e("MatonosArchive", "failed to delete temporary file ${staged.absolutePath}") }
          } } }
          else -> error("create: unsupported format $format")
        }
      } catch (e: InterruptedException) { throw e }
      catch (e: Exception) { fail("create", outputRaw, e) }
      true
    }
    Function("cancel") { cancelled.set(true) }
  }

  private fun archiveName(uri: Uri): String = uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':')?.let(Uri::decode) ?: "archive"
  private fun requiresRandomAccess(name: String): Boolean = name.endsWith(".zip", true) || name.endsWith(".7z", true)
  private fun openInput(uri: Uri): InputStream = (appContext.reactContext ?: error("archive: no React context")).contentResolver.openInputStream(uri) ?: error("archive: cannot open $uri")

  private fun copyToCache(uri: Uri): File {
    val ctx = appContext.reactContext ?: error("archive: no React context")
    val name = archiveName(uri)
    val file = File(ctx.cacheDir, "archive-${System.nanoTime()}-${name.replace(Regex("[^A-Za-z0-9._-]"), "_")}")
    val input = openInput(uri)
    try { input.use { source -> file.outputStream().use { copyCancelable(source, it, name) } } }
    catch (e: Exception) {
      Log.e("MatonosArchive", "cache copy failed for $name: ${e.message}", e)
      if (file.exists() && !file.delete()) Log.e("MatonosArchive", "failed to delete incomplete cache file ${file.absolutePath}: ${e.message}", e)
      throw e
    }
    return file
  }

  private data class Item(val name: String, val size: Long, val lastModifiedDate: Long, val isDirectory: Boolean)
  private fun safeName(name: String): String {
    if (name.startsWith('/') || name.startsWith('\\') || Regex("^[A-Za-z]:").containsMatchIn(name) || name.split('/', '\\').any { it == ".." })
      throw SecurityException("unsafe archive entry path: $name")
    return name.replace('\\', '/').trim('/')
  }
  private fun readEntries(file: File): List<Item> {
    if (file.extension.equals("7z", true)) return SevenZFile.builder().setFile(file).get().use { z -> buildList { while (true) { checkCancelled(); val e = z.nextEntry ?: break; safeName(e.name); add(Item(e.name, e.size, e.lastModifiedDate?.time ?: 0, e.isDirectory)) } } }
    if (file.extension.equals("zip", true)) return ZipFile.builder().setFile(file).get().use { z -> z.entries.asSequence().map { e -> checkCancelled(); safeName(e.name); if (!z.canReadEntryData(e)) throw IllegalArgumentException("encrypted ZIP entry is unsupported: ${e.name} (ZIP AES/password extraction is not supported)"); Item(e.name, e.size, e.lastModifiedDate?.time ?: 0, e.isDirectory) }.toList() }
    val input = file.inputStream().buffered()
    val stream = try { ArchiveStreamFactory().createArchiveInputStream(CompressorStreamFactory().createCompressorInputStream(input)) as ArchiveInputStream<out ArchiveEntry> }
      catch (_: Exception) { try { ArchiveStreamFactory().createArchiveInputStream(input) as ArchiveInputStream<out ArchiveEntry> }
      catch (_: Exception) { input.close(); return listOf(Item(file.name, file.length(), file.lastModified(), false)) }
      }
    return stream.use { s -> buildList { while (true) { checkCancelled(); val e = s.nextEntry ?: break; safeName(e.name); add(Item(e.name, e.size, e.lastModifiedDate?.time ?: 0, e.isDirectory)) } } }
  }
  private fun readEntries(uri: Uri, name: String): List<Item> {
    if (name.endsWith(".zst", true)) throw IllegalArgumentException("TAR.ZST is unsupported: Commons Compress' Zstandard JNI dependency has no Android x86_64 binary")
    val input = openInput(uri).buffered()
    val stream = try { ArchiveStreamFactory().createArchiveInputStream(CompressorStreamFactory().createCompressorInputStream(input)) as ArchiveInputStream<out ArchiveEntry> }
    catch (_: Exception) {
      input.close()
      val retry = openInput(uri).buffered()
      try { ArchiveStreamFactory().createArchiveInputStream(retry) as ArchiveInputStream<out ArchiveEntry> }
      catch (_: Exception) { retry.close(); return listOf(Item(name, 0, 0, false)) }
    }
    return stream.use { s -> buildList { while (true) { checkCancelled(); val e = s.nextEntry ?: break; safeName(e.name); add(Item(e.name, e.size, e.lastModifiedDate?.time ?: 0, e.isDirectory)) } } }
  }
  private fun extractTo(uri: Uri, file: File?, name: String, root: DocumentFile, selected: Set<String>) {
    if (name.endsWith(".zst", true)) throw IllegalArgumentException("TAR.ZST is unsupported: Commons Compress' Zstandard JNI dependency has no Android x86_64 binary")
    val ctx = appContext.reactContext ?: error("extract: no React context")
    fun write(nameRaw: String, directory: Boolean, copy: (java.io.OutputStream) -> Unit) {
      if (cancelled.get()) throw InterruptedException("extraction cancelled")
      val name = safeName(nameRaw); if (name.isEmpty()) return
      var parent = root
      val parts = name.split('/')
      parts.dropLast(1).forEach { part -> parent = parent.findFile(part) ?: parent.createDirectory(part) ?: error("extract: cannot create directory $part") }
      val leaf = parts.last()
      if (directory) { if (parent.findFile(leaf) == null) parent.createDirectory(leaf) ?: error("extract: cannot create directory $name") }
      else {
        val target = parent.createFile("application/octet-stream", leaf) ?: error("extract: cannot create file $name")
        val out = ctx.contentResolver.openOutputStream(target.uri) ?: error("extract: cannot open $name")
        out.use(copy)
      }
    }
    val normalizedSelected = selected.map(::safeName).toSet()
    fun wanted(name: String) = normalizedSelected.isEmpty() || normalizedSelected.any { name == it || name.startsWith("$it/") }
    if (file != null && name.endsWith(".zip", true)) ZipFile.builder().setFile(file).get().use { z -> z.entries.asSequence().forEach { e -> checkCancelled(); safeName(e.name); if (!z.canReadEntryData(e)) throw IllegalArgumentException("encrypted ZIP entry is unsupported: ${e.name} (ZIP AES/password extraction is not supported)"); if (wanted(e.name) && e.name.isNotEmpty()) write(e.name, e.isDirectory) { out -> z.getInputStream(e).use { copyCancelable(it, out, e.name) } } } }
    else if (file != null && name.endsWith(".7z", true)) SevenZFile.builder().setFile(file).get().use { z -> while (true) { checkCancelled(); val e = z.nextEntry ?: break; safeName(e.name); if (wanted(e.name)) write(e.name, e.isDirectory) { out -> z.getInputStream(e).use { copyCancelable(it, out, e.name) } } } }
    else {
      val raw = openInput(uri).buffered()
      val stream = try { ArchiveStreamFactory().createArchiveInputStream(CompressorStreamFactory().createCompressorInputStream(raw)) as ArchiveInputStream<out ArchiveEntry> }
      catch (_: Exception) {
        try { ArchiveStreamFactory().createArchiveInputStream(raw) as ArchiveInputStream<out ArchiveEntry> }
        catch (_: Exception) {
          raw.close()
          val suffix = listOf(".gz", ".bz2", ".xz").firstOrNull { name.endsWith(it, true) } ?: throw IllegalArgumentException("unsupported archive $name")
          val leaf = name.dropLast(suffix.length)
          write(leaf, false) { output -> decompressor(openInput(uri), suffix).use { copyCancelable(it, output, leaf) } }
          return
        }
      }
      stream.use { s -> while (true) { checkCancelled(); val e = s.nextEntry ?: break; safeName(e.name); if (wanted(e.name)) write(e.name, e.isDirectory) { out -> copyCancelable(s, out, e.name) } } }
    }
  }
  private fun decompressor(input: InputStream, suffix: String): InputStream {
    val buffered = input.buffered()
    return when (suffix.lowercase()) {
      ".gz" -> GzipCompressorInputStream(buffered)
      ".bz2" -> BZip2CompressorInputStream(buffered)
      ".xz" -> XZCompressorInputStream(buffered)
      else -> buffered
    }
  }
  private fun checkCancelled() { if (cancelled.get()) throw InterruptedException("archive operation cancelled") }
  private fun copyCancelable(input: InputStream, output: java.io.OutputStream, name: String) {
    val buffer = ByteArray(256 * 1024)
    var pending = 0L
    var copied = 0L
    while (true) {
      checkCancelled()
      val count = input.read(buffer)
      if (count < 0) break
      output.write(buffer, 0, count)
      pending += count
      copied += count
      if (pending >= 4L * 1024 * 1024) { sendEvent("progress", mapOf("entry" to name, "bytes" to copied)); pending = 0 }
    }
    if (pending > 0) sendEvent("progress", mapOf("entry" to name, "bytes" to copied))
  }
  private fun fail(operation: String, name: String, error: Exception): Nothing {
    Log.e("MatonosArchive", "$operation failed for $name: ${error.message}", error)
    throw IllegalStateException("$operation failed for $name: ${error.message}", error)
  }
}
