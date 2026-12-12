package com.sentient.operator.voice

import android.content.Context
import android.speech.tts.TextToSpeech

/** Android text-to-speech for assistant replies. */
class TtsController(context: Context) {

    @Volatile
    private var ready = false

    private val engine: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        ready = status == TextToSpeech.SUCCESS
    }

    fun isReady(): Boolean = ready

    fun speak(text: String) {
        if (!ready || text.isBlank()) return
        runCatching {
            engine.stop()
            engine.speak(text.take(4000), TextToSpeech.QUEUE_FLUSH, null, "sentient-reply")
        }
    }

    fun stop() {
        runCatching { engine.stop() }
    }

    fun shutdown() {
        runCatching {
            engine.stop()
            engine.shutdown()
        }
    }
}
