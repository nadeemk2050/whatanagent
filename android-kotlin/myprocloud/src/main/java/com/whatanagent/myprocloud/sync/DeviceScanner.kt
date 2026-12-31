package com.whatanagent.myprocloud.sync

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Environment
import com.whatanagent.myprocloud.data.LocalDeviceFile
import com.whatanagent.myprocloud.util.FileHelpers
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream

object DeviceScanner {

    private val whatsappRegex = Regex(
        "(^|/)(whatsapp|com\\.whatsapp|com\\.whatsapp\\.w4b|android/data|android/obb|\\.thumbnails|\\.cache|\\.trash)(/|$)",
        RegexOption.IGNORE_CASE
    )

    private val skipFileNames = setOf("desktop.ini", "thumbs.db", ".nomedia", ".ds_store")

    suspend fun scanAllDeviceFiles(skipWhatsApp: Boolean = true, maxFiles: Int = 4000): List<LocalDeviceFile> =
        withContext(Dispatchers.IO) {
            val root = Environment.getExternalStorageDirectory()
            val results = mutableListOf<LocalDeviceFile>()
            if (!root.exists() || !root.canRead()) return@withContext results

            val rootPath = root.absolutePath.trimEnd('/')
            val stack = ArrayDeque<File>()
            stack.add(root)

            while (stack.isNotEmpty() && results.size < maxFiles) {
                val dir = stack.removeLast()
                val children = dir.listFiles() ?: continue
                for (child in children) {
                    val name = child.name
                    if (name.startsWith(".") || name.endsWith(".thumb.jpg") || name.endsWith(".myprocloud") || name.endsWith(".part")) {
                        continue
                    }
                    val rel = child.absolutePath.removePrefix(rootPath).trimStart('/').replace('\\', '/')
                    if (skipWhatsApp && whatsappRegex.containsMatchIn(rel)) {
                        continue
                    }
                    if (child.isDirectory) {
                        stack.add(child)
                    } else if (child.isFile && child.length() > 0 && name.lowercase() !in skipFileNames) {
                        val folder = rel.substringBeforeLast('/', "Root Storage")
                        val mime = FileHelpers.mimeFromName(name)
                        results.add(
                            LocalDeviceFile(
                                id = "dev_${rel.hashCode()}_${child.length()}",
                                name = name,
                                folder = folder,
                                relPath = rel,
                                size = child.length(),
                                mime = mime,
                                category = FileHelpers.fileCategory(name, mime),
                                file = child
                            )
                        )
                        if (results.size >= maxFiles) break
                    }
                }
            }
            results
        }

    /**
     * Save a lightweight JPEG thumbnail (~260px) inside the same folder (for images)
     * before safely deleting the verified original file.
     */
    fun saveThumbnailAndDeleteOriginal(item: LocalDeviceFile): Boolean {
        if (item.mime.startsWith("image/")) {
            try {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(item.file.absolutePath, bounds)
                var sample = 1
                while (bounds.outWidth / sample > 520 || bounds.outHeight / sample > 520) {
                    sample *= 2
                }
                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                val bmp = BitmapFactory.decodeFile(item.file.absolutePath, opts)
                if (bmp != null) {
                    val maxSide = 260f
                    val scale = (maxSide / maxOf(bmp.width, bmp.height)).coerceAtMost(1f)
                    val tw = (bmp.width * scale).toInt().coerceAtLeast(1)
                    val th = (bmp.height * scale).toInt().coerceAtLeast(1)
                    val scaled = Bitmap.createScaledBitmap(bmp, tw, th, true)
                    val thumbFile = File(item.file.parentFile, "${item.name}.thumb.jpg")
                    FileOutputStream(thumbFile).use { out ->
                        scaled.compress(Bitmap.CompressFormat.JPEG, 70, out)
                    }
                    if (scaled != bmp) scaled.recycle()
                    bmp.recycle()
                }
            } catch (_: Exception) {
                // Keep going — original is already safely verified on Google Drive.
            }
        }
        return try {
            item.file.delete()
        } catch (_: Exception) {
            false
        }
    }
}
