package com.sentient.operator

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.viewmodel.compose.viewModel
import com.sentient.operator.ui.AppRoot
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.theme.SentientTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val viewModel: AppViewModel = viewModel()
            SentientTheme(themeId = viewModel.settings.themeId) {
                AppRoot(viewModel)
            }
        }
    }
}
