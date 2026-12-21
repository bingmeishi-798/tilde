package local.tilde.android.settings

import android.app.Activity
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.isVisible
import local.tilde.android.R
import local.tilde.android.auth.AuthState
import local.tilde.android.core.CoreError
import local.tilde.android.shell.ModelLogos
import local.tilde.android.ui.kit.CapsuleButton
import local.tilde.android.ui.theme.DesignFonts
import local.tilde.android.ui.theme.DesignTypography
import local.tilde.android.ui.theme.DesignTypography.Level
import org.json.JSONObject

/** The workspace's connections and the API-key providers they can be added from. */
internal class ModelsPage(private val ctx: SettingsContext) : SettingsPage {
    override val key = KEY
    private val activity = ctx.activity
    private val layout = SettingsPageLayout(activity, activity.getString(R.string.settings_models)) { ctx.back() }
    override val view: View = layout
    private val list = SettingsSection(activity, activity.getString(R.string.settings_models_connected))
    private val available = SettingsSection(activity, activity.getString(R.string.settings_models_providers))
    private val add = SettingsRow(activity, R.drawable.ic_composer_plus, activity.getString(R.string.settings_models_add))
        .value(null, chevron = true).onClick { ctx.open(AddModelPage(ctx)) }
    private val empty = activity.text(Level.SMALL, R.color.token_text_quaternary).apply {
        text = activity.getString(R.string.settings_models_empty)
        gravity = Gravity.CENTER
        setPadding(activity.dp(16), activity.dp(12), activity.dp(16), activity.dp(12))
        isVisible = false
    }
    private val status = activity.text(Level.SMALL, R.color.token_text_quaternary).apply {
        setPadding(activity.dp(16), activity.dp(8), activity.dp(16), 0)
        isVisible = false
    }
    private var shown: List<ModelProvider>? = null
    private var shownPresets: List<ModelProviderPreset>? = null
    private var requested: Pair<Long, String>? = null

    init {
        add.id = R.id.settings_models_add
        layout.section(list, top = 0)
        layout.section(empty, top = 0)
        layout.section(status, top = 0)
        layout.section(available.add(add))
        ctx.onRender(this) { render() }
    }

    private fun render() {
        val preferred = ctx.preferredModelWorkspace
        val generation = ctx.account.state.value.generation
        val request = if (preferred != null && generation != null) generation to preferred else null
        if (request != requested) {
            requested = request
            request?.let { ctx.account.showModels(it.second) }
        }
        val state = ctx.account.state.value
        val providers = state.models
        if (providers != shown) {
            shown = providers
            list.card.removeAllViews()
            providers.orEmpty().forEach { provider ->
                val details = buildString {
                    append(provider.sourceName)
                    if (provider.servableModels.isNotEmpty()) {
                        append(" · ")
                        append(activity.getString(R.string.settings_models_count, provider.servableModels.size))
                    }
                    provider.maxTokens?.let {
                        append(" · ")
                        append(activity.getString(R.string.settings_models_max, it))
                    }
                    provider.reasoningEffort?.takeIf(String::isNotBlank)?.let {
                        append(" · ")
                        append(activity.getString(R.string.settings_models_effort_value, it))
                    }
                }
                val row = SettingsRow(
                    activity,
                    R.drawable.ic_settings_workspace,
                    provider.displayName,
                ).detail(details).value(
                    activity.getString(if (provider.disabled) R.string.settings_models_off else R.string.settings_models_on),
                    chevron = true,
                )
                row.onClick {
                    ctx.account.state.value.modelsWorkspace?.let { workspace ->
                        ctx.open(EditModelPage(ctx, workspace, provider))
                    }
                }
                list.add(row)
            }
        }
        val presets = state.modelPresets
        if (presets != shownPresets) {
            shownPresets = presets
            available.card.removeAllViews()
            available.add(add)
            presets.forEach { preset ->
                val row = SettingsRow(activity, R.drawable.ic_settings_workspace, preset.name)
                    .value(null, chevron = true).onClick { ctx.open(AddModelPage(ctx, preset)) }
                ModelLogos.drawable(activity, preset.brand)?.let(row.icon::setImageDrawable)
                available.add(row)
            }
        }
        empty.isVisible = providers?.isEmpty() == true
        status.isVisible = state.modelsLoading || state.modelsProblem != null
        status.text = when {
            state.modelsProblem != null -> activity.getString(R.string.settings_models_failed)
            state.modelsLoading -> activity.getString(R.string.settings_models_loading)
            else -> null
        }
    }

    companion object { const val KEY = "models" }
}

