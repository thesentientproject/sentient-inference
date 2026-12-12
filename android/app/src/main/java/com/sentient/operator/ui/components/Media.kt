package com.sentient.operator.ui.components

import android.content.Context
import android.net.Uri
import android.util.Base64
import com.sentient.operator.data.PickedImage

private const val MAX_IMAGE_BYTES = 8 * 1024 * 1024

/** Reads a gallery image into the base64 form the chat protocols accept. */
fun readPickedImage(context: Context, uri: Uri): PickedImage? {
    return runCatching {
        val mime = context.contentResolver.getType(uri) ?: "image/jpeg"
        val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
        if (bytes.size > MAX_IMAGE_BYTES) return null
        PickedImage(
            base64 = Base64.encodeToString(bytes, Base64.NO_WRAP),
            mime = mime
        )
    }.getOrNull()
}
