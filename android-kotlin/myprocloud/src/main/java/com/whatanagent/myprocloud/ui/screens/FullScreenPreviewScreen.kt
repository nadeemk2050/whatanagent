package com.whatanagent.myprocloud.ui.screens

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Upload
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import coil.compose.AsyncImage
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import com.whatanagent.myprocloud.util.FileHelpers
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Full-page bleeding preview/review viewer for images (pinch-to-zoom),
 * videos (native VideoView), PDFs (native PdfRenderer multi-page),
 * text/code/csv documents, and Office docs (Open With / Share).
 */
@Composable
fun FullScreenPreviewScreen(
    name: String,
    mime: String,
    size: Long,
    localFile: File? = null,
    remoteUrl: String? = null,
    subtitle: String = "",
    onClose: () -> Unit,
    onUpload: (() -> Unit)? = null,
    onDelete: (() -> Unit)? = null
) {
    val context = LocalContext.current
    val p = LocalMpcPalette.current
    val lowerMime = mime.lowercase()
    val lowerName = name.lowercase()

    val isImage = lowerMime.startsWith("image/") ||
        Regex("\\.(png|jpe?g|webp|gif|bmp|heic)$").containsMatchIn(lowerName)
    val isVideo = lowerMime.startsWith("video/") ||
        Regex("\\.(mp4|mov|mkv|avi|webm|3gp)$").containsMatchIn(lowerName)
    val isPdf = lowerMime.contains("pdf") || lowerName.endsWith(".pdf")
    val isText = lowerMime.startsWith("text/") ||
        Regex("\\.(txt|csv|json|md|log|xml|html|ini|yaml|yml)$").containsMatchIn(lowerName)

    fun openExternally() {
        try {
            val uri = if (localFile != null && localFile.exists()) {
                FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", localFile)
            } else if (!remoteUrl.isNullOrBlank()) {
                Uri.parse(remoteUrl)
            } else return
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime.ifBlank { "*/*" })
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(intent, "Open with"))
        } catch (_: Exception) {
        }
    }

    fun shareFile() {
        try {
            val intent = if (localFile != null && localFile.exists()) {
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", localFile)
                Intent(Intent.ACTION_SEND).apply {
                    type = mime.ifBlank { "*/*" }
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            } else if (!remoteUrl.isNullOrBlank()) {
                Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, remoteUrl)
                }
            } else return
            context.startActivity(Intent.createChooser(intent, "Share $name"))
        } catch (_: Exception) {
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0C0C0E))
    ) {
        // Content — full-bleed edge-to-edge
        when {
            isImage -> {
                var scale by remember { mutableStateOf(1f) }
                var offsetX by remember { mutableStateOf(0f) }
                var offsetY by remember { mutableStateOf(0f) }
                val model: Any? = localFile ?: remoteUrl

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(Unit) {
                            detectTapGestures(
                                onDoubleTap = {
                                    if (scale > 1.2f) {
                                        scale = 1f
                                        offsetX = 0f
                                        offsetY = 0f
                                    } else {
                                        scale = 2.5f
                                    }
                                }
                            )
                        }
                        .pointerInput(Unit) {
                            detectTransformGestures { _, pan, zoom, _ ->
                                val nextScale = (scale * zoom).coerceIn(1f, 5f)
                                scale = nextScale
                                if (nextScale > 1f) {
                                    offsetX += pan.x
                                    offsetY += pan.y
                                } else {
                                    offsetX = 0f
                                    offsetY = 0f
                                }
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    AsyncImage(
                        model = model,
                        contentDescription = name,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer(
                                scaleX = scale,
                                scaleY = scale,
                                translationX = offsetX,
                                translationY = offsetY
                            )
                    )
                }
            }

            isVideo -> {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(top = 60.dp, bottom = 72.dp),
                    contentAlignment = Alignment.Center
                ) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                val mc = MediaController(ctx)
                                mc.setAnchorView(this)
                                setMediaController(mc)
                                val uri = if (localFile != null && localFile.exists()) {
                                    Uri.fromFile(localFile)
                                } else {
                                    Uri.parse(remoteUrl ?: "")
                                }
                                setVideoURI(uri)
                                setOnPreparedListener { mp ->
                                    mp.isLooping = false
                                    start()
                                }
                            }
                        }
                    )
                }
            }

            isPdf && localFile != null && localFile.exists() -> {
                PdfFullBleedViewer(file = localFile)
            }

            isText && localFile != null && localFile.exists() -> {
                var textContent by remember(localFile) { mutableStateOf("Loading...") }
                LaunchedEffect(localFile) {
                    textContent = withContext(Dispatchers.IO) {
                        try {
                            val bytes = localFile.inputStream().use { it.readNBytes(65536) }
                            val raw = String(bytes, Charsets.UTF_8)
                            if (localFile.length() > 65536) "$raw\n\n... (truncated — tap Open With to view full file)" else raw
                        } catch (e: Exception) {
                            "Could not read file: ${e.message}"
                        }
                    }
                }
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(p.bg)
                        .padding(top = 64.dp, bottom = 72.dp, start = 14.dp, end = 14.dp)
                        .verticalScroll(rememberScrollState())
                ) {
                    Text(
                        text = textContent,
                        color = p.text,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        lineHeight = 18.sp
                    )
                }
            }

            else -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(p.bg)
                        .padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Text(FileHelpers.emojiForMime(mime, false), fontSize = 68.sp)
                    Spacer(Modifier.height(14.dp))
                    Text(name, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = p.text)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "${FileHelpers.formatBytes(size)} · ${mime.ifBlank { "Document" }}",
                        fontSize = 13.sp,
                        color = p.muted
                    )
                    Spacer(Modifier.height(20.dp))
                    Button(
                        onClick = { openExternally() },
                        colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn)
                    ) {
                        Icon(Icons.Default.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(if (isPdf) "Open PDF" else "Open Document")
                    }
                }
            }
        }

        // Translucent Top Overlay Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .background(Color.Black.copy(alpha = 0.62f))
                .padding(horizontal = 6.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onClose) {
                Icon(Icons.Default.ArrowBack, contentDescription = "Close", tint = Color.White)
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    name,
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    listOfNotNull(FileHelpers.formatBytes(size), subtitle.takeIf { it.isNotBlank() }).joinToString(" · "),
                    color = Color.White.copy(alpha = 0.78f),
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            IconButton(onClick = { shareFile() }) {
                Icon(Icons.Default.Share, contentDescription = "Share", tint = Color.White)
            }
            IconButton(onClick = { openExternally() }) {
                Icon(Icons.Default.OpenInNew, contentDescription = "Open With", tint = Color.White)
            }
        }

        // Bottom Action Bar (when Upload or Delete provided)
        if (onUpload != null || onDelete != null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.BottomCenter)
                    .background(Color.Black.copy(alpha = 0.72f))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (onUpload != null) {
                    Button(
                        onClick = onUpload,
                        colors = ButtonDefaults.buttonColors(containerColor = p.green),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Default.Upload, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Upload to ProDrive", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                }
                if (onDelete != null) {
                    Button(
                        onClick = onDelete,
                        colors = ButtonDefaults.buttonColors(containerColor = p.red),
                        modifier = if (onUpload == null) Modifier.weight(1f) else Modifier
                    ) {
                        Icon(Icons.Default.Delete, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Delete", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
private fun PdfFullBleedViewer(file: File) {
    var pages by remember(file) { mutableStateOf<List<Bitmap>>(emptyList()) }
    var loading by remember(file) { mutableStateOf(true) }
    var errorMsg by remember(file) { mutableStateOf("") }

    LaunchedEffect(file) {
        loading = true
        errorMsg = ""
        val rendered = withContext(Dispatchers.IO) {
            val out = mutableListOf<Bitmap>()
            var pfd: ParcelFileDescriptor? = null
            var renderer: PdfRenderer? = null
            try {
                pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
                renderer = PdfRenderer(pfd)
                val maxPages = renderer.pageCount.coerceAtMost(30)
                for (i in 0 until maxPages) {
                    renderer.openPage(i).use { page ->
                        val targetW = 1080
                        val targetH = ((page.height.toFloat() / page.width.toFloat().coerceAtLeast(1f)) * targetW).toInt()
                            .coerceIn(200, 2400)
                        val bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
                        bmp.eraseColor(android.graphics.Color.WHITE)
                        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        out.add(bmp)
                    }
                }
            } catch (e: Exception) {
                errorMsg = e.message ?: "Failed to render PDF"
            } finally {
                try { renderer?.close() } catch (_: Exception) {}
                try { pfd?.close() } catch (_: Exception) {}
            }
            out
        }
        pages = rendered
        loading = false
    }

    if (loading) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = Color.White)
        }
    } else if (errorMsg.isNotBlank() || pages.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Text(errorMsg.ifBlank { "PDF has no readable pages." }, color = Color.White, fontSize = 14.sp)
        }
    } else {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF1F1F23)),
            contentPadding = PaddingValues(top = 64.dp, bottom = 78.dp, start = 8.dp, end = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            itemsIndexed(pages) { idx, bmp ->
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = "Page ${idx + 1}",
                        contentScale = ContentScale.FillWidth,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color.White)
                    )
                    Text(
                        "Page ${idx + 1} / ${pages.size}",
                        color = Color.White.copy(alpha = 0.7f),
                        fontSize = 11.sp,
                        modifier = Modifier.padding(top = 4.dp)
                    )
                }
            }
        }
    }
}
