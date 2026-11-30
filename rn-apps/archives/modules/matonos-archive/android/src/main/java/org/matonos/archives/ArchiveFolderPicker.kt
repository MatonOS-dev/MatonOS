package org.matonos.archives

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import expo.modules.kotlin.Promise

class ArchiveFolderPicker : Activity() {
  companion object { @Volatile var promise: Promise? = null; @Volatile var saveMode: String? = null }
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val mode = saveMode
    if (mode == null) startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), 7812)
    else startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, "Archive.$mode").addCategory(Intent.CATEGORY_OPENABLE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION), 7813)
  }
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != 7812 && requestCode != 7813) return
    val selected = data?.data
    if (resultCode == RESULT_OK && selected != null) {
      val flags = data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      if (requestCode == 7812) try { contentResolver.takePersistableUriPermission(selected, flags) } catch (e: Exception) { android.util.Log.e("MatonosArchive", "takePersistableUriPermission failed for $selected: ${e.message}", e) }
      promise?.resolve(selected.toString())
    } else promise?.reject("CANCELLED", "Folder selection cancelled", null)
    promise = null
    saveMode = null
    finish()
  }
}
