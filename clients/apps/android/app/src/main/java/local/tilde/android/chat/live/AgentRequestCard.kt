package local.tilde.android.chat.live

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.isVisible
import org.json.JSONObject
import local.tilde.android.R
import local.tilde.android.chat.model.ChatMessage
import local.tilde.android.chat.render.ChatCardHeights
import local.tilde.android.chat.render.ChatCardRenderer
import local.tilde.android.chat.render.PreparedChatMessage
import local.tilde.android.conversation.AgentRequest
import local.tilde.android.conversation.AgentRequestOutcome
import local.tilde.android.conversation.AgentRequestStatus
import local.tilde.android.conversation.MobileOperation
import local.tilde.android.settings.filledButton
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlin.math.max

/** The account names the cards show for the providers an Agent connects; others show their id, capitalized. */
private val PROVIDER_NAMES = mapOf(
    "github" to "GitHub",
    "google" to "Google",
    "linear" to "Linear",
    "notion" to "Notion",
    "slack" to "Slack",
    "feishu" to "Feishu",
)

internal fun providerName(provider: String): String =
    PROVIDER_NAMES[provider] ?: provider.replaceFirstChar { it.uppercaseChar() }

/** The row's payload ([LiveRowKinds.AGENT_REQUEST]): the request as the core reads it. */
internal fun decodeAgentRequest(payload: String?): AgentRequest? =
    runCatching { AgentRequest.parse(JSONObject(payload ?: return null)) }.getOrNull()

/** How a request's card stands at [now]: open while it waits and its deadline has not passed, else a receipt. */
internal enum class AgentRequestShown {
    OPEN, CONNECTED, SCHEDULED, CLOCK_HANDOFF, CREATED, OPENED, UNAVAILABLE, UNKNOWN, DECLINED, EXPIRED, CANCELLED, FAILED,
}

internal fun agentRequestShown(request: AgentRequest, now: Long): AgentRequestShown = when (request.status) {
    // A deadline that passed ends the request, though the server settles it only when it is next read.
    AgentRequestStatus.PENDING ->
        if (request.expiresAt != null && now >= request.expiresAt) AgentRequestShown.EXPIRED else AgentRequestShown.OPEN
    AgentRequestStatus.COMPLETED -> when (request.outcome) {
        AgentRequestOutcome.CONNECTED -> AgentRequestShown.CONNECTED
        AgentRequestOutcome.SCHEDULED -> AgentRequestShown.SCHEDULED
        AgentRequestOutcome.CLOCK_HANDOFF -> AgentRequestShown.CLOCK_HANDOFF
        AgentRequestOutcome.DECLINED -> AgentRequestShown.DECLINED
        AgentRequestOutcome.CREATED -> AgentRequestShown.CREATED
        AgentRequestOutcome.OPENED -> AgentRequestShown.OPENED
        AgentRequestOutcome.UNAVAILABLE -> AgentRequestShown.UNAVAILABLE
        AgentRequestOutcome.UNKNOWN -> AgentRequestShown.UNKNOWN
        null -> AgentRequestShown.FAILED
    }
    AgentRequestStatus.EXPIRED -> AgentRequestShown.EXPIRED
    AgentRequestStatus.CANCELLED -> AgentRequestShown.CANCELLED
    AgentRequestStatus.FAILED -> AgentRequestShown.FAILED
}

/** What a request card does on the page that shows it. A page without one shows the card without its actions. */
internal interface AgentRequestCardHost {
    /** The requests whose page was opened here: their cards wait for the browser. Kept while the page lives. */
    val opened: MutableSet<String>

    /** Opens the provider's page in the browser. */
    fun authorize(url: String)

    /** Declines request [requestId]; [done] says on the main thread whether the core took it. */
    fun decline(requestId: String, done: (Boolean) -> Unit)

    /** Whether the Clock app can represent this time. */
    fun canOpenClock(alarm: AgentRequest.Alarm, now: Long): Boolean

    /** Reserves the alarm, acts on this phone, and reports the device's result. */
    fun setAlarm(requestId: String, openClock: Boolean, done: (Int?) -> Unit)

    fun canRunMobileActions(): Boolean
    fun runMobileAction(requestId: String)
    val activePhoneRequest: String? get() = null
    fun phoneNote(requestId: String): Int? = null
}

