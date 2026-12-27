package com.sentient.operator.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import com.sentient.operator.data.AppThemeId

/**
 * LOCKED Sentient Companion — Dark Aurora default (2026-12-26),
 * with dynamic runtime theme switching persisted per device.
 * See docs/superpowers/specs/2026-12-26-sentient-companion-ui-design-lock.md
 */

// Semantic warn tint: MaterialColorScheme has no amber slot, so it rides a local.
val LocalWarnColor = staticCompositionLocalOf { Color(0xFFE0A800) }
private val AuroraColors = darkColorScheme(
    primary = Color(0xFFA78BFA),
    onPrimary = Color(0xFF070B1A),
    primaryContainer = Color(0xFF4C3A96),
    onPrimaryContainer = Color(0xFFF4F6FF),
    secondary = Color(0xFF22D3EE),
    onSecondary = Color(0xFF070B1A),
    secondaryContainer = Color(0xFF114B5E),
    onSecondaryContainer = Color(0xFFE0FAFF),
    tertiary = Color(0xFF8B97C4),
    background = Color(0xFF070B1A),
    onBackground = Color(0xFFF4F6FF),
    surface = Color(0xFF101730),
    onSurface = Color(0xFFF4F6FF),
    surfaceVariant = Color(0xFF1B2444),
    onSurfaceVariant = Color(0xFF8B97C4),
    outline = Color(0xFF2A3358),
    outlineVariant = Color(0xFF232C4E),
    error = Color(0xFFFB7185),
    onError = Color(0xFF070B1A),
    errorContainer = Color(0xFF5C1D2E),
    onErrorContainer = Color(0xFFFFE4E9)
)

private val MidnightColors = darkColorScheme(
    primary = Color(0xFFF38020),
    onPrimary = Color(0xFF140A02),
    primaryContainer = Color(0xFF6B3308),
    onPrimaryContainer = Color(0xFFFFF3E8),
    secondary = Color(0xFF38BDF8),
    onSecondary = Color(0xFF04141F),
    secondaryContainer = Color(0xFF0C3B58),
    onSecondaryContainer = Color(0xFFE0F6FF),
    background = Color(0xFF0A0C10),
    onBackground = Color(0xFFF1F5F9),
    surface = Color(0xFF12161F),
    onSurface = Color(0xFFF1F5F9),
    surfaceVariant = Color(0xFF191E2A),
    onSurfaceVariant = Color(0xFF8492A6),
    outline = Color(0xFF2B3345),
    outlineVariant = Color(0xFF232A3A),
    error = Color(0xFFF87171)
)

private val DaylightColors = lightColorScheme(
    primary = Color(0xFF6D28D9),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFEDE9FE),
    onPrimaryContainer = Color(0xFF2E1065),
    secondary = Color(0xFF0891B2),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFCFFAFE),
    onSecondaryContainer = Color(0xFF083344),
    background = Color(0xFFFAFAFF),
    onBackground = Color(0xFF141730),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF141730),
    surfaceVariant = Color(0xFFEEF0F8),
    onSurfaceVariant = Color(0xFF4B5578),
    outline = Color(0xFFC7CDE0),
    error = Color(0xFFDC2626)
)

@Composable
fun SentientTheme(
    themeId: AppThemeId = AppThemeId.AURORA,
    content: @Composable () -> Unit
) {
    val colors = when (themeId) {
        AppThemeId.AURORA -> AuroraColors
        AppThemeId.MIDNIGHT -> MidnightColors
        AppThemeId.DAYLIGHT -> DaylightColors
    }
    val warn = when (themeId) {
        AppThemeId.DAYLIGHT -> Color(0xFFB45309) // amber-700, AA on white
        else -> Color(0xFFE0A800)
    }
    CompositionLocalProvider(LocalWarnColor provides warn) {
        MaterialTheme(colorScheme = colors, content = content)
    }
}
