package com.whatanagent.myprocloud.ui.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddAPhoto
import androidx.compose.material.icons.filled.AddPhotoAlternate
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Crop
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.RotateRight
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.whatanagent.myprocloud.data.PendingUploadFile
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

enum class ScanFilter(val label: String) {
    ORIGINAL("Original"),
    MAGIC("Magic Color"),
    BW("B&W Scan"),
    GRAY("Grayscale"),
    LIGHTEN("Lighten")
}

data class ScannedPage(
    val sourceFile: File,
    val rotationDeg: Int = 0,
    val filter: ScanFilter = ScanFilter.MAGIC,
    val brightness: Float = 0f,    // -60..80
    val contrast: Float = 1.0f,    // 0.7..2.0
    val cropLeft: Float = 0f,      // 0..0.35
    val cropRight: Float = 0f,
    val cropTop: Float = 0f,
    val cropBottom: Float = 0f
)

@Composable
fun ScannerScreen(
    pages: List<ScannedPage>,
    onUpdatePage: (Int, ScannedPage) -> Unit,
    onRemovePage: (Int) -> Unit,
    onAddFromCamera: () -> Unit,
    onAddFromGallery: () -> Unit,
    onCancel: () -> Unit,
    onFinished: (List<PendingUploadFile>) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val p = LocalMpcPalette.current

    var activeIdx by remember(pages.size) { mutableStateOf((pages.size - 1).coerceAtLeast(0)) }
    if (activeIdx >= pages.size) activeIdx = (pages.size - 1).coerceAtLeast(0)
    val current = pages.getOrNull(activeIdx)

    var showCropPanel by remember { mutableStateOf(false) }
    var showTunePanel by remember { mutableStateOf(false) }
    var savingText by remember { mutableStateOf("") }

    var previewBitmap by remember { mutableStateOf<Bitmap?>(null) }

    LaunchedEffect(current) {
        if (current == null) {
            previewBitmap = null
            return@LaunchedEffect
        }
        previewBitmap = withContext(Dispatchers.IO) {
            renderProcessedBitmap(current, maxEdge = 1100)
        }
    }

    fun exportAsPdf() {
        if (pages.isEmpty() || savingText.isNotBlank()) return
        scope.launch {
            savingText = "Creating PDF (${pages.size} page${if (pages.size > 1) "s" else ""})..."
            val result = withContext(Dispatchers.IO) {
                try {
                    val outDir = File(context.cacheDir, "scans").apply { mkdirs() }
                    val ts = SimpleDateFormat("yyyy-MM-dd_HHmmss", Locale.US).format(Date())
                    val outFile = File(outDir, "Scan_$ts.pdf")
                    val doc = PdfDocument()
                    pages.forEachIndexed { idx, pg ->
                        val bmp = renderProcessedBitmap(pg, maxEdge = 1800) ?: return@forEachIndexed
                        val pageW = 1240
                        val pageH = ((bmp.height.toFloat() / bmp.width.toFloat().coerceAtLeast(1f)) * pageW)
                            .toInt().coerceIn(400, 2200)
                        val info = PdfDocument.PageInfo.Builder(pageW, pageH, idx + 1).create()
                        val page = doc.startPage(info)
                        val scaled = Bitmap.createScaledBitmap(bmp, pageW, pageH, true)
                        page.canvas.drawColor(android.graphics.Color.WHITE)
                        page.canvas.drawBitmap(scaled, 0f, 0f, null)
                        doc.finishPage(page)
                        if (scaled != bmp) scaled.recycle()
                        bmp.recycle()
                    }
                    FileOutputStream(outFile).use { doc.writeTo(it) }
                    doc.close()
                    PendingUploadFile(outFile, outFile.name, "application/pdf", outFile.length())
                } catch (_: Exception) {
                    null
                }
            }
            savingText = ""
            if (result != null) onFinished(listOf(result))
        }
    }

    fun exportAsImages() {
        if (pages.isEmpty() || savingText.isNotBlank()) return
        scope.launch {
            savingText = "Enhancing ${pages.size} image(s)..."
            val results = withContext(Dispatchers.IO) {
                val outDir = File(context.cacheDir, "scans").apply { mkdirs() }
                val ts = SimpleDateFormat("yyyy-MM-dd_HHmmss", Locale.US).format(Date())
                pages.mapIndexedNotNull { idx, pg ->
                    try {
                        val bmp = renderProcessedBitmap(pg, maxEdge = 2000) ?: return@mapIndexedNotNull null
                        val suffix = if (pages.size > 1) "_p${idx + 1}" else ""
                        val outFile = File(outDir, "Scan_${ts}${suffix}.jpg")
                        FileOutputStream(outFile).use { fos ->
                            bmp.compress(Bitmap.CompressFormat.JPEG, 88, fos)
                        }
                        bmp.recycle()
                        PendingUploadFile(outFile, outFile.name, "image/jpeg", outFile.length())
                    } catch (_: Exception) {
                        null
                    }
                }
            }
            savingText = ""
            if (results.isNotEmpty()) onFinished(results)
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = Color(0xFF101014)) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Top Bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF18181D))
                    .padding(horizontal = 6.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onCancel) {
                    Icon(Icons.Default.ArrowBack, contentDescription = "Close", tint = Color.White)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text("📷 ProCam Scanner", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    Text(
                        "${pages.size} page${if (pages.size == 1) "" else "s"} · Crop · Enhance · PDF",
                        fontSize = 11.sp,
                        color = Color.White.copy(alpha = 0.7f)
                    )
                }
                if (current != null) {
                    IconButton(onClick = {
                        onUpdatePage(activeIdx, current.copy(rotationDeg = (current.rotationDeg + 90) % 360))
                    }) {
                        Icon(Icons.Default.RotateRight, contentDescription = "Rotate 90°", tint = Color.White)
                    }
                    IconButton(onClick = {
                        showCropPanel = !showCropPanel
                        if (showCropPanel) showTunePanel = false
                    }) {
                        Icon(
                            Icons.Default.Crop,
                            contentDescription = "Crop",
                            tint = if (showCropPanel) Color(0xFFF5B73B) else Color.White
                        )
                    }
                    IconButton(onClick = {
                        showTunePanel = !showTunePanel
                        if (showTunePanel) showCropPanel = false
                    }) {
                        Icon(
                            Icons.Default.Tune,
                            contentDescription = "Adjust",
                            tint = if (showTunePanel) Color(0xFFF5B73B) else Color.White
                        )
                    }
                    IconButton(onClick = { onRemovePage(activeIdx) }) {
                        Icon(Icons.Default.Delete, contentDescription = "Delete page", tint = Color(0xFFEF4444))
                    }
                }
            }

            // Live Full-Bleed Preview Canvas
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .background(Color(0xFF0A0A0D)),
                contentAlignment = Alignment.Center
            ) {
                if (savingText.isNotBlank()) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        CircularProgressIndicator(color = Color(0xFFF5B73B))
                        Spacer(Modifier.height(10.dp))
                        Text(savingText, color = Color.White, fontSize = 13.sp)
                    }
                } else if (previewBitmap != null) {
                    Image(
                        bitmap = previewBitmap!!.asImageBitmap(),
                        contentDescription = "Scanned page ${activeIdx + 1}",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(8.dp)
                    )
                } else {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                        Text("📷", fontSize = 56.sp)
                        Spacer(Modifier.height(10.dp))
                        Text("Capture a document, receipt, or photo", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.height(16.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Button(
                                onClick = onAddFromCamera,
                                colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn)
                            ) {
                                Icon(Icons.Default.AddAPhoto, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Scan Camera")
                            }
                            OutlinedButton(onClick = onAddFromGallery) {
                                Icon(Icons.Default.AddPhotoAlternate, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Import", color = Color.White)
                            }
                        }
                    }
                }
            }

            // Optional Crop Controls
            if (showCropPanel && current != null) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF1A1A22))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(
                            "Full" to listOf(0f, 0f, 0f, 0f),
                            "Trim 6%" to listOf(0.06f, 0.06f, 0.06f, 0.06f),
                            "Trim 12%" to listOf(0.12f, 0.12f, 0.12f, 0.12f),
                            "Doc Focus" to listOf(0.08f, 0.08f, 0.14f, 0.14f)
                        ).forEach { (label, v) ->
                            FilterChip(
                                selected = false,
                                onClick = {
                                    onUpdatePage(
                                        activeIdx,
                                        current.copy(cropLeft = v[0], cropRight = v[1], cropTop = v[2], cropBottom = v[3])
                                    )
                                },
                                label = { Text(label, fontSize = 11.sp, color = Color.White) }
                            )
                        }
                    }
                    CropSliderRow("Top", current.cropTop) { onUpdatePage(activeIdx, current.copy(cropTop = it)) }
                    CropSliderRow("Bottom", current.cropBottom) { onUpdatePage(activeIdx, current.copy(cropBottom = it)) }
                    CropSliderRow("Left", current.cropLeft) { onUpdatePage(activeIdx, current.copy(cropLeft = it)) }
                    CropSliderRow("Right", current.cropRight) { onUpdatePage(activeIdx, current.copy(cropRight = it)) }
                }
            }

            // Optional Brightness / Contrast Sliders
            if (showTunePanel && current != null) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF1A1A22))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Bright", color = Color.White, fontSize = 11.sp, modifier = Modifier.width(56.dp))
                        Slider(
                            value = current.brightness,
                            onValueChange = { onUpdatePage(activeIdx, current.copy(brightness = it)) },
                            valueRange = -50f..70f,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Contrast", color = Color.White, fontSize = 11.sp, modifier = Modifier.width(56.dp))
                        Slider(
                            value = current.contrast,
                            onValueChange = { onUpdatePage(activeIdx, current.copy(contrast = it)) },
                            valueRange = 0.7f..2.0f,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }

            // Enhance Filter Bar
            if (current != null) {
                LazyRow(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF16161B))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    itemsIndexed(ScanFilter.values()) { _, f ->
                        FilterChip(
                            selected = current.filter == f,
                            onClick = { onUpdatePage(activeIdx, current.copy(filter = f)) },
                            label = { Text(f.label, fontSize = 11.sp) }
                        )
                    }
                }
            }

            // Multi-Page Strip with "+ Add Page" button
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF141418))
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                LazyRow(
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    itemsIndexed(pages) { idx, pg ->
                        Box(
                            modifier = Modifier
                                .size(48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF27272E))
                                .border(
                                    width = if (idx == activeIdx) 2.dp else 1.dp,
                                    color = if (idx == activeIdx) Color(0xFFF5B73B) else Color(0xFF3F3F4A),
                                    shape = RoundedCornerShape(8.dp)
                                )
                                .clickable { activeIdx = idx },
                            contentAlignment = Alignment.Center
                        ) {
                            Text("P${idx + 1}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                    item {
                        Box(
                            modifier = Modifier
                                .size(48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF2D2512))
                                .border(1.dp, Color(0xFFF5B73B), RoundedCornerShape(8.dp))
                                .clickable { onAddFromCamera() },
                            contentAlignment = Alignment.Center
                        ) {
                            Text("+ ", color = Color(0xFFF5B73B), fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                    item {
                        IconButton(onClick = onAddFromGallery) {
                            Icon(Icons.Default.AddPhotoAlternate, contentDescription = "Add from Gallery", tint = Color.White)
                        }
                    }
                }
            }

            // Bottom Save Actions (PDF or Image)
            if (pages.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF18181D))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Button(
                        onClick = { exportAsPdf() },
                        enabled = savingText.isBlank(),
                        colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn),
                        modifier = Modifier.weight(1.25f)
                    ) {
                        Icon(Icons.Default.PictureAsPdf, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Save PDF (${pages.size})", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    Button(
                        onClick = { exportAsImages() },
                        enabled = savingText.isBlank(),
                        colors = ButtonDefaults.buttonColors(containerColor = p.green),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Default.Save, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (pages.size > 1) "Save JPGs" else "Save JPG", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
private fun CropSliderRow(label: String, value: Float, onChange: (Float) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Color.White.copy(alpha = 0.85f), fontSize = 11.sp, modifier = Modifier.width(52.dp))
        Slider(
            value = value,
            onValueChange = onChange,
            valueRange = 0f..0.32f,
            modifier = Modifier.weight(1f).height(26.dp)
        )
        Text("${(value * 100).toInt()}%", color = Color.White.copy(alpha = 0.7f), fontSize = 10.sp, modifier = Modifier.width(34.dp))
    }
}