/** The card's words, read once. */
internal class AgentRequestStrings(private val context: Context) {
    val authorize: String = context.getString(R.string.chat_request_authorize)
    val reopen: String = context.getString(R.string.chat_request_reopen)
    val decline: String = context.getString(R.string.chat_request_decline)
    val waiting: String = context.getString(R.string.chat_request_waiting_browser)
    val declineFailed: String = context.getString(R.string.chat_request_decline_failed)
    val expired: String = context.getString(R.string.chat_request_expired)
    val cancelled: String = context.getString(R.string.chat_request_cancelled)
    val failed: String = context.getString(R.string.chat_request_failed)
    val setAlarm: String = context.getString(R.string.chat_request_alarm_set)
    val openClock: String = context.getString(R.string.chat_request_alarm_open_clock)
    val retryReceipt: String = context.getString(R.string.chat_request_alarm_retry_receipt)
    val alarmOtherDevice: String = context.getString(R.string.chat_request_alarm_other_device)
    val createOnPhone: String = context.getString(R.string.chat_request_mobile_create)
    val openOnPhone: String = context.getString(R.string.chat_request_mobile_open)
    val mobileOtherDevice: String = context.getString(R.string.chat_request_mobile_other_device)
    private val locale = context.resources.configuration.locales[0]
    private val date = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withLocale(locale).withZone(ZoneId.systemDefault())
    private val day = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale)

    fun title(request: AgentRequest): String = when (val action = request.action) {
        is AgentRequest.AuthorizeAccount -> context.getString(R.string.chat_request_connect_title, providerName(action.provider))
        is AgentRequest.Alarm -> context.getString(R.string.chat_request_alarm_title)
        is AgentRequest.MobileAction -> context.getString(when (val operation = action.operation) {
            is MobileOperation.CalendarEvent -> R.string.chat_request_mobile_calendar
            is MobileOperation.GoogleTask -> R.string.chat_request_mobile_google_task
            is MobileOperation.OpenService -> when (operation.destination) {
                MobileOperation.Destination.TAOBAO_ORDERS -> R.string.chat_request_mobile_taobao_orders
                MobileOperation.Destination.TAOBAO_SEARCH -> R.string.chat_request_mobile_taobao_search
                MobileOperation.Destination.RAILWAY_TICKETS -> R.string.chat_request_mobile_railway
            }
        })
    }

    fun detail(request: AgentRequest): String = when (val action = request.action) {
        is AgentRequest.AuthorizeAccount -> action.reason
        is AgentRequest.Alarm -> listOf(date.format(Instant.ofEpochMilli(action.triggerAt)), action.label)
            .filter(String::isNotBlank).joinToString(" · ")
        is AgentRequest.MobileAction -> when (val operation = action.operation) {
            is MobileOperation.CalendarEvent -> {
                val start = date.format(Instant.ofEpochMilli(operation.startAt))
                val end = date.format(Instant.ofEpochMilli(operation.endAt))
                "${operation.title}\n$start – $end"
            }
            is MobileOperation.GoogleTask -> listOfNotNull(operation.title, operation.due?.let { day.format(LocalDate.parse(it)) })
                .joinToString(" · ")
            is MobileOperation.OpenService -> operation.query.orEmpty()
        }
    }

    /** The receipt's line: how the request ended, and a note after it. */
    fun outcome(request: AgentRequest, shown: AgentRequestShown): String {
        val oauth = request.action as? AgentRequest.AuthorizeAccount
        return when (shown) {
            AgentRequestShown.CONNECTED -> if (oauth == null) failed else
                context.getString(R.string.chat_request_connected, providerName(oauth.provider)) + (oauth.account?.let { " · $it" } ?: "")
            AgentRequestShown.SCHEDULED -> context.getString(R.string.chat_request_alarm_scheduled, detail(request))
            AgentRequestShown.CLOCK_HANDOFF -> context.getString(R.string.chat_request_alarm_clock_sent, detail(request))
            AgentRequestShown.CREATED -> context.getString(R.string.chat_request_mobile_created, detail(request))
            AgentRequestShown.OPENED -> context.getString(R.string.chat_request_mobile_opened)
            AgentRequestShown.UNAVAILABLE -> context.getString(R.string.chat_request_mobile_unavailable)
            AgentRequestShown.UNKNOWN -> context.getString(R.string.chat_request_mobile_unknown)
            AgentRequestShown.DECLINED -> when (request.action) {
                is AgentRequest.Alarm -> context.getString(R.string.chat_request_alarm_declined)
                is AgentRequest.MobileAction -> context.getString(R.string.chat_request_mobile_declined)
                is AgentRequest.AuthorizeAccount -> context.getString(R.string.chat_request_declined, providerName(request.action.provider))
            }
            AgentRequestShown.EXPIRED -> expired
            AgentRequestShown.CANCELLED -> cancelled
            AgentRequestShown.FAILED, AgentRequestShown.OPEN -> failed
        }
    }
}

