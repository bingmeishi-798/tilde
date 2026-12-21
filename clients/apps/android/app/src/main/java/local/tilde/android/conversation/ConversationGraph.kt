package local.tilde.android.conversation

import android.content.Context
import local.tilde.android.auth.AuthGraph
import local.tilde.android.auth.AuthRepository
import java.io.File

/** Builds the main chat's [ChatView]. The caller owns its lifetime and calls [ChatView.start]. */
object ConversationGraph {
    fun create(context: Context, auth: AuthRepository, surface: String = "android"): ChatView =
        ChatView(AuthConversationSessions(auth), AuthGraph.core(context), surface = surface,
            mobileReceipts = MobileActionReceipts(File(context.noBackupFilesDir, "phone-action-receipts.json")))

}