private fun renderProcessedBitmap(page: ScannedPage, maxEdge: Int): Bitmap? {
    if (!page.sourceFile.exists()) return null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(page.sourceFile.absolutePath, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxEdge * 1.4f) sample *= 2

    val decoded = BitmapFactory.decodeFile(
        page.sourceFile.absolutePath,
        BitmapFactory.Options().apply { inSampleSize = sample }
    ) ?: return null

    // 1. Rotate
    val rotated = if (page.rotationDeg != 0) {
        val m = Matrix().apply { postRotate(page.rotationDeg.toFloat()) }
        val r = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, m, true)
        if (r != decoded) decoded.recycle()
        r
    } else decoded

    // 2. Crop
    val x = (rotated.width * page.cropLeft).toInt().coerceIn(0, rotated.width - 2)
    val y = (rotated.height * page.cropTop).toInt().coerceIn(0, rotated.height - 2)
    val w = (rotated.width * (1f - page.cropLeft - page.cropRight)).toInt().coerceIn(2, rotated.width - x)
    val h = (rotated.height * (1f - page.cropTop - page.cropBottom)).toInt().coerceIn(2, rotated.height - y)
    val cropped = if (x > 0 || y > 0 || w < rotated.width || h < rotated.height) {
        val c = Bitmap.createBitmap(rotated, x, y, w, h)
        if (c != rotated) rotated.recycle()
        c
    } else rotated

    // 3. Apply Filter + Brightness + Contrast ColorMatrix
    val out = Bitmap.createBitmap(cropped.width, cropped.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val cm = ColorMatrix()

    when (page.filter) {
        ScanFilter.ORIGINAL -> {
            // Neutral
        }
        ScanFilter.MAGIC -> {
            cm.setSaturation(1.25f)
            val c = 1.32f
            val b = 18f
            cm.postConcat(
                ColorMatrix(
                    floatArrayOf(
                        c, 0f, 0f, 0f, b,
                        0f, c, 0f, 0f, b,
                        0f, 0f, c, 0f, b,
                        0f, 0f, 0f, 1f, 0f
                    )
                )
            )
        }
        ScanFilter.GRAY -> {
            cm.setSaturation(0f)
            val c = 1.15f
            val b = 10f
            cm.postConcat(
                ColorMatrix(
                    floatArrayOf(
                        c, 0f, 0f, 0f, b,
                        0f, c, 0f, 0f, b,
                        0f, 0f, c, 0f, b,
                        0f, 0f, 0f, 1f, 0f
                    )
                )
            )
        }
        ScanFilter.BW -> {
            cm.setSaturation(0f)
            val c = 2.6f
            val b = -220f
            cm.postConcat(
                ColorMatrix(
                    floatArrayOf(
                        c, 0f, 0f, 0f, b,
                        0f, c, 0f, 0f, b,
                        0f, 0f, c, 0f, b,
                        0f, 0f, 0f, 1f, 0f
                    )
                )
            )
        }
        ScanFilter.LIGHTEN -> {
            val c = 1.1f
            val b = 36f
            cm.set(
                floatArrayOf(
                    c, 0f, 0f, 0f, b,
                    0f, c, 0f, 0f, b,
                    0f, 0f, c, 0f, b,
                    0f, 0f, 0f, 1f, 0f
                )
            )
        }
    }

    // Apply user brightness & contrast fine-tuning
    if (page.brightness != 0f || page.contrast != 1.0f) {
        val c = page.contrast
        val b = page.brightness
        cm.postConcat(
            ColorMatrix(
                floatArrayOf(
                    c, 0f, 0f, 0f, b,
                    0f, c, 0f, 0f, b,
                    0f, 0f, c, 0f, b,
                    0f, 0f, 0f, 1f, 0f
                )
            )
        )
    }

    paint.colorFilter = ColorMatrixColorFilter(cm)
    canvas.drawBitmap(cropped, 0f, 0f, paint)
    cropped.recycle()
    return out
}
