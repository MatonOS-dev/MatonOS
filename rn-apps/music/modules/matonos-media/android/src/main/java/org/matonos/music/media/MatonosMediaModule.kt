package org.matonos.music.media

import android.content.ContentUris
import android.content.Context
import android.database.ContentObserver
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

class MatonosMediaModule : Module() {
  private var observer: ContentObserver? = null
  private val handler = Handler(Looper.getMainLooper())
  private var pendingChange: Runnable? = null

  override fun definition() = ModuleDefinition {
    Name("MatonosMedia")
    Events("onLibraryChanged")

    AsyncFunction("listSongs") { listSongs(requireContext()) }
    AsyncFunction("albumArt") { albumId: String, size: Int -> albumArt(requireContext(), albumId, size) }

    OnStartObserving {
      val context = requireContext()
      val contentObserver = object : ContentObserver(handler) {
        override fun onChange(selfChange: Boolean, uri: Uri?) {
          pendingChange?.let(handler::removeCallbacks)
          val callback = Runnable { sendEvent("onLibraryChanged") }
          pendingChange = callback
          handler.postDelayed(callback, 500)
        }
      }
      observer = contentObserver
      context.contentResolver.registerContentObserver(
        MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, contentObserver,
      )
    }
    OnStopObserving {
      observer?.let { contentObserver ->
        try {
          appContext.reactContext?.contentResolver?.unregisterContentObserver(contentObserver)
        } catch (error: Exception) {
          Log.e(TAG, "unregistering audio ContentObserver failed", error)
        }
      }
      observer = null
      pendingChange?.let(handler::removeCallbacks)
      pendingChange = null
    }
  }

  private fun requireContext(): Context = requireNotNull(appContext.reactContext) {
    "MatonosMedia requires an active React context"
  }

  private fun listSongs(context: Context): List<Map<String, Any>> {
    val columns = arrayOf(
      MediaStore.Audio.Media._ID,
      MediaStore.Audio.Media.TITLE,
      MediaStore.Audio.Media.ARTIST,
      MediaStore.Audio.Media.ALBUM,
      MediaStore.Audio.Media.ALBUM_ID,
      MediaStore.Audio.Media.ALBUM_ARTIST,
      MediaStore.Audio.Media.TRACK,
      MediaStore.Audio.Media.YEAR,
      MediaStore.Audio.Media.DURATION,
      MediaStore.Audio.Media.DATE_ADDED,
    )
    val rows = mutableListOf<Map<String, Any>>()
    val cursor = context.contentResolver.query(
      MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
      columns,
      "${MediaStore.Audio.Media.IS_MUSIC} != 0",
      null,
      "${MediaStore.Audio.Media.TITLE} COLLATE NOCASE ASC",
    ) ?: throw IllegalStateException("MediaStore returned a null audio cursor")
    cursor.use { result ->
      val idColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
      val titleColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
      val artistColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
      val albumColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
      val albumIdColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID)
      val albumArtistColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ARTIST)
      val trackColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.TRACK)
      val yearColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.YEAR)
      val durationColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
      val dateAddedColumn = result.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED)
      while (result.moveToNext()) {
        val id = result.getLong(idColumn)
        rows.add(mapOf(
          "id" to id.toString(),
          "contentUri" to ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id).toString(),
          "title" to result.getString(titleColumn).orEmpty(),
          "artist" to result.getString(artistColumn).orEmpty(),
          "album" to result.getString(albumColumn).orEmpty(),
          "albumId" to result.getLong(albumIdColumn).toString(),
          "albumArtist" to result.getString(albumArtistColumn).orEmpty(),
          "track" to result.getInt(trackColumn),
          "year" to result.getInt(yearColumn),
          "duration" to result.getLong(durationColumn),
          "dateAdded" to result.getLong(dateAddedColumn),
        ))
      }
    }
    return rows
  }

  private fun albumArt(context: Context, albumId: String, size: Int): String? {
    val id = albumId.toLongOrNull() ?: throw IllegalArgumentException("Invalid albumId: $albumId")
    require(size > 0) { "Artwork size must be positive" }
    val albumUri = ContentUris.withAppendedId(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, id)
    val hasArt = context.contentResolver.query(
      albumUri, arrayOf(MediaStore.Audio.Albums.ALBUM_ART), null, null, null,
    )?.use { cursor -> cursor.moveToFirst() && !cursor.isNull(0) && !cursor.getString(0).isNullOrBlank() }
      ?: throw IllegalStateException("MediaStore returned a null album cursor for albumId=$albumId")
    if (!hasArt) return null

    val key = MessageDigest.getInstance("SHA-256")
      .digest("$albumId:$size".toByteArray())
      .joinToString("") { "%02x".format(it) }
    val file = File(File(context.cacheDir, "album-art"), "$key.png")
    if (!file.isFile || file.length() == 0L) {
      val bitmap = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        context.contentResolver.loadThumbnail(albumUri, android.util.Size(size, size), null)
      } else {
        throw UnsupportedOperationException("MediaStore.loadThumbnail requires Android 10 or newer")
      }
      file.parentFile?.mkdirs()
      try {
        FileOutputStream(file).use { output ->
          if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) {
            throw IllegalStateException("PNG compression failed for albumId=$albumId")
          }
        }
      } catch (error: Exception) {
        file.delete()
        throw error
      } finally {
        bitmap.recycle()
      }
    }
    return Uri.fromFile(file).toString()
  }

  companion object { private const val TAG = "MatonosMedia" }
}
