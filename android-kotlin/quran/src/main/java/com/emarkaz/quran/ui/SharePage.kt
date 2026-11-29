package com.emarkaz.quran.ui

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream

/**
 * Renders the current page into a single JPEG with a caption strip, then opens the
 * system share sheet. WhatsApp receives it as a normal photo.
 */
fun sharePageImage(context: Context, page: Bitmap, caption: String) {
    val width = 1080
    val pageHeight = (page.height.toFloat() / page.width * width).toInt()
    val bar = 110
    val out = Bitmap.createBitmap(width, pageHeight + bar, Bitmap.Config.ARGB_8888)

    val canvas = Canvas(out)
    canvas.drawColor(Color.WHITE)
    canvas.drawBitmap(page, null, Rect(0, 0, width, pageHeight), Paint(Paint.FILTER_BITMAP_FLAG))

    canvas.drawRect(
        0f,
        pageHeight.toFloat(),
        width.toFloat(),
        (pageHeight + bar).toFloat(),
        Paint().apply { color = Color.rgb(251, 247, 238) }
    )
    canvas.drawText(
        caption,
        40f,
        pageHeight + bar * 0.68f,
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(15, 76, 92)
            textSize = 42f
        }
    )

    val dir = File(context.cacheDir, "share").apply { mkdirs() }
    val file = File(dir, "quran-page.jpg")
    FileOutputStream(file).use { out.compress(Bitmap.CompressFormat.JPEG, 88, it) }

    val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "image/jpeg"
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(send, null))
}