private fun AgentRequestShown.succeeded() = when (this) {
    AgentRequestShown.CONNECTED, AgentRequestShown.SCHEDULED, AgentRequestShown.CREATED, AgentRequestShown.OPENED -> true
    else -> false
}

/**
 * Request card heights, measured ahead of time from the payload with the question card's own type, so the list
 * knows each row's height before the view loads. An open card is measured as it first shows, before a status line.
 */
internal class AgentRequestCardLayout(
    context: Context,
    private val now: () -> Long = System::currentTimeMillis,
) : ChatCardHeights {
    private val style = QuestionCardStyle(context)
    private val strings = AgentRequestStrings(context)

    override fun bodyHeightPx(message: ChatMessage, rowWidthPx: Int, sideMarginPx: Int): Int? {
        if (message.cardKind != LiveRowKinds.AGENT_REQUEST) return null
        val request = decodeAgentRequest(message.cardPayload) ?: return 0
        val width = (rowWidthPx - sideMarginPx * 2).coerceAtLeast(1)
        val shown = agentRequestShown(request, now())
        return if (shown == AgentRequestShown.OPEN) openHeight(request, width)
        else receiptHeight(request, shown, width)
    }

    fun openHeight(request: AgentRequest, width: Int): Int = with(style) {
        // The account's mark stands beside the title and the reason.
        val mark = dp(MARK_DP)
        val column = width - headPad * 2 - mark - indicatorGap
        var text = prompt.height(strings.title(request), column)
        val detail = strings.detail(request)
        if (detail.isNotBlank()) text += headGap + description.height(detail, column)
        headPad + max(mark, text) + footTop + buttonH + footInset + dp(SHADOW_ROOM_DP)
    }

    fun receiptHeight(request: AgentRequest, shown: AgentRequestShown, width: Int): Int = with(style) {
        val column = width - receiptPadStart - receiptPadEnd - receiptIcon - receiptGap
        val answer = receiptStyle(shown)
        val text = receiptPrompt.height(strings.title(request), column) + receiptLineGap +
            answer.height(strings.outcome(request, shown), column)
        receiptPadV * 2 + max(receiptIconTop(answer) + receiptIcon, text) + dp(SHADOW_ROOM_DP)
    }

    private fun receiptStyle(shown: AgentRequestShown) =
        if (shown.succeeded()) style.receiptAnswer else style.receiptMuted
}

/** The account's mark tile, and the mark in it. */
private const val MARK_DP = 40f
private const val MARK_GLYPH_DP = 22f
/** The shadow xs colour (gray 900, #101828). */
private const val SHADOW_XS = 0xFF101828.toInt()
/** Below the card, the room its shadow xs (0 1 2) takes. */
private const val SHADOW_ROOM_DP = 2f

/** The design's shadow xs (0 1 2, gray 900 at 5%), drawn by the outline's elevation. */
private fun View.shadowXs() {
    elevation = resources.displayMetrics.density
    outlineAmbientShadowColor = SHADOW_XS
    outlineSpotShadowColor = SHADOW_XS
}

internal class AgentRequestCardRenderer(override val viewType: Int) : ChatCardRenderer {
    override val kind = LiveRowKinds.AGENT_REQUEST

    /** A rough height for a page that does not measure the card; the pages that show it use [AgentRequestCardLayout]. */
    override fun bodyHeightDp(message: ChatMessage, cardWidthDp: Float): Float = 72f

    override fun create(context: Context): View = AgentRequestCardView(context)
    override fun bind(view: View, item: PreparedChatMessage) = (view as AgentRequestCardView).bind(item)
    override fun release(view: View) = (view as AgentRequestCardView).release()
}

