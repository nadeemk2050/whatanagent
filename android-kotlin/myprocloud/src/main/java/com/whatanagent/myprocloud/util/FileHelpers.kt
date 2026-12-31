package com.whatanagent.myprocloud.util

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.whatanagent.myprocloud.data.PendingUploadFile
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object FileHelpers {
    fun formatBytes(bytes: Long): String {
        val b = bytes.coerceAtLeast(0L)
        return when {
            b < 1024L -> "$b B"
            b < 1024L * 1024L -> String.format(Locale.US, "%.1f KB", b / 1024.0)
            b < 1024L * 1024L * 1024L -> String.format(Locale.US, "%.1f MB", b / (1024.0 * 1024.0))
            else -> String.format(Locale.US, "%.2f GB", b / (1024.0 * 1024.0 * 1024.0))
        }
    }

    fun sha256(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun mimeFromName(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
        if (ext.isEmpty()) return "application/octet-stream"
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: when (ext) {
            "pdf" -> "application/pdf"
            "csv" -> "text/csv"
            "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            "xls" -> "application/vnd.ms-excel"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "doc" -> "application/msword"
            else -> "application/octet-stream"
        }
    }

    fun fileCategory(name: String, mime: String): String {
        val m = mime.lowercase(Locale.US)
        val n = name.lowercase(Locale.US)
        return when {
            m.startsWith("image/") || Regex("\\.(png|jpe?g|webp|gif|bmp|heic|svg)$").containsMatchIn(n) -> "image"
            m.contains("pdf") || n.endsWith(".pdf") -> "pdf"
            m.contains("word") || m.contains("document") || Regex("\\.(docx?|rtf|odt|txt)$").containsMatchIn(n) -> "doc"
            m.contains("sheet") || m.contains("excel") || m.contains("csv") || Regex("\\.(xlsx?|csv|ods)$").containsMatchIn(n) -> "excel"
            m.startsWith("video/") || Regex("\\.(mp4|mov|mkv|avi|webm|3gp)$").containsMatchIn(n) -> "video"
            m.startsWith("audio/") || Regex("\\.(mp3|wav|m4a|ogg|aac|flac)$").containsMatchIn(n) -> "audio"
            else -> "other"
        }
    }

    fun emojiForMime(mime: String, isFolder: Boolean): String {
        if (isFolder) return "📁"
        val m = mime.lowercase(Locale.US)
        return when {
            m.startsWith("image/") -> "🖼️"
            m.startsWith("video/") -> "🎬"
            m.startsWith("audio/") -> "🎵"
            m.contains("pdf") -> "📕"
            m.contains("sheet") || m.contains("excel") || m.contains("csv") -> "📊"
            m.contains("word") || m.contains("document") -> "📄"
            m.contains("zip") || m.contains("rar") -> "🗜️"
            else -> "📎"
        }
    }

    fun suggestCleanName(rawName: String, mime: String): String {
        val dot = rawName.lastIndexOf('.')
        val base = if (dot > 0) rawName.substring(0, dot) else rawName
        val ext = if (dot > 0) rawName.substring(dot) else (if (mime.contains("pdf")) ".pdf" else "")

        Regex("WhatsApp\\s+(Image|Video|Audio|Document)\\s+(\\d{4}-\\d{2}-\\d{2})\\s+at\\s+(\\d{2})[.:](\\d{2})", RegexOption.IGNORE_CASE)
            .find(base)?.let { m ->
                return "WA_${m.groupValues[1]}_${m.groupValues[2]}_${m.groupValues[3]}-${m.groupValues[4]}$ext"
            }

        Regex("^(IMG|VID|PXL|DSC|SCAN|Screenshot)[_-]?(\\d{4})(\\d{2})(\\d{2})[_-]?(\\d{2})(\\d{2})", RegexOption.IGNORE_CASE)
            .find(base)?.let { m ->
                val label = when {
                    m.groupValues[1].matches(Regex("IMG|DSC|PXL", RegexOption.IGNORE_CASE)) -> "Photo"
                    m.groupValues[1].equals("VID", ignoreCase = true) -> "Video"
                    m.groupValues[1].equals("SCAN", ignoreCase = true) -> "Scan"
                    else -> "Screenshot"
                }
                return "${label}_${m.groupValues[2]}-${m.groupValues[3]}-${m.groupValues[4]}_${m.groupValues[5]}-${m.groupValues[6]}$ext"
            }

        val cleaned = base.trim()
            .replace(Regex("\\s*\\(\\d+\\)\\s*$"), "")
            .replace(Regex("\\s*-\\s*copy(\\s*\\d+)?$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[_\\s]{2,}"), "_")
            .trim('_', '-')

        if (cleaned.isEmpty() || cleaned.matches(Regex("^\\d{6,}$"))) {
            val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
            val kind = when {
                mime.startsWith("image/") -> "Photo"
                mime.contains("pdf") -> "Document"
                else -> "File"
            }
            return "${kind}_${today}$ext"
        }
        return "$cleaned$ext"
    }

    fun copyUriToTempFile(context: Context, uri: Uri): PendingUploadFile? {
        return try {
            var name = "file_${System.currentTimeMillis()}"
            var size = 0L
            context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) cursor.getString(nameIdx)?.let { if (it.isNotBlank()) name = it }
                    if (sizeIdx >= 0) size = cursor.getLong(sizeIdx)
                }
            }
            val mime = context.contentResolver.getType(uri) ?: mimeFromName(name)
            if (!name.contains('.')) {
                val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
                if (!ext.isNullOrBlank()) name = "$name.$ext"
            }
            val safe = name.replace(Regex("[\\\\/:*?\"<>|]+"), "_")
            val cacheDir = File(context.cacheDir, "share_inbox").apply { mkdirs() }
            val out = File(cacheDir, "${System.currentTimeMillis()}_$safe")
            context.contentResolver.openInputStream(uri)?.use { input ->
                FileOutputStream(out).use { output -> input.copyTo(output) }
            } ?: return null
            PendingUploadFile(out, name, mime, out.length().coerceAtLeast(size))
        } catch (e: Exception) {
            null
        }
    }
}