/** An API-key connection, using a catalog preset or the custom endpoint form. */
internal class AddModelPage(
    private val ctx: SettingsContext,
    private val preset: ModelProviderPreset? = null,
) : SettingsPage {
    override val key = if (preset == null) KEY else "$KEY:" + preset.id
    private val activity = ctx.activity
    private val layout = SettingsPageLayout(activity, preset?.name ?: activity.getString(R.string.settings_models_add)) { ctx.back() }
    override val view: View = layout
    private val workspace = ctx.account.state.value.modelsWorkspace ?: ctx.preferredModelWorkspace
    private val generation = ctx.account.state.value.generation
    private val needsEndpoint = preset?.needsEndpoint ?: true
    private val discover = preset?.discover ?: true
    private val keyOptional = preset?.keyOptional ?: true
    private val protocols = preset?.protocols ?: modelConnectionProtocols

    private val url = activity.modelField(
        R.string.settings_models_url,
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI,
    ).also { it.input.hint = preset?.endpointHint }
    private val apiKey = activity.modelField(
        if (keyOptional) R.string.settings_models_key else R.string.settings_models_api_key,
        MODEL_KEY_INPUT,
    )
    private val headers = activity.modelField(
        R.string.settings_models_headers,
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE,
        description = R.string.settings_models_headers_hint,
        multiLine = true,
    )
    private val effort = activity.modelField(R.string.settings_models_effort, InputType.TYPE_CLASS_TEXT)
    private val maxTokens = activity.modelField(R.string.settings_models_max_tokens, InputType.TYPE_CLASS_NUMBER)
    private val contextTokens = activity.modelField(R.string.settings_models_context_tokens, InputType.TYPE_CLASS_NUMBER)
    private val imagesSwitch = SettingsSwitch(activity)
    private val imagesRow = SettingsRow(activity, null, activity.getString(R.string.settings_models_images))
        .trailing(imagesSwitch)
    private val protocolRow = SettingsRow(activity, null, activity.getString(R.string.settings_models_protocol))
    private var protocol = protocols.firstOrNull()
    private var busy = false
    private var removed = false
    private val connect = CapsuleButton(activity, activity.getString(R.string.settings_models_connect))
    private val error = activity.modelFormError()
    private val busyText = activity.text(Level.SMALL, R.color.token_text_quaternary).apply {
        text = activity.getString(R.string.settings_models_connecting)
        isVisible = false
        setPadding(activity.dp(16), activity.dp(8), activity.dp(16), 0)
    }
    init {
        val connection = SettingsSection(activity, activity.getString(R.string.settings_models_connection))
        if (needsEndpoint) connection.add(url.row)
        connection.add(apiKey.row)
        if (protocols.size > 1) {
            protocolRow.value(activity.protocolLabel(protocols.first()), chevron = true)
            protocolRow.onClick {
                ChoiceMenu.show(protocolRow, protocols.map(activity::protocolLabel), protocols.indexOf(protocol ?: protocols.first())) {
                    protocol = protocols[it]
                    protocolRow.value(activity.protocolLabel(protocols[it]), chevron = true)
                }
            }
            connection.add(protocolRow)
        }
        layout.section(connection, top = 0)
        if (discover) {
            imagesRow.onClick { imagesSwitch.set(!imagesSwitch.checked) }
            layout.section(SettingsSection(activity, activity.getString(R.string.settings_models_advanced))
                .add(headers.row).add(effort.row).add(maxTokens.row).add(contextTokens.row).add(imagesRow))
        }
        layout.section(activity.modelFormAction(connect), top = 0)
        layout.section(busyText, top = 0)
        layout.section(error, top = 0)
        connect.setOnClickListener { submit() }
    }

    override fun onRemoved() {
        removed = true
        apiKey.input.text.clear()
        headers.input.text.clear()
    }

    private fun submit() {
        if (busy) return
        val state = ctx.account.state.value
        if (generation != null && generation != state.generation) return
        val id = workspace ?: state.modelsWorkspace ?: ctx.preferredModelWorkspace ?: return
        clearError()
        val baseUrl = url.input.text.toString().trim()
        if (needsEndpoint && baseUrl.isEmpty()) {
            showError(activity.getString(R.string.settings_models_required))
            return
        }
        val enteredKey = apiKey.input.text.toString().trim()
        if (!keyOptional && enteredKey.isEmpty()) {
            showError(activity.getString(R.string.settings_models_key_required))
            return
        }
        val params = JSONObject().put("source", preset?.source ?: "custom")
        preset?.let { params.put("name", it.name) }
        if (needsEndpoint) params.put("base_url", baseUrl)
        protocol?.let { params.put("protocol", it) }
        if (enteredKey.isNotEmpty()) params.put("api_key", enteredKey)
        if (discover && !addDiscovery(params)) return
        setBusy(true)
        ctx.account.createModelProfile(id, params) { failure ->
            if (removed || activity.isDestroyed) return@createModelProfile
            setBusy(false)
            if (failure == null) {
                apiKey.input.text.clear()
                headers.input.text.clear()
                ctx.toast(activity.getString(R.string.settings_models_added), false)
                ctx.back()
            } else {
                showError(modelError(activity, failure))
            }
        }
    }

    private fun addDiscovery(params: JSONObject): Boolean {
        val headerMap = parseHeaders(headers.input.text.toString()) ?: return false
        val max = try {
            parseTokens(maxTokens.input.text.toString())
        } catch (_: IllegalArgumentException) {
            showError(activity.getString(R.string.settings_models_invalid_tokens))
            return false
        }
        val context = try {
            parseTokens(contextTokens.input.text.toString())
        } catch (_: IllegalArgumentException) {
            showError(activity.getString(R.string.settings_models_invalid_tokens))
            return false
        }
        params.put("discover", true).put("images", imagesSwitch.checked)
        effort.input.text.toString().trim().takeIf(String::isNotEmpty)?.let { params.put("reasoning_effort", it) }
        max?.let { params.put("max_tokens", it) }
        context?.let { params.put("context_tokens", it) }
        if (headerMap.isNotEmpty()) {
            val json = JSONObject()
            headerMap.forEach { (name, value) -> json.put(name, value) }
            params.put("default_headers", json)
        }
        return true
    }

    /** `Name: Value` per line; null (and an error shown) when a line is not one. */
    private fun parseHeaders(text: String): Map<String, String>? {
        val headers = linkedMapOf<String, String>()
        for (line in text.lines()) {
            val trimmed = line.trim()
            if (trimmed.isEmpty()) continue
            val at = trimmed.indexOf(':')
            if (at <= 0) {
                showError(activity.getString(R.string.settings_models_invalid_headers))
                return null
            }
            val name = trimmed.substring(0, at).trim()
            val value = trimmed.substring(at + 1).trim()
            if (name.isEmpty() || name.any(Char::isWhitespace) || name.lowercase() in RESERVED_HEADERS) {
                showError(activity.getString(R.string.settings_models_invalid_headers))
                return null
            }
            if (headers.put(name.lowercase(), value) != null) {
                showError(activity.getString(R.string.settings_models_invalid_headers))
                return null
            }
        }
        return headers
    }

    private fun setBusy(value: Boolean) {
        busy = value
        connect.isEnabled = !value
        connect.alpha = if (value) 0.5f else 1f
        busyText.isVisible = value
        listOf(url, apiKey, headers, effort, maxTokens, contextTokens).forEach { it.input.isEnabled = !value }
        protocolRow.isEnabled = !value
        imagesRow.isEnabled = !value
    }

    private fun showError(text: String) {
        error.text = text
        error.isVisible = true
    }

    private fun clearError() {
        error.isVisible = false
        error.text = null
    }

    companion object {
        const val KEY = "models-add"
        private val RESERVED_HEADERS = setOf(
            "accept-encoding", "anthropic-version", "authorization", "connection",
            "content-encoding", "content-length", "content-type", "host", "proxy-authorization",
            "transfer-encoding", "x-api-key", "x-opencode-session",
        )

        private fun parseTokens(text: String): Int? {
            val value = text.trim()
            if (value.isEmpty()) return null
            val number = value.toIntOrNull() ?: throw IllegalArgumentException("tokens")
            if (number !in 1..10_000_000) throw IllegalArgumentException("tokens")
            return number
        }
    }
}

