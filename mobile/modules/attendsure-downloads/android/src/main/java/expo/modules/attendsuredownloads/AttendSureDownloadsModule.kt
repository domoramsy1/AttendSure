package expo.modules.attendsuredownloads

import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import androidx.annotation.RequiresApi
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream

class AttendSureDownloadsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("AttendSureDownloads")

    AsyncFunction("saveBase64ToDownloads") Coroutine { base64Data: String, filename: String, mimeType: String ->
      withContext(Dispatchers.IO) {
        val cleanName = sanitizeFilename(filename)
        val cleanMime = cleanMimeType(mimeType)
        val bytes = try {
          Base64.decode(base64Data, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
          throw IllegalArgumentException("Invalid file data. Please try downloading again.")
        }
        if (bytes.isEmpty()) {
          throw IllegalArgumentException("File data is empty. Please try downloading again.")
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          saveWithMediaStoreQ(bytes, cleanName, cleanMime)
        } else {
          saveLegacyPublicDownloads(bytes, cleanName, cleanMime)
        }
      }
    }

    AsyncFunction("openFile") Coroutine { uriString: String, mimeType: String ->
      withContext(Dispatchers.Main) {
        val cleanMime = cleanMimeType(mimeType)
        val targetUri = resolveShareableUri(uriString)
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(targetUri, cleanMime)
          clipData = ClipData.newRawUri("AttendSure File", targetUri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
          context.startActivity(intent)
          true
        } catch (_: Exception) {
          // Fallback to wildcard viewer if phone has no specific app registered for exact MIME
          val fallback = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(targetUri, "*/*")
            clipData = ClipData.newRawUri("AttendSure File", targetUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          try {
            context.startActivity(fallback)
            true
          } catch (_: Exception) {
            false
          }
        }
      }
    }

    AsyncFunction("shareFile") Coroutine { uriString: String, mimeType: String, title: String ->
      withContext(Dispatchers.Main) {
        val cleanMime = cleanMimeType(mimeType)
        val targetUri = resolveShareableUri(uriString)
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
          type = cleanMime
          putExtra(Intent.EXTRA_STREAM, targetUri)
          clipData = ClipData.newRawUri(title.ifBlank { "AttendSure File" }, targetUri)
          if (title.isNotBlank()) {
            putExtra(Intent.EXTRA_SUBJECT, title)
          }
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(shareIntent, title.ifBlank { "Share File" }).apply {
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
          context.startActivity(chooser)
          true
        } catch (_: Exception) {
          false
        }
      }
    }
  }

  private fun sanitizeFilename(raw: String): String {
    val cleaned = raw
      .replace(Regex("[\\u0000-\\u001F\\u007F]"), "")
      .replace(Regex("[/\\\\:*?\"<>|]"), "_")
      .trim()
      .trimStart('.')
    return if (cleaned.isNotEmpty()) cleaned.take(140) else "AttendSure_Export.bin"
  }

  private fun cleanMimeType(raw: String): String {
    val base = raw.substringBefore(';').trim().lowercase()
    return if (base.contains('/')) base else "application/octet-stream"
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  private fun saveWithMediaStoreQ(
    bytes: ByteArray,
    filename: String,
    mimeType: String
  ): Map<String, String> {
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
      put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
      put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }

    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
      ?: throw IllegalStateException("Could not create file in Downloads folder.")

    try {
      resolver.openOutputStream(uri)?.use { stream ->
        stream.write(bytes)
        stream.flush()
      } ?: throw IllegalStateException("Could not open output stream for Downloads file.")

      val doneValues = ContentValues().apply {
        put(MediaStore.MediaColumns.IS_PENDING, 0)
      }
      resolver.update(uri, doneValues, null, null)
    } catch (err: Exception) {
      try {
        resolver.delete(uri, null, null)
      } catch (_: Exception) {
      }
      throw err
    }

    val savedName = queryDisplayName(uri) ?: filename
    return mapOf(
      "uri" to uri.toString(),
      "filename" to savedName,
      "displayPath" to "Downloads/$savedName"
    )
  }

  private fun queryDisplayName(uri: Uri): String? {
    return try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) cursor.getString(idx) else null
        } else {
          null
        }
      }
    } catch (_: Exception) {
      null
    }
  }

  @Suppress("DEPRECATION")
  private fun saveLegacyPublicDownloads(
    bytes: ByteArray,
    filename: String,
    mimeType: String
  ): Map<String, String> {
    val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    if (!downloadsDir.exists()) {
      downloadsDir.mkdirs()
    }
    var targetFile = File(downloadsDir, filename)
    if (targetFile.exists()) {
      val dotIndex = filename.lastIndexOf('.')
      val stem = if (dotIndex > 0) filename.substring(0, dotIndex) else filename
      val ext = if (dotIndex > 0) filename.substring(dotIndex) else ""
      var counter = 1
      while (targetFile.exists() && counter < 500) {
        targetFile = File(downloadsDir, "$stem ($counter)$ext")
        counter += 1
      }
    }

    FileOutputStream(targetFile).use { stream ->
      stream.write(bytes)
      stream.flush()
    }

    MediaScannerConnection.scanFile(
      context,
      arrayOf(targetFile.absolutePath),
      arrayOf(mimeType),
      null
    )

    return mapOf(
      "uri" to Uri.fromFile(targetFile).toString(),
      "filename" to targetFile.name,
      "displayPath" to "Downloads/${targetFile.name}"
    )
  }

  private fun resolveShareableUri(uriString: String): Uri {
    val parsed = Uri.parse(uriString)
    if (parsed.scheme == "file" && parsed.path != null) {
      val file = File(parsed.path!!)
      return try {
        FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
      } catch (_: Exception) {
        parsed
      }
    }
    return parsed
  }
}
