package com.sentient.soul.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

enum class SentientSeed(val label: String) {
    OCEAN("Ocean Blue"),
    EMERALD("Emerald"),
    VIOLET("Violet")
}

private fun darkPalette(seed: SentientSeed) = when (seed) {
    SentientSeed.OCEAN -> darkColorScheme(
        primary = Color(0xFF80D4FF),
        onPrimary = Color(0xFF003549),
        primaryContainer = Color(0xFF004D67),
        onPrimaryContainer = Color(0xFFC5E7FF),
        secondary = Color(0xFFB6C9D8),
        onSecondary = Color(0xFF21333E),
        secondaryContainer = Color(0xFF374955),
        onSecondaryContainer = Color(0xFFD2E5F5),
        tertiary = Color(0xFF6EE7B7),
        onTertiary = Color(0xFF003828),
        tertiaryContainer = Color(0xFF00513B),
        onTertiaryContainer = Color(0xFFA7F3D0),
        error = Color(0xFFFFB4AB),
        onError = Color(0xFF690005),
        errorContainer = Color(0xFF93000A),
        onErrorContainer = Color(0xFFFFDAD6),
        background = Color(0xFF0F1419),
        onBackground = Color(0xFFE1E2E8),
        surface = Color(0xFF0F1419),
        onSurface = Color(0xFFE1E2E8),
        surfaceVariant = Color(0xFF1B2028),
        onSurfaceVariant = Color(0xFFC0C7D0),
        surfaceContainerLowest = Color(0xFF090D11),
        surfaceContainerLow = Color(0xFF171C22),
        surfaceContainer = Color(0xFF1B2028),
        surfaceContainerHigh = Color(0xFF252B34),
        surfaceContainerHighest = Color(0xFF303742),
        outline = Color(0xFF8A929A),
        outlineVariant = Color(0xFF404850)
    )
    SentientSeed.EMERALD -> darkColorScheme(
        primary = Color(0xFF5EEAD4),
        onPrimary = Color(0xFF003731),
        primaryContainer = Color(0xFF005048),
        onPrimaryContainer = Color(0xFF99F6E4),
        secondary = Color(0xFFB2CCC6),
        onSecondary = Color(0xFF1D3530),
        secondaryContainer = Color(0xFF334B46),
        onSecondaryContainer = Color(0xFFCDE8E1),
        tertiary = Color(0xFF80D4FF),
        onTertiary = Color(0xFF003549),
        tertiaryContainer = Color(0xFF004D67),
        onTertiaryContainer = Color(0xFFC5E7FF),
        error = Color(0xFFFFB4AB),
        onError = Color(0xFF690005),
        errorContainer = Color(0xFF93000A),
        onErrorContainer = Color(0xFFFFDAD6),
        background = Color(0xFF0F1419),
        onBackground = Color(0xFFE1E2E8),
        surface = Color(0xFF0F1419),
        onSurface = Color(0xFFE1E2E8),
        surfaceVariant = Color(0xFF1B2028),
        onSurfaceVariant = Color(0xFFC0C7D0),
        surfaceContainerLowest = Color(0xFF090D11),
        surfaceContainerLow = Color(0xFF171C22),
        surfaceContainer = Color(0xFF1B2028),
        surfaceContainerHigh = Color(0xFF252B34),
        surfaceContainerHighest = Color(0xFF303742),
        outline = Color(0xFF8A929A),
        outlineVariant = Color(0xFF404850)
    )
    SentientSeed.VIOLET -> darkColorScheme(
        primary = Color(0xFFC4B5FD),
        onPrimary = Color(0xFF2E1065),
        primaryContainer = Color(0xFF4C1D95),
        onPrimaryContainer = Color(0xFFEDE9FE),
        secondary = Color(0xFFC9C3DC),
        onSecondary = Color(0xFF312E41),
        secondaryContainer = Color(0xFF474459),
        onSecondaryContainer = Color(0xFFE5DFF9),
        tertiary = Color(0xFF6EE7B7),
        onTertiary = Color(0xFF003828),
        tertiaryContainer = Color(0xFF00513B),
        onTertiaryContainer = Color(0xFFA7F3D0),
        error = Color(0xFFFFB4AB),
        onError = Color(0xFF690005),
        errorContainer = Color(0xFF93000A),
        onErrorContainer = Color(0xFFFFDAD6),
        background = Color(0xFF0F1419),
        onBackground = Color(0xFFE1E2E8),
        surface = Color(0xFF0F1419),
        onSurface = Color(0xFFE1E2E8),
        surfaceVariant = Color(0xFF1B2028),
        onSurfaceVariant = Color(0xFFC0C7D0),
        surfaceContainerLowest = Color(0xFF090D11),
        surfaceContainerLow = Color(0xFF171C22),
        surfaceContainer = Color(0xFF1B2028),
        surfaceContainerHigh = Color(0xFF252B34),
        surfaceContainerHighest = Color(0xFF303742),
        outline = Color(0xFF8A929A),
        outlineVariant = Color(0xFF404850)
    )
}

