package com.sentient.operator.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
import com.sentient.operator.R

/**
 * In-app start / loading page.
 *
 * This is the slot for the user's uploaded start screen. When the artwork
 * arrives, drop it in `app/src/main/res/drawable/` (for example `start_page.png`)
 * and replace the body below with:
 *
 *   Image(
 *       painter = painterResource(R.drawable.start_page),
 *       contentDescription = null,
 *       contentScale = ContentScale.Crop,
 *       modifier = Modifier.fillMaxSize()
 *   )
 */
@Composable
fun LoadingScreen() {
    var visible by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { visible = true }
    val alpha by animateFloatAsState(
        targetValue = if (visible) 1f else 0f,
        animationSpec = tween(500),
        label = "loading-fade"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF141218), Color(0xFF1B1723), Color(0xFF211B2E))
                )
            ),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier.padding(32.dp)
        ) {
            Surface(
                shape = CircleShape,
                color = Color(0xFF2A2438),
                modifier = Modifier.size(104.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Image(
                        painter = painterResource(R.drawable.ic_splash_logo),
                        contentDescription = null,
                        modifier = Modifier.size(88.dp)
                    )
                }
            }
            Spacer(Modifier.height(28.dp))
            Text(
                text = "Sentient AI",
                color = Color(0xFFE6E0E9),
                fontSize = 30.sp,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.height(8.dp))
            Text(
                text = "Your gateway, not a vendor",
                color = Color(0xFF938F99),
                fontSize = 14.sp
            )
            Spacer(Modifier.height(36.dp))
            CircularProgressIndicator(
                color = Color(0xFFD0BCFF),
                strokeWidth = 2.dp,
                modifier = Modifier.size(26.dp)
            )
            Spacer(Modifier.height(14.dp))
            Text(
                text = "Starting…",
                color = Color(0xFF7A7488),
                fontSize = 12.sp,
                letterSpacing = 1.sp
            )
        }
        Text(
            text = "SENTIENT PROJECT · KOTLIN",
            color = Color(0xFF4E485C),
            fontSize = 10.sp,
            letterSpacing = 2.sp,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 28.dp)
        )
    }
}