/** Edit the connection fields and model availability the core can persist. */
private class EditModelPage(
    private val ctx: SettingsContext,
    private val workspace: String,
    private val profile: ModelProvider,
) : SettingsPage {
    override val key = "models-edit"
    private val activity = ctx.activity
    private val generation = ctx.account.state.value.generation
    private val layout = SettingsPageLayout(activity, profile.displayName) { ctx.back() }
    override val view: View = layout
    private val name = activity.modelField(R.string.settings_models_name, InputType.TYPE_CLASS_TEXT).apply {
        input.filters = arrayOf(InputFilter.LengthFilter(200))
        input.setText(profile.name)
    }
    private val apiKey = if (profile.subscription) null else
        activity.modelField(R.string.settings_models_new_key, MODEL_KEY_INPUT)
    private val enabled = SettingsSwitch(activity)
    private val enabledRow = SettingsRow(activity, null, activity.getString(R.string.settings_models_enabled))
        .trailing(enabled).onClick {
            enabled.set(!enabled.checked)
            enabledEdited = true
            showToggleState(it, enabled.checked)
        }
    private val offers = SettingsSection(activity, activity.getString(R.string.settings_models_offers))
    private val save = CapsuleButton(activity, activity.getString(R.string.settings_save))
    private val error = activity.modelFormError()
    private val remove = SettingsRow(
        activity, R.drawable.ic_settings_trash, activity.getString(R.string.settings_models_delete),
        R.color.token_text_error_primary,
    ).onClick { confirmDelete() }
    private var shownModels: Map<String, String> = emptyMap()
    private val modelRows = mutableMapOf<String, Pair<SettingsRow, SettingsSwitch>>()
    private var rendered: Pair<ModelProvider?, Boolean>? = null
    private var enabledEdited = false
    private var busy = false
    private var removed = false

    init {
        enabled.set(!profile.disabled, animate = false)
        val connection = SettingsSection(activity, activity.getString(R.string.settings_models_connection))
            .add(name.row)
        profile.endpoint?.let {
            connection.add(SettingsRow(activity, null, activity.getString(R.string.settings_models_url)).detail(it))
        }
        profile.protocol?.let {
            connection.add(SettingsRow(activity, null, activity.getString(R.string.settings_models_protocol))
                .detail(activity.protocolLabel(it)))
        }
        apiKey?.let { connection.add(it.row) }
        connection.add(enabledRow)
        layout.section(connection, top = 0)
        layout.section(activity.modelFormAction(save), top = 0)
        layout.section(error, top = 0)
        layout.section(offers)
        layout.section(SettingsSection(activity, null).add(remove))
        save.setOnClickListener { submit() }
        ctx.onRender(this, ::render)
    }

    override fun onRemoved() {
        removed = true
        apiKey?.input?.text?.clear()
    }

    private fun currentProfile(): ModelProvider? = ctx.account.state.value
        .takeIf { it.generation == generation && it.modelsWorkspace == workspace }
        ?.models?.firstOrNull { it.id == profile.id }

    private fun render() {
        val current = currentProfile()
        val editable = !busy && current != null
        val next = current to editable
        if (rendered == next) return
        rendered = next
        name.input.isEnabled = editable
        apiKey?.input?.isEnabled = editable
        enabledRow.isEnabled = editable
        save.isEnabled = editable
        save.alpha = if (editable) 1f else 0.5f
        remove.isEnabled = editable
        offers.isVisible = current?.servableModels?.isNotEmpty() == true
        if (current == null) return
        layout.titleView.text = current.displayName
        if (!enabledEdited) enabled.set(!current.disabled, animate = false)
        showToggleState(enabledRow, enabled.checked)
        if (shownModels != current.servableModels) {
            shownModels = current.servableModels
            offers.card.removeAllViews()
            modelRows.clear()
            shownModels.forEach { (id, title) ->
                val control = SettingsSwitch(activity)
                val row = SettingsRow(activity, null, title).trailing(control)
                    .onClick { offer(id) }
                modelRows[id] = row to control
                offers.add(row)
            }
        }
        modelRows.forEach { (id, views) ->
            val (row, control) = views
            control.set(id !in current.disabledModels, animate = false)
            showToggleState(row, control.checked)
            row.isEnabled = editable
        }
    }

    private fun submit() {
        if (busy) return
        val current = currentProfile() ?: return
        val initialName = profile.name?.trim().orEmpty()
        val enteredName = name.input.text.toString().trim()
        val newName = enteredName.takeIf { it != initialName && it != current.name }
        if (newName?.isEmpty() == true) {
            error.showModelError(activity.getString(R.string.settings_models_name_required))
            return
        }
        val newKey = apiKey?.input?.text?.toString()?.trim()?.takeIf(String::isNotEmpty)
        val disabled = (!enabled.checked).takeIf { enabledEdited && it != current.disabled }
        if (newName == null && newKey == null && disabled == null) {
            ctx.back()
            return
        }
        startChange()
        ctx.account.updateModelProfile(workspace, profile.id, newName, newKey, disabled) { failure ->
            finishChange(failure, R.string.settings_models_save_failed, inlineError = true) {
                apiKey?.input?.text?.clear()
                ctx.back()
            }
        }
    }

    private fun offer(id: String) {
        if (busy) return
        val current = currentProfile() ?: return
        if (id !in current.servableModels) return
        startChange()
        ctx.account.offerModel(workspace, profile.id, id, id in current.disabledModels) { failure ->
            finishChange(failure, R.string.settings_models_save_failed)
        }
    }

    private fun confirmDelete() {
        if (busy) return
        val current = currentProfile() ?: return
        val details = buildString {
            append(activity.getString(R.string.settings_models_delete_message, current.displayName))
            if (current.headerNames.isNotEmpty()) {
                append("\n\n")
                append(activity.getString(R.string.settings_models_headers_count, current.headerNames.size))
            }
        }
        ConfirmDialog(
            activity,
            current.displayName,
            details,
            activity.getString(R.string.settings_models_delete),
            destructive = true,
        ) {
            if (!busy && currentProfile() != null) {
                startChange()
                ctx.account.deleteModelProfile(workspace, profile.id) { failure ->
                    finishChange(failure, R.string.settings_models_delete_failed) { ctx.back() }
                }
            }
        }.show()
    }

    private fun startChange() {
        busy = true
        error.isVisible = false
        render()
    }

    private fun finishChange(
        failure: Exception?,
        fallback: Int,
        inlineError: Boolean = false,
        saved: () -> Unit = {},
    ) {
        if (removed || activity.isDestroyed) return
        busy = false
        render()
        if (failure == null) {
            saved()
        } else {
            val message = modelError(activity, failure, fallback)
            if (inlineError) error.showModelError(message) else ctx.toast(message, true)
        }
    }

    private fun showToggleState(row: SettingsRow, checked: Boolean) {
        row.stateDescription = activity.getString(if (checked) R.string.settings_models_on else R.string.settings_models_off)
    }
}

