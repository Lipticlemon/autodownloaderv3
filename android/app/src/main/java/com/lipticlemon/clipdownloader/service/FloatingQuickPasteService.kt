package com.lipticlemon.clipdownloader.service

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Switch
import android.widget.TextView
import androidx.core.app.NotificationCompat
import com.lipticlemon.clipdownloader.ClipDownloaderApp
import com.lipticlemon.clipdownloader.MainActivity
import com.lipticlemon.clipdownloader.engine.AppLogic
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * True native Android Floating Quick-Paste Window (`SYSTEM_ALERT_WINDOW`)
 * that stays on top of YouTube, TikTok, Instagram, X, and Twitch.
 * Mirrors every control from Windows v2 `floatingWindow.ts`:
 * - Draggable collapsed floating bubble <-> expanded Quick-Paste panel
 * - Paste & Download (1-tap clipboard extraction + auto-queue)
 * - Manual URL field + Download + Cancel
 * - Active Folder Slot cycler
 * - Format selector (Best / 1080p / 720p / MP3)
 * - Auto-download on paste toggle
 * - Live progress bar + status line
 * - Return to full app button
 */
class FloatingQuickPasteService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var stateJob: Job? = null
    private var windowManager: WindowManager? = null
    private var rootView: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var isExpanded = true

    private var statusLabel: TextView? = null
    private var progressBar: ProgressBar? = null
    private var slotBtn: Button? = null
    private var formatBtn: Button? = null
    private var cancelBtn: Button? = null
    private var urlInput: EditText? = null
    private var autoSwitch: Switch? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }

        val notif = buildOverlayNotification()
        val started = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(OVERLAY_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(OVERLAY_NOTIF_ID, notif)
            }
        }.isSuccess
        if (!started) {
            stopSelf()
            return
        }

        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        DownloadCoordinator.setFloatingRunning(true)
        renderWindow(expanded = true)

        stateJob = serviceScope.launch {
            DownloadCoordinator.state.collectLatest { st ->
                updateUiFromState(st)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stateJob?.cancel()
        serviceScope.cancel()
        removeCurrentView()
        DownloadCoordinator.setFloatingRunning(false)
        super.onDestroy()
    }

    private fun removeCurrentView() {
        rootView?.let { v ->
            runCatching { windowManager?.removeView(v) }
        }
        rootView = null
    }

    private fun dp(value: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value.toFloat(),
        resources.displayMetrics,
    ).toInt()

    private fun roundedBg(fillHex: String, strokeHex: String, radiusDp: Int): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(fillHex))
            setStroke(dp(1), Color.parseColor(strokeHex))
        }

    @SuppressLint("ClickableViewAccessibility")
    private fun renderWindow(expanded: Boolean) {
        val prevX = layoutParams?.x ?: dp(16)
        val prevY = layoutParams?.y ?: dp(120)
        removeCurrentView()
        isExpanded = expanded

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val flags = if (expanded) {
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
        } else {
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        }

        val params = WindowManager.LayoutParams(
            if (expanded) dp(312) else WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            flags,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prevX
            y = prevY
        }
        layoutParams = params

        val view = if (expanded) buildExpandedPanel(params) else buildCollapsedBubble(params)
        rootView = view
        val added = runCatching { windowManager?.addView(view, params) }.isSuccess
        if (!added) {
            rootView = null
            stopSelf()
            return
        }
        updateUiFromState(DownloadCoordinator.state.value)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun buildCollapsedBubble(params: WindowManager.LayoutParams): View {
        val bubble = TextView(this).apply {
            text = "CD"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#635BFF"))
                setStroke(dp(2), Color.parseColor("#FFFFFF"))
            }
            width = dp(54)
            height = dp(54)
            elevation = dp(8).toFloat()
        }

        var startX = 0
        var startY = 0
        var touchX = 0f
        var touchY = 0f
        var moved = false

        bubble.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    startX = params.x
                    startY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - touchX).toInt()
                    val dy = (event.rawY - touchY).toInt()
                    if (abs(dx) > 8 || abs(dy) > 8) moved = true
                    params.x = startX + dx
                    params.y = startY + dy
                    runCatching { windowManager?.updateViewLayout(bubble, params) }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) renderWindow(expanded = true)
                    true
                }
                else -> false
            }
        }
        return bubble
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun buildExpandedPanel(params: WindowManager.LayoutParams): View {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#131622", "#2D334A", 16)
            setPadding(dp(12), dp(10), dp(12), dp(12))
            elevation = dp(10).toFloat()
        }

        // Draggable header bar
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(8))
        }
        val title = TextView(this).apply {
            text = "Clip Downloader · Quick Paste"
            setTextColor(Color.parseColor("#F4F6FB"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val minBtn = makeSmallChipButton("—") { renderWindow(expanded = false) }
        val fullBtn = makeSmallChipButton("App") {
            startActivity(
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                }
            )
            renderWindow(expanded = false)
        }
        val closeBtn = makeSmallChipButton("✕") { stopSelf() }

        header.addView(title)
        header.addView(minBtn)
        header.addView(fullBtn)
        header.addView(closeBtn)

        var startX = 0
        var startY = 0
        var touchX = 0f
        var touchY = 0f
        header.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    startX = params.x
                    startY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    params.x = startX + (event.rawX - touchX).toInt()
                    params.y = startY + (event.rawY - touchY).toInt()
                    runCatching { windowManager?.updateViewLayout(container, params) }
                    true
                }
                else -> false
            }
        }
        container.addView(header)

        // URL Input
        val input = EditText(this).apply {
            hint = "Paste YouTube, TikTok, Instagram link..."
            setHintTextColor(Color.parseColor("#7E87A3"))
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            isSingleLine = true
            background = roundedBg("#0C0E17", "#2B3148", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }
        urlInput = input
        container.addView(input)

        // Primary action row: Paste & Download + Download + Cancel
        val actionsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(8), 0, dp(6))
        }
        val pasteGoBtn = Button(this).apply {
            text = "Paste & Go"
            isAllCaps = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), 0, dp(6), 0)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            background = roundedBg("#635BFF", "#7C75FF", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1.2f).apply { rightMargin = dp(6) }
            setOnClickListener {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val clipText = cm?.primaryClip?.getItemAt(0)?.coerceToText(this@FloatingQuickPasteService)?.toString().orEmpty()
                val extracted = AppLogic.extractFirstDownloadableUrl(clipText)
                if (extracted == null) {
                    statusLabel?.text = "No valid video URL found in clipboard."
                } else {
                    input.setText(extracted)
                    if (DownloadCoordinator.state.value.settings.ui.floatingAutoDownload) {
                        DownloadCoordinator.enqueueDownloads(this@FloatingQuickPasteService, extracted)
                        input.setText("")
                    } else {
                        statusLabel?.text = "Link pasted. Tap Download."
                    }
                }
            }
        }
        val dlBtn = Button(this).apply {
            text = "Download"
            isAllCaps = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), 0, dp(6), 0)
            setTextColor(Color.parseColor("#E8ECF8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            background = roundedBg("#1F2438", "#353D5A", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f)
            setOnClickListener {
                val text = input.text?.toString().orEmpty()
                val res = DownloadCoordinator.enqueueDownloads(this@FloatingQuickPasteService, text)
                if (res.isSuccess) input.setText("")
            }
        }
        val stopBtn = Button(this).apply {
            text = "Stop"
            isAllCaps = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), 0, dp(6), 0)
            setTextColor(Color.parseColor("#FFD1D6"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            background = roundedBg("#3A1B24", "#7D2C40", 10)
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(dp(58), dp(40)).apply { leftMargin = dp(6) }
            setOnClickListener { DownloadCoordinator.cancelActiveDownload() }
        }
        cancelBtn = stopBtn
        actionsRow.addView(pasteGoBtn)
        actionsRow.addView(dlBtn)
        actionsRow.addView(stopBtn)
        container.addView(actionsRow)

        // Slot + Format quick selectors
        val selectorsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, 0, 0, dp(6))
        }
        val sBtn = Button(this).apply {
            isAllCaps = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(8), 0, dp(8), 0)
            setTextColor(Color.parseColor("#D4DBEE"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            background = roundedBg("#1A1F30", "#2E3650", 8)
            layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f).apply { rightMargin = dp(6) }
            setOnClickListener {
                val s = DownloadCoordinator.state.value.settings
                val nextSlot = (s.activeSlot + 1) % 5
                DownloadCoordinator.updateSettings(s.copy(activeSlot = nextSlot))
            }
        }
        val fBtn = Button(this).apply {
            isAllCaps = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(8), 0, dp(8), 0)
            setTextColor(Color.parseColor("#D4DBEE"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            background = roundedBg("#1A1F30", "#2E3650", 8)
            layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f)
            setOnClickListener {
                val s = DownloadCoordinator.state.value.settings
                // Cycle: Best -> 1080p -> 720p -> MP3 Audio -> Best
                val next = when {
                    s.audioOnly -> s.copy(audioOnly = false, quality = 0)
                    s.quality == 0 -> s.copy(audioOnly = false, quality = 1)
                    s.quality == 1 -> s.copy(audioOnly = false, quality = 2)
                    else -> s.copy(audioOnly = true)
                }
                DownloadCoordinator.updateSettings(next)
            }
        }
        slotBtn = sBtn
        formatBtn = fBtn
        selectorsRow.addView(sBtn)
        selectorsRow.addView(fBtn)
        container.addView(selectorsRow)

        // Auto-download on paste toggle
        val autoToggle = Switch(this).apply {
            text = "Auto-download on paste"
            setTextColor(Color.parseColor("#B6C0DB"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setOnCheckedChangeListener { _, checked ->
                val s = DownloadCoordinator.state.value.settings
                if (s.ui.floatingAutoDownload != checked) {
                    DownloadCoordinator.updateSettings(s.copy(ui = s.ui.copy(floatingAutoDownload = checked)))
                }
            }
        }
        autoSwitch = autoToggle
        container.addView(autoToggle)

        // Progress bar + status
        val prog = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(6)).apply {
                topMargin = dp(6)
            }
        }
        val status = TextView(this).apply {
            text = "Ready over any app"
            setTextColor(Color.parseColor("#9BA6C4"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(0, dp(4), 0, 0)
        }
        progressBar = prog
        statusLabel = status
        container.addView(prog)
        container.addView(status)

        return container
    }

    private fun makeSmallChipButton(label: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(Color.parseColor("#DCE2F5"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setPadding(dp(8), 0, dp(8), 0)
            minWidth = dp(34)
            minimumWidth = dp(34)
            background = roundedBg("#22283C", "#343D59", 8)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(30)).apply {
                leftMargin = dp(4)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun updateUiFromState(st: CoordinatorState) {
        if (!isExpanded) return
        val s = st.settings
        val activeSlotName = s.folderNames.getOrElse(s.activeSlot) { "Default" }
        slotBtn?.text = "Slot: $activeSlotName"
        formatBtn?.text = if (s.audioOnly) {
            "Format: MP3 Audio"
        } else {
            val qLabel = when (s.quality) {
                1 -> "1080p"
                2 -> "720p"
                else -> "Best"
            }
            "Format: $qLabel"
        }
        autoSwitch?.isChecked = s.ui.floatingAutoDownload
        progressBar?.progress = st.progress.percent.toInt().coerceIn(0, 100)
        cancelBtn?.visibility = if (st.progress.isActive) View.VISIBLE else View.GONE
        statusLabel?.text = when {
            st.progress.isActive -> "${st.progress.stage} ${st.progress.percent.toInt()}% · ${st.progress.detail}"
            !st.lastError.isNullOrBlank() -> st.lastError
            !st.toastMessage.isNullOrBlank() -> st.toastMessage
            else -> "Ready · Drag header to move"
        }
    }

    private fun buildOverlayNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stopIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, FloatingQuickPasteService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, ClipDownloaderApp.CHANNEL_OVERLAY)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentTitle("Floating Quick-Paste Active")
            .setContentText("Float over YouTube, TikTok, or Instagram to grab clips.")
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Close Overlay", stopIntent)
            .build()
    }

    companion object {
        private const val OVERLAY_NOTIF_ID = 4102
        const val ACTION_STOP = "com.lipticlemon.clipdownloader.ACTION_STOP_FLOATING"
    }
}