private fun lightPalette(seed: SentientSeed) = when (seed) {
    SentientSeed.OCEAN -> lightColorScheme(
        primary = Color(0xFF006689),
        onPrimary = Color.White,
        primaryContainer = Color(0xFFC5E7FF),
        onPrimaryContainer = Color(0xFF001E2B),
        secondary = Color(0xFF4E616E),
        onSecondary = Color.White,
        secondaryContainer = Color(0xFFD2E5F5),
        onSecondaryContainer = Color(0xFF0A1D28),
        tertiary = Color(0xFF006C50),
        onTertiary = Color.White,
        tertiaryContainer = Color(0xFF8CF8CD),
        onTertiaryContainer = Color(0xFF002116),
        background = Color(0xFFF7F9FC),
        onBackground = Color(0xFF181C20),
        surface = Color(0xFFF7F9FC),
        onSurface = Color(0xFF181C20),
        surfaceVariant = Color(0xFFEBEEF4),
        onSurfaceVariant = Color(0xFF41484F),
        surfaceContainerLowest = Color.White,
        surfaceContainerLow = Color(0xFFF1F4F9),
        surfaceContainer = Color(0xFFEBEEF4),
        surfaceContainerHigh = Color(0xFFE4E8EF),
        surfaceContainerHighest = Color(0xFFDCE1E9),
        outline = Color(0xFF717880),
        outlineVariant = Color(0xFFC1C7CF)
    )
    SentientSeed.EMERALD -> lightColorScheme(
        primary = Color(0xFF0F766E),
        onPrimary = Color.White,
        primaryContainer = Color(0xFFCCFBF1),
        onPrimaryContainer = Color(0xFF042F2E),
        secondary = Color(0xFF4A635E),
        onSecondary = Color.White,
        secondaryContainer = Color(0xFFCDE8E1),
        onSecondaryContainer = Color(0xFF06201C),
        tertiary = Color(0xFF006689),
        onTertiary = Color.White,
        tertiaryContainer = Color(0xFFC5E7FF),
        onTertiaryContainer = Color(0xFF001E2B),
        background = Color(0xFFF7F9FC),
        onBackground = Color(0xFF181C20),
        surface = Color(0xFFF7F9FC),
        onSurface = Color(0xFF181C20),
        surfaceVariant = Color(0xFFEBEEF4),
        onSurfaceVariant = Color(0xFF41484F),
        surfaceContainerLowest = Color.White,
        surfaceContainerLow = Color(0xFFF1F4F9),
        surfaceContainer = Color(0xFFEBEEF4),
        surfaceContainerHigh = Color(0xFFE4E8EF),
        surfaceContainerHighest = Color(0xFFDCE1E9),
        outline = Color(0xFF717880),
        outlineVariant = Color(0xFFC1C7CF)
    )
    SentientSeed.VIOLET -> lightColorScheme(
        primary = Color(0xFF6D28D9),
        onPrimary = Color.White,
        primaryContainer = Color(0xFFEDE9FE),
        onPrimaryContainer = Color(0xFF2E1065),
        secondary = Color(0xFF5F5B71),
        onSecondary = Color.White,
        secondaryContainer = Color(0xFFE5DFF9),
        onSecondaryContainer = Color(0xFF1B192B),
        tertiary = Color(0xFF006C50),
        onTertiary = Color.White,
        tertiaryContainer = Color(0xFF8CF8CD),
        onTertiaryContainer = Color(0xFF002116),
        background = Color(0xFFF7F9FC),
        onBackground = Color(0xFF181C20),
        surface = Color(0xFFF7F9FC),
        onSurface = Color(0xFF181C20),
        surfaceVariant = Color(0xFFEBEEF4),
        onSurfaceVariant = Color(0xFF41484F),
        surfaceContainerLowest = Color.White,
        surfaceContainerLow = Color(0xFFF1F4F9),
        surfaceContainer = Color(0xFFEBEEF4),
        surfaceContainerHigh = Color(0xFFE4E8EF),
        surfaceContainerHighest = Color(0xFFDCE1E9),
        outline = Color(0xFF717880),
        outlineVariant = Color(0xFFC1C7CF)
    )
}

@Composable
fun SentientMaterial3Theme(
    darkTheme: Boolean = true,
    seed: SentientSeed = SentientSeed.OCEAN,
    content: @Composable () -> Unit
) {
    val colors = if (darkTheme) darkPalette(seed) else lightPalette(seed)
    MaterialTheme(
        colorScheme = colors,
        typography = Typography(),
        content = content
    )
}
