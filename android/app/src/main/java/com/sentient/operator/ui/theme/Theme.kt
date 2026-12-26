package com.sentient.operator.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * LOCKED Sentient Companion — Dark Aurora (2026-12-26).
 * Deep navy #070B1A, glass navy surfaces, violet → cyan accents.
 * See docs/superpowers/specs/2026-12-26-sentient-companion-ui-design-lock.md
 */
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

@Composable
fun SentientTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = AuroraColors,
        content = content
    )
}