private val SettingsContext.preferredModelWorkspace: String?
    get() = (auth as? AuthState.Connected)?.selection?.workspace?.id

private const val MODEL_KEY_INPUT = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD

private class ModelField(val input: EditText, val row: View)

private fun Activity.modelField(
    label: Int,
    inputType: Int,
    description: Int? = null,
    multiLine: Boolean = false,
): ModelField {
    val input = EditText(this).apply {
        id = View.generateViewId()
        isSaveEnabled = false
        isSingleLine = !multiLine
        this.inputType = inputType
        if (inputType == MODEL_KEY_INPUT) importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        minLines = if (multiLine) 3 else 1
        maxLines = if (multiLine) 6 else 1
        DesignTypography.applyTo(this, Level.REGULAR)
        setTextColor(color(R.color.token_text_primary))
        setHintTextColor(color(R.color.token_text_placeholder))
        background = roundRect(color(R.color.token_bg_quaternary), dp(10).toFloat())
        setPadding(dp(12), dp(10), dp(12), dp(10))
    }
    val row = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(14), dp(10), dp(14), dp(12))
        addView(text(Level.SMALL, R.color.token_text_secondary, DesignFonts.medium).apply {
            text = getString(label)
            labelFor = input.id
        })
        if (description != null) {
            addView(text(Level.MINI, R.color.token_text_quaternary).apply {
                text = getString(description)
                setPadding(0, dp(2), 0, dp(4))
            })
        }
        addView(input, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(4) })
    }
    return ModelField(input, row)
}

