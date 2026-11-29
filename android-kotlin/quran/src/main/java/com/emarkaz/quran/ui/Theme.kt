package com.emarkaz.quran.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import com.emarkaz.quran.data.AppLang

// A calm "paper" palette; the mushaf pages themselves stay white.
private val Light = lightColorScheme(
    primary = Color(0xFF0F4C5C),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD3E7EC),
    onPrimaryContainer = Color(0xFF06313B),
    secondary = Color(0xFF1B7F5A),
    onSecondary = Color.White,
    background = Color(0xFFFBF7EE),
    onBackground = Color(0xFF15262B),
    surface = Color(0xFFFFFDF8),
    onSurface = Color(0xFF15262B),
    surfaceVariant = Color(0xFFEFE9DC),
    onSurfaceVariant = Color(0xFF5C7077),
    outline = Color(0xFFE3DDD0)
)

private val Dark = darkColorScheme(
    primary = Color(0xFF8ED0DE),
    onPrimary = Color(0xFF04252D),
    primaryContainer = Color(0xFF0F4C5C),
    onPrimaryContainer = Color(0xFFD3E7EC),
    secondary = Color(0xFF7FD3AC),
    onSecondary = Color(0xFF04281A),
    background = Color(0xFF0E1418),
    onBackground = Color(0xFFE6EDEF),
    surface = Color(0xFF141C21),
    onSurface = Color(0xFFE6EDEF),
    surfaceVariant = Color(0xFF1D272D),
    onSurfaceVariant = Color(0xFFA9BCC2),
    outline = Color(0xFF2A363C)
)

@Composable
fun QuranTheme(
    lang: AppLang = AppLang.ENGLISH,
    onPickLanguage: (AppLang) -> Unit = {},
    content: @Composable () -> Unit
) {
    // Arabic and Urdu read right-to-left; English, Roman Urdu, Hindi and Bangla
    // stay left-to-right. The choice also drives the strings and the layout.
    CompositionLocalProvider(
        LocalAppLang provides lang,
        LocalStrings provides stringsFor(lang),
        LocalExtra provides extraFor(lang),
        LocalSetLanguage provides onPickLanguage,
        LocalLayoutDirection provides if (lang.rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
    ) {
        MaterialTheme(
            colorScheme = if (isSystemInDarkTheme()) Dark else Light,
            typography = Typography(),
            content = content
        )
    }
}