/**
 * An Agent's request to the person ([LiveRowKinds.AGENT_REQUEST]), in the question card's shell. The server decides
 * how it ends; the card shows what the core says, so every device shows the same ending. Authorizing opens the
 * provider's page in the browser; the provider's verified answer ends the request, and the card becomes its receipt.
 * Declining asks the core. On a phone it says only what is asked and why; a status line shows only after the person
 * acted (the browser is open, or the decline did not go). At its deadline the card closes into its receipt.
 */
@SuppressLint("ViewConstructor")
internal class AgentRequestCardView(
    context: Context,
    private val now: () -> Long = System::currentTimeMillis,
) : FrameLayout(context) {
    private val style = QuestionCardStyle(context)
    private val strings = AgentRequestStrings(context)

    /** The page's way to answer; the adapter gives it. None: an open card's buttons do nothing. */
    var hostOf: () -> AgentRequestCardHost? = { null }

    // ---- The open card ----
    /** The account's mark, on a bordered, lightly shadowed tile beside the title. */
    private val markGlyph = ImageView(context)
    private val mark = FrameLayout(context).apply {
        // A 1dp border and the design's shadow xs (0 1 2, the dark gray at 5%), drawn by the outline's elevation.
        background = GradientDrawable().apply {
            cornerRadius = style.dp(10f).toFloat()
            setColor(style.bgPrimary)
            setStroke(style.dp(1f), style.border)
        }
        shadowXs()
        addView(markGlyph, LayoutParams(style.dp(MARK_GLYPH_DP), style.dp(MARK_GLYPH_DP), Gravity.CENTER))
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val title = text(style.prompt, style.textPrimary)
    private val reason = text(style.description, style.textSecondary)
    private val note = text(style.note, style.textSecondary).apply { setPadding(style.noteSide, 0, style.noteSide, 0) }
    val decline = context.filledButton(strings.decline, R.color.token_bg_quaternary, R.color.token_text_primary)
    val authorize = context.filledButton(strings.authorize, R.color.token_bg_brand_solid, null)
    private val form = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable().apply {
            cornerRadius = style.cardRadius
            setColor(style.cardFill)
            setStroke(style.hairline, style.border)
        }
        shadowXs()
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
            setPadding(style.headPad, style.headPad, style.headPad, 0)
            addView(mark, LinearLayout.LayoutParams(style.dp(MARK_DP), style.dp(MARK_DP)))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(title, matchWidth())
                addView(reason, matchWidth().apply { topMargin = style.headGap })
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = style.indicatorGap })
        })
        addView(note, matchWidth().apply { topMargin = style.noteTop })
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(style.footInset, style.footTop, style.footInset, style.footInset)
            addView(decline, LinearLayout.LayoutParams(0, style.buttonH, 1f))
            addView(authorize, LinearLayout.LayoutParams(0, style.buttonH, 2f).apply { marginStart = style.buttonGap })
        })
    }

    // ---- The receipt ----
    private val receiptGlyph = ImageView(context)
    private val receiptIcon = FrameLayout(context).apply {
        addView(receiptGlyph, LayoutParams(style.receiptGlyph, style.receiptGlyph, Gravity.CENTER))
    }
    private val receiptTitle = text(style.receiptPrompt, style.textSecondary)
    private val receiptOutcome = TextView(context)
    private val receipt = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.TOP
        setPadding(style.receiptPadStart, style.receiptPadV, style.receiptPadEnd, style.receiptPadV)
        background = style.rowBackground(style.cardFill, style.receiptRadius, style.borderSecondary)
        shadowXs()
        addView(receiptIcon, LinearLayout.LayoutParams(style.receiptIcon, style.receiptIcon))
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            addView(receiptTitle, matchWidth())
            addView(receiptOutcome, matchWidth().apply { topMargin = style.receiptLineGap })
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = style.receiptGap })
    }

    private var item: PreparedChatMessage? = null
    private var request: AgentRequest? = null
    private var binding = 0L
    private var declining = false
    private var declineFailed = false
    private var settingAlarm = false
    private var openClock = false
    private var alarmNote: Int? = null
    // Not View.postDelayed, which holds its callbacks until the view is attached.
    private val clock = Handler(Looper.getMainLooper())
    private val tick = Runnable { render() }

    init {
        addView(form)
        addView(receipt)
        form.visibility = GONE
        receipt.visibility = GONE
        authorize.setOnClickListener {
            val current = request ?: return@setOnClickListener
            val host = hostOf() ?: return@setOnClickListener
            if (agentRequestShown(current, now()) != AgentRequestShown.OPEN) return@setOnClickListener
            when (val action = current.action) {
                is AgentRequest.AuthorizeAccount -> {
                    val url = action.authorizationUrl ?: return@setOnClickListener
                    host.opened += current.id
                    host.authorize(url)
                }
                is AgentRequest.Alarm -> {
                    if (!authorize.isEnabled) return@setOnClickListener
                    settingAlarm = true
                    val origin = binding
                    host.setAlarm(current.id, openClock) { note ->
                        if (binding == origin) {
                            settingAlarm = false
                            alarmNote = note
                            render()
                        }
                    }
                }
                is AgentRequest.MobileAction -> {
                    if (!authorize.isEnabled) return@setOnClickListener
                    host.runMobileAction(current.id)
                }
            }
            render()
        }
        decline.setOnClickListener {
            val current = request ?: return@setOnClickListener
            val host = hostOf() ?: return@setOnClickListener
            if (!decline.isEnabled || agentRequestShown(current, now()) != AgentRequestShown.OPEN) return@setOnClickListener
            declining = true
            declineFailed = false
            val origin = binding
            host.decline(current.id) { taken ->
                if (binding != origin) return@decline
                declining = false
                declineFailed = !taken
                render()
            }
            render()
        }
    }

    fun bind(item: PreparedChatMessage) {
        this.item = item
        show(decodeAgentRequest(item.message.cardPayload))
        requestLayout()
    }

    /** Shows [next]: the open card while it waits, its receipt once it ended. */
    fun show(next: AgentRequest?) {
        if (next?.id != request?.id) {
            binding++
            declining = false
            declineFailed = false
            settingAlarm = false
            alarmNote = null
        }
        request = next
        render()
    }

    private fun render() {
        clock.removeCallbacks(tick)
        val current = request
        if (current == null) {
            form.visibility = GONE
            receipt.visibility = GONE
            return
        }
        val at = now()
        val shown = agentRequestShown(current, at)
        if (shown != AgentRequestShown.OPEN) {
            showReceipt(current, shown)
            return
        }
        val host = hostOf()
        val opened = host != null && current.id in host.opened
        title.text = strings.title(current)
        val oauth = current.action as? AgentRequest.AuthorizeAccount
        val alarm = current.action as? AgentRequest.Alarm
        val mobile = current.action as? AgentRequest.MobileAction
        val phoneBusy = host?.activePhoneRequest != null
        val phoneNote = host?.phoneNote(current.id)
        val canRunMobile = mobile != null && host?.canRunMobileActions() == true && (mobile.canRun || mobile.claimedHere)
        openClock = alarm?.canSet == true && host?.canOpenClock(alarm, at) == true
        if (oauth == null) {
            markGlyph.setImageResource(if (mobile?.operation is MobileOperation.OpenService) R.drawable.ic_action_link else R.drawable.ic_history)
            markGlyph.setColorFilter(style.textSecondary)
        } else {
            markGlyph.clearColorFilter()
            markGlyph.setImageDrawable(local.tilde.android.routines.ProviderMarks.drawable(context, oauth.provider))
        }
        val detail = strings.detail(current)
        reason.text = detail
        reason.isVisible = detail.isNotBlank()
        val status = when {
            declineFailed -> strings.declineFailed
            host?.activePhoneRequest == current.id -> context.getString(R.string.chat_request_mobile_working)
            alarmNote != null -> context.getString(alarmNote!!)
            phoneNote != null -> context.getString(phoneNote)
            mobile?.claimedHere == true -> context.getString(R.string.chat_request_mobile_sync_pending)
            mobile != null && !canRunMobile -> strings.mobileOtherDevice
            alarm != null && !alarm.canSet -> strings.alarmOtherDevice
            opened -> strings.waiting
            else -> null
        }
        note.text = status.orEmpty()
        note.isVisible = status != null
        // The deadline closes the card into its receipt.
        current.expiresAt?.let { clock.postDelayed(tick, it - at) }
        authorize.text = when {
            alarmNote == R.string.chat_request_alarm_sync_pending || phoneNote == R.string.chat_request_alarm_sync_pending ||
                mobile?.claimedHere == true || phoneNote == R.string.chat_request_mobile_sync_pending -> strings.retryReceipt
            mobile?.operation is MobileOperation.OpenService -> strings.openOnPhone
            mobile != null -> strings.createOnPhone
            openClock -> strings.openClock
            alarm != null -> strings.setAlarm
            opened -> strings.reopen
            else -> strings.authorize
        }
        authorize.isEnabled = host != null && !declining && when {
            mobile != null -> canRunMobile && !phoneBusy
            alarm != null -> alarm.canSet && !settingAlarm && !phoneBusy &&
                alarmNote != R.string.chat_request_alarm_check_clock && phoneNote != R.string.chat_request_alarm_check_clock
            else -> oauth?.authorizationUrl != null
        }
        authorize.alpha = if (authorize.isEnabled) 1f else DISABLED_ALPHA
        decline.isEnabled = host != null && !declining && !settingAlarm && host.activePhoneRequest != current.id &&
            alarm?.claimedHere != true && mobile?.claimedHere != true
        decline.alpha = if (decline.isEnabled) 1f else DISABLED_ALPHA
        receipt.visibility = GONE
        if (form.visibility != VISIBLE) {
            form.visibility = VISIBLE
            requestLayout()
        }
    }

    private fun showReceipt(current: AgentRequest, shown: AgentRequestShown) {
        val wasOpen = form.isVisible
        form.visibility = GONE
        receipt.visibility = VISIBLE
        receiptTitle.text = strings.title(current)
        val connected = shown.succeeded()
        (if (connected) style.receiptAnswer else style.receiptMuted).applyTo(receiptOutcome)
        receiptOutcome.setTextColor(if (connected) style.textPrimary else style.textSecondary)
        receiptOutcome.text = strings.outcome(current, shown)
        receiptIcon.layoutParams = (receiptIcon.layoutParams as LinearLayout.LayoutParams).apply {
            topMargin = style.receiptIconTop(if (connected) style.receiptAnswer else style.receiptMuted)
        }
        receiptIcon.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(if (connected) style.brand else style.bgTertiary)
        }
        receiptGlyph.setImageResource(when (shown) {
            AgentRequestShown.CONNECTED, AgentRequestShown.SCHEDULED, AgentRequestShown.CREATED, AgentRequestShown.OPENED ->
                R.drawable.ic_composer_check
            AgentRequestShown.DECLINED -> R.drawable.ic_action_cross_small
            AgentRequestShown.EXPIRED, AgentRequestShown.CLOCK_HANDOFF -> R.drawable.ic_history
            else -> R.drawable.ic_arrow_rotate_cw
        })
        receiptGlyph.setColorFilter(if (connected) style.onBrand else style.textTertiary)
        receipt.contentDescription = "${receiptTitle.text}\n${receiptOutcome.text}"
        // The deadline passed on screen: the open card closes into its receipt.
        if (wasOpen) requestLayout()
    }

    /** The receipt's line when the card is closed, or null while it is open; for tests. */
    internal val receiptLine: CharSequence? get() = if (receipt.isVisible) receiptOutcome.text else null

    /** The open card's status line, or null; for tests. */
    internal val noteShown: CharSequence? get() = note.text.takeIf { form.isVisible && note.isVisible }

    fun release() {
        binding++
        request = null
        clock.removeCallbacks(tick)
    }

    fun refreshPhoneActions() = render()

    override fun onDetachedFromWindow() {
        clock.removeCallbacks(tick)
        super.onDetachedFromWindow()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        render()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val current = item
        val side = current?.sideMarginPx ?: 0
        val top = current?.topMarginPx ?: 0
        val content = shown()
        if (content == null) {
            setMeasuredDimension(width, top)
            return
        }
        content.measure(MeasureSpec.makeMeasureSpec((width - side * 2).coerceAtLeast(0), MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
        // Room under the card for its shadow, which the row would otherwise cut off.
        setMeasuredDimension(width, top + content.measuredHeight + style.dp(SHADOW_ROOM_DP))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val content = shown() ?: return
        val left = item?.sideMarginPx ?: 0
        val top = item?.topMarginPx ?: 0
        content.layout(left, top, left + content.measuredWidth, top + content.measuredHeight)
    }

    private fun shown(): View? = when {
        form.isVisible -> form
        receipt.isVisible -> receipt
        else -> null
    }

    private fun text(type: QuestionText, color: Int) = TextView(context).apply {
        type.applyTo(this)
        setTextColor(color)
    }

    private fun matchWidth() =
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)

    private companion object {
        const val DISABLED_ALPHA = 0.5f
    }
}
