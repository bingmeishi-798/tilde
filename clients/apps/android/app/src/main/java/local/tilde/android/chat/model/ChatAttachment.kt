package local.tilde.android.chat.model

import local.tilde.android.media.*

/** Validated media identity and geometry, carried directly to the native timeline card. */
data class ChatAttachment(
    val file: MediaAttachment,
    val dimensions: local.tilde.android.media.ImageDimensions? = null,
    val preview: ViewerImage.Local? = null,
    val gallery: List<ViewerImage> = emptyList(),
    val galleryIndex: Int = 0,
    val session: MediaSessionId? = null,
) {
    val display: AttachmentDisplay get() = MediaRouting.display(file)
    fun image(): ViewerImage? = if (display == AttachmentDisplay.IMAGE) {
        preview ?: ViewerImage.Remote(MediaImage(file.source!!, file.fileName, file.mimeType, dimensions))
    } else null
}