private fun Activity.modelFormAction(button: CapsuleButton) = LinearLayout(this).apply {
    gravity = Gravity.CENTER
    setPadding(0, dp(16), 0, dp(8))
    addView(button)
}

private fun Activity.modelFormError() = text(Level.SMALL, R.color.token_text_error_primary).apply {
    isVisible = false
    accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    setPadding(dp(16), dp(8), dp(16), 0)
}

private fun TextView.showModelError(message: String) {
    text = message
    isVisible = true
}

private fun Activity.protocolLabel(value: String): String = when (value) {
    "chat_completions", "openai_completions" -> getString(R.string.settings_models_protocol_chat)
    "responses", "openai_responses" -> getString(R.string.settings_models_protocol_responses)
    "anthropic", "anthropic_messages" -> getString(R.string.settings_models_protocol_anthropic)
    else -> value
}

private fun modelError(
    activity: Activity,
    error: Exception,
    fallback: Int = R.string.settings_models_failed_action,
): String {
    val resource = when ((error as? CoreError)?.code) {
        "no_models" -> R.string.settings_models_no_models
        "model_discovery_unauthorized" -> R.string.settings_models_unauthorized
        "model_discovery_unsupported" -> R.string.settings_models_unsupported
        "model_discovery_rate_limited" -> R.string.settings_models_rate_limited
        "model_discovery_timeout" -> R.string.settings_models_timeout
        "invalid_input", "invalid_model_configuration" -> R.string.settings_models_invalid
        else -> fallback
    }
    return activity.getString(resource)
}
