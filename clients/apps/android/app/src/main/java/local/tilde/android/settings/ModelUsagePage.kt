package local.tilde.android.settings

import android.view.View
import android.widget.LinearLayout
import androidx.annotation.StringRes
import org.json.JSONObject
import local.tilde.android.R
import local.tilde.android.auth.AuthState
import local.tilde.android.ui.theme.DesignFonts
import local.tilde.android.ui.theme.DesignTypography.Level
import java.text.NumberFormat

internal data class ModelUsage(val windowDays: Int, val rows: List<Row>, val truncated: Boolean) {
    data class Row(val provider: String, val model: String, val inputTokens: Long, val outputTokens: Long)

    companion object {
        fun read(json: JSONObject): ModelUsage {
            val data = json.getJSONArray("data")
            val rows = List(data.length()) { index ->
                val row = data.getJSONObject(index)
                Row(row.getString("provider"), row.getString("model"), row.getLong("input_tokens"), row.getLong("output_tokens"))
            }
            return ModelUsage(json.getInt("window_days"), rows, json.getBoolean("truncated"))
        }
    }
}

/** Recorded model tokens for the Workspace selected when the page opens. */
internal class ModelUsagePage(private val ctx: SettingsContext) : SettingsPage {
    override val key = KEY
    private val activity = ctx.activity
    private val layout = SettingsPageLayout(activity, activity.getString(R.string.settings_model_usage)) { ctx.back() }
    override val view: View = layout
    private val workspace = (ctx.auth as? AuthState.Connected)?.selection?.workspace?.id
    private val body = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
    private val space = activity.resources.getDimensionPixelSize(R.dimen.spacing_xl)
    private val metricGap = activity.resources.getDimensionPixelSize(R.dimen.spacing_md)

    init {
        layout.section(body, top = 0)
        load()
    }

    private fun load() {
        val id = workspace ?: return showError()
        show(SettingsSection(activity, null).add(SettingsRow(activity, null, activity.getString(R.string.settings_model_usage_loading))))
        ctx.account.readModelUsage(id) { result ->
            if (!activity.isDestroyed) result.fold(::showUsage) { showError() }
        }
    }

    private fun showUsage(usage: ModelUsage) {
        val number = NumberFormat.getIntegerInstance(activity.resources.configuration.locales[0])
        val window = activity.getString(R.string.settings_model_usage_window, usage.windowDays)
        if (usage.rows.isEmpty()) {
            show(SettingsSection(activity, window)
                .add(SettingsRow(activity, null, activity.getString(R.string.settings_model_usage_empty))))
            return
        }
        val totalLabel = if (usage.truncated) {
            R.string.settings_model_usage_listed_total
        } else {
            R.string.settings_model_usage_provider_total
        }
        val period = SettingsSection(activity, null).add(SettingsRow(activity, null, window)
            .detail(activity.getString(R.string.settings_model_usage_explanation)))
        if (usage.truncated) period.footer(activity.getString(R.string.settings_model_usage_limit, usage.rows.size))
        show(period)
        usage.rows.groupBy { it.provider }.forEach { (provider, rows) ->
            val total = rows.sumOf { it.inputTokens + it.outputTokens }
            val name = provider.ifBlank { activity.getString(R.string.settings_model_usage_unknown_provider) }
            val section = SettingsSection(activity, name).apply {
                add(SettingsRow(activity, null, activity.getString(totalLabel)).content(
                    activity.text(Level.TITLE3, R.color.token_text_primary, DesignFonts.semibold).apply {
                        text = number.format(total)
                    },
                ))
                rows.forEach { row ->
                    val modelTotal = activity.getString(R.string.settings_model_usage_model_total,
                        number.format(row.inputTokens + row.outputTokens))
                    add(SettingsRow(activity, null, row.model).detail(modelTotal).content(tokenBreakdown(row, number)))
                }
            }
            addSection(section)
        }
    }

    private fun tokenBreakdown(row: ModelUsage.Row, number: NumberFormat) = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        addView(metric(R.string.settings_model_usage_input, number.format(row.inputTokens)),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = metricGap })
        addView(metric(R.string.settings_model_usage_output, number.format(row.outputTokens)),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
    }

    private fun metric(@StringRes label: Int, value: String) = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        addView(activity.text(Level.MINI, R.color.token_text_tertiary).apply { setText(label) })
        addView(activity.text(Level.REGULAR, R.color.token_text_primary, DesignFonts.medium).apply { text = value })
    }

    private fun showError() {
        val row = SettingsRow(activity, null, activity.getString(R.string.settings_model_usage_unavailable))
        if (workspace != null) row.value(activity.getString(R.string.settings_model_usage_retry), chevron = true).onClick { load() }
        show(SettingsSection(activity, null).add(row))
    }

    private fun show(section: SettingsSection) {
        body.removeAllViews()
        addSection(section)
    }

    private fun addSection(section: SettingsSection) {
        body.addView(section, LinearLayout.LayoutParams(-1, -2).apply {
            if (body.childCount > 0) topMargin = space
        })
    }

    companion object {
        const val KEY = "model-usage"
    }
}
