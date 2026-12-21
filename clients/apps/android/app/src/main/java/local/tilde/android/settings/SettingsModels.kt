package local.tilde.android.settings

import local.tilde.android.settings.devices.TildeBoards

/** The signed-in person, as the client core's `profile` topic says. */
data class Profile(val id: String, val email: String, val name: String?, val avatarId: String?) {
    /** The name to show: the trimmed name, else [fallbackName], else the email. */
    fun displayName(fallbackName: String? = null): String =
        name?.trim()?.takeIf { it.isNotEmpty() } ?: fallbackName?.trim()?.takeIf { it.isNotEmpty() } ?: email
}

/** What the avatar shows right now: the profile's avatar, which is a picked image while it uploads (the core's). */
sealed interface AvatarSource {
    data object None : AvatarSource
    data class Remote(val avatarId: String) : AvatarSource
}

/** One signed-in session of this account. Times are Unix seconds. */
data class DeviceSession(
    val id: String,
    val label: String?,
    val clientKind: String?,
    val clientPlatform: String?,
    val authenticatedAt: Long?,
    val lastSeenAt: Long?,
    val current: Boolean,
)

/** A model connection the workspace may route through, as the core's `models` topic shows it. */
data class ModelProvider(
    val id: String,
    val name: String?,
    val source: String,
    val disabled: Boolean,
    val keyHint: String?,
    val models: List<String>,
    val maxTokens: Int?,
    val contextTokens: Int?,
    val reasoningEffort: String?,
    val images: Boolean,
    val headerNames: List<String>,
    val sourceName: String,
    val displayName: String,
    val subscription: Boolean,
    val endpoint: String?,
    val protocol: String?,
    val servableModels: Map<String, String>,
    val disabledModels: Set<String>,
)

/** A shared model preset with an API-key connection method. */
data class ModelProviderPreset(
    val id: String,
    val source: String,
    val name: String,
    val brand: String?,
    val needsEndpoint: Boolean,
    val keyOptional: Boolean,
    val discover: Boolean,
    val endpointHint: String?,
    val protocols: List<String>,
)

/** Protocols accepted by the shared core's connection and discovery call. */
internal val modelConnectionProtocols = listOf("chat_completions", "responses", "anthropic")

/** A Connector device of the workspace: a computer or a Tilde device. Times are Unix seconds. */
data class HomeDevice(
    val id: String,
    val name: String,
    val online: Boolean,
    /** The Connector's hardware or application source. */
    val clientSource: String?,
    val disconnectedAt: Long?,
    /** Whether the device lets Tilde act through it; off, it only answers reads. */
    val allowsOperations: Boolean = false,
) {
    val isTildeDevice: Boolean get() = clientSource in TildeBoards.clientSources
}

/** Whether the agent asks before it creates, edits or deletes workspace labels. */
enum class LabelPolicy(val wire: String) {
    ASK("ask"),
    AUTO("auto");

    companion object {
        fun parse(value: String?): LabelPolicy? = entries.firstOrNull { it.wire == value }
    }
}

enum class SettingsProblem { NETWORK, NAME_EMPTY, NAME_TOO_LONG, AVATAR_TOO_LARGE, AVATAR_TYPE, FORBIDDEN, SERVER, STORAGE }

/** A change that did not stick. The screen reverts to the server's value and says why. */
enum class SettingsAction {
    LOAD_PROFILE, RENAME, CHANGE_AVATAR, REMOVE_AVATAR, LABEL_POLICY, LOAD_DEVICES, REMOVE_DEVICE, REMOVE_OTHER_DEVICES,
    THEME, TEXT_SIZE, LANGUAGE, LOAD_MODELS, CREATE_MODEL, DELETE_MODEL,
}
data class SettingsNotice(val action: SettingsAction, val problem: SettingsProblem)

/** Immutable snapshot for the settings screens, always for one session generation. */
data class SettingsState(
    val generation: Long? = null,
    val profile: Profile? = null,
    val avatar: AvatarSource = AvatarSource.None,
    val profileLoading: Boolean = false,
    val profileProblem: SettingsProblem? = null,
    val labelPolicy: LabelPolicy? = null,
    val labelPolicyLoading: Boolean = false,
    val sessions: List<DeviceSession>? = null,
    val sessionsLoading: Boolean = false,
    val sessionsProblem: SettingsProblem? = null,
    val models: List<ModelProvider>? = null,
    val modelsWorkspace: String? = null,
    val modelPresets: List<ModelProviderPreset> = emptyList(),
    val modelsLoading: Boolean = false,
    val modelsProblem: SettingsProblem? = null,
)

object ProfileRules {
    const val MAX_NAME_LENGTH = 64

    /** The server counts graphemes after trimming; so does this. */
    fun nameLength(name: String): Int {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return 0
        val iterator = java.text.BreakIterator.getCharacterInstance()
        iterator.setText(trimmed)
        var count = 0
        while (iterator.next() != java.text.BreakIterator.DONE) count++
        return count
    }

    fun problem(name: String): SettingsProblem? = when (nameLength(name)) {
        0 -> SettingsProblem.NAME_EMPTY
        in 1..MAX_NAME_LENGTH -> null
        else -> SettingsProblem.NAME_TOO_LONG
    }
}
