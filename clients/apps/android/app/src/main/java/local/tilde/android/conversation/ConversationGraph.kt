package local.tilde.android.conversation

import android.content.Context
import local.tilde.android.auth.AuthGraph
import local.tilde.android.auth.AuthRepository

/** Builds the main chat's [ChatView]. The caller owns its lifetime and calls [ChatView.start]. */
object ConversationGraph {
    fun create(context: Context, auth: AuthRepository): ChatView =
        ChatView(AuthConversationSessions(auth), AuthGraph.core(context))

}
