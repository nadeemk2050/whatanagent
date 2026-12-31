package com.whatanagent.myprocloud.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

data class MpcPalette(
    val bg: Color,
    val panel: Color,
    val panel2: Color,
    val surface: Color,
    val border: Color,
    val borderHi: Color,
    val text: Color,
    val muted: Color,
    val accent: Color,
    val accentBtn: Color,
    val green: Color,
    val amber: Color,
    val red: Color,
    val isRoshan: Boolean
)

val RoshanPalette = MpcPalette(
    bg = Color(0xFFF6EFE0),
    panel = Color(0xFFFFFDF7),
    panel2 = Color(0xFFF1E5CA),
    surface = Color(0xFFFBF5E6),
    border = Color(0xFFE3D2AE),
    borderHi = Color(0xFFCDB177),
    text = Color(0xFF2C2110),
    muted = Color(0xFF76613E),
    accent = Color(0xFF9A6910),
    accentBtn = Color(0xFFB8841C),
    green = Color(0xFF0F766E),
    amber = Color(0xFFB45309),
    red = Color(0xFFB91C1C),
    isRoshan = true
)

val DarkPalette = MpcPalette(
    bg = Color(0xFF0B1120),
    panel = Color(0xFF0F172A),
    panel2 = Color(0xFF131C31),
    surface = Color(0xFF0A1020),
    border = Color(0xFF1E293B),
    borderHi = Color(0xFF334155),
    text = Color(0xFFE2E8F0),
    muted = Color(0xFF94A3B8),
    accent = Color(0xFF38BDF8),
    accentBtn = Color(0xFF2563EB),
    green = Color(0xFF10B981),
    amber = Color(0xFFF59E0B),
    red = Color(0xFFEF4444),
    isRoshan = false
)

val LocalMpcPalette = staticCompositionLocalOf { RoshanPalette }

@Composable
fun MyProCloudTheme(isRoshan: Boolean = true, content: @Composable () -> Unit) {
    val palette = if (isRoshan) RoshanPalette else DarkPalette
    val colorScheme = if (isRoshan) {
        lightColorScheme(
            primary = palette.accentBtn,
            secondary = palette.green,
            background = palette.bg,
            surface = palette.panel,
            surfaceVariant = palette.panel2,
            onPrimary = Color.White,
            onSecondary = Color.White,
            onBackground = palette.text,
            onSurface = palette.text,
            onSurfaceVariant = palette.muted,
            error = palette.red,
            outline = palette.borderHi
        )
    } else {
        darkColorScheme(
            primary = palette.accentBtn,
            secondary = palette.green,
            background = palette.bg,
            surface = palette.panel,
            surfaceVariant = palette.panel2,
            onPrimary = Color.White,
            onSecondary = Color.White,
            onBackground = palette.text,
            onSurface = palette.text,
            onSurfaceVariant = palette.muted,
            error = palette.red,
            outline = palette.borderHi
        )
    }

    CompositionLocalProvider(LocalMpcPalette provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            content = content
        )
    }
}
