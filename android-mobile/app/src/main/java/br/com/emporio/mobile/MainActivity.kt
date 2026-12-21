package br.com.emporio.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : ComponentActivity() {
    private val cameraPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            if (pairingQrMode) startCamera() else requestScannerStart()
        } else {
            statusView?.text = "A permissão da câmera é necessária para ler as etiquetas."
        }
    }

    private val networkExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val cameraExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val heartbeatExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private val frameInFlight = AtomicBoolean(false)

    private val barcodeScanner: BarcodeScanner by lazy {
        val options = BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_CODE_128, Barcode.FORMAT_QR_CODE)
            .build()
        BarcodeScanning.getClient(options)
    }
    private val textRecognizer: TextRecognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    private var baseUrl: String? = null
    private var bearerToken: String? = null
    private var cameraProvider: ProcessCameraProvider? = null
    private var previewView: PreviewView? = null
    private var statusView: TextView? = null
    private var connectionView: TextView? = null
    private var heartbeatTask: ScheduledFuture<*>? = null
    @Volatile private var connectionActive = false
    private var resultView: TextView? = null
    private var sendButton: Button? = null
    private var barcodeValue: String? = null
    @Volatile private var scanMode: String = "WEIGHT"
    private var weightLabelView: TextView? = null
    private var weightModeButton: Button? = null
    private var unitModeButton: Button? = null
    private var recognizedText: String? = null
    private var lastScanId: String? = null
    @Volatile private var captureReady = false
    @Volatile private var pairingQrMode = false
    @Volatile private var sending = false
    @Volatile private var destroyed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = Color.rgb(24, 75, 52)
        window.navigationBarColor = Color.rgb(247, 247, 238)
        window.decorView.systemUiVisibility = 0
        buildPairingScreen()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private val forest = Color.rgb(24, 75, 52)
    private val leaf = Color.rgb(53, 120, 76)
    private val cream = Color.rgb(247, 247, 238)
    private val ink = Color.rgb(35, 49, 39)
    private val muted = Color.rgb(91, 108, 94)

    private fun rounded(color: Int, stroke: Int? = null): GradientDrawable = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(16).toFloat()
        if (stroke != null) setStroke(dp(1), stroke)
    }

    private fun baseColumn(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(18), dp(20), dp(18), dp(24))
        setBackgroundColor(cream)
    }

    private fun text(value: String, size: Float, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(ink)
            includeFontPadding = true
            setLineSpacing(dp(2).toFloat(), 1f)
            if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        }

    private fun field(hintText: String, inputTypeValue: Int): EditText =
        EditText(this).apply {
            hint = hintText
            inputType = inputTypeValue
            textSize = 16f
            setSingleLine(true)
            setTextColor(ink)
            setHintTextColor(muted)
            setPadding(dp(14), dp(8), dp(14), dp(8))
            background = rounded(Color.WHITE, Color.rgb(218, 226, 215))
        }

    private fun actionButton(label: String): Button = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 15f
        setTextColor(Color.WHITE)
        background = rounded(leaf)
        stateListAnimator = null
        minHeight = dp(52)
        setPadding(dp(16), dp(8), dp(16), dp(8))
    }

    private fun buildPairingScreen() {
        pairingQrMode = false
        val content = baseColumn()
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(20), dp(18), dp(20))
            background = rounded(forest)
        }
        hero.addView(text("EMPÓRIO NATURAL", 13f, true).apply { setTextColor(Color.rgb(207, 231, 192)) })
        hero.addView(text("Leitor de etiquetas", 25f, true).apply {
            setTextColor(Color.WHITE)
            setPadding(0, dp(5), 0, dp(7))
        })
        hero.addView(text("Conecte o celular ao PDV e leia etiquetas de produtos a granel com praticidade.", 15f).apply {
            setTextColor(Color.rgb(238, 246, 235))
        })
        content.addView(hero, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(18) })

        val scanQr = actionButton("Escanear QR Code para conectar")
        content.addView(scanQr, LinearLayout.LayoutParams(-1, dp(56)).apply { bottomMargin = dp(18) })
        scanQr.setOnClickListener { buildQrScanScreen() }

        val manualCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(16))
            background = rounded(Color.WHITE, Color.rgb(226, 231, 218))
        }
        manualCard.addView(text("Conexão manual", 18f, true).apply { setPadding(0, 0, 0, dp(4)) })
        manualCard.addView(text("Se preferir, informe os dados exibidos no computador.", 13f).apply {
            setTextColor(muted)
            setPadding(0, 0, 0, dp(14))
        })
        val hostInput = field("Ex.: 192.168.0.10:45678", InputType.TYPE_CLASS_TEXT)
        val pinInput = field("Código temporário de 6 dígitos", InputType.TYPE_CLASS_NUMBER)
        manualCard.addView(text("Endereço do PDV", 14f, true))
        manualCard.addView(hostInput, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(5); bottomMargin = dp(12) })
        manualCard.addView(text("Código de pareamento", 14f, true))
        manualCard.addView(pinInput, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(5); bottomMargin = dp(14) })
        val connect = actionButton("Conectar ao PDV")
        manualCard.addView(connect, LinearLayout.LayoutParams(-1, dp(52)))
        val status = text("O código temporário expira em 5 minutos.", 13f).apply {
            setTextColor(muted)
            setPadding(0, dp(12), 0, 0)
        }
        manualCard.addView(status)
        content.addView(manualCard)

        connect.setOnClickListener {
            val host = hostInput.text.toString().trim()
            val pin = pinInput.text.toString().trim()
            if (!validHost(host)) {
                status.text = "Informe o IPv4 e a porta exibidos no PDV."
                return@setOnClickListener
            }
            if (!pin.matches(Regex("\\d{6}"))) {
                status.text = "O código deve conter exatamente 6 dígitos."
                return@setOnClickListener
            }
            connect.isEnabled = false
            status.text = "Conectando..."
            val target = "http://$host"
            networkExecutor.execute {
                try {
                    val (code, body) = request(
                        "$target/pair",
                        "POST",
                        JSONObject().put("code", pin).put("deviceName", android.os.Build.MODEL),
                        null
                    )
                    runOnUiThread {
                        connect.isEnabled = true
                        if (code == 200 && body.optString("token").isNotBlank()) {
                            baseUrl = target
                            bearerToken = body.getString("token")
                            startHeartbeat(target, bearerToken!!)
                            showCameraScreen()
                        } else {
                            status.text = when (body.optString("error")) {
                                "INVALID_PAIRING_CODE" -> "Código incorreto. Confira o código exibido no PDV."
                                "PAIRING_UNAVAILABLE" -> "Código expirado ou pareamento já utilizado. Gere outro no PDV."
                                "RATE_LIMITED" -> "Muitas tentativas. Aguarde um minuto."
                                else -> "Não foi possível parear (HTTP $code)."
                            }
                        }
                    }
                } catch (error: Exception) {
                    runOnUiThread {
                        connect.isEnabled = true
                        status.text = "Falha de conexão: ${error.message ?: "verifique o Wi-Fi e o endereço"}"
                    }
                }
            }
        }

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = true
            setPadding(0, 0, 0, dp(12))
            addView(content)
        }
        setContentView(scroll)
    }

    private fun buildQrScanScreen() {
        pairingQrMode = true
        val root = baseColumn()
        val header = text("Conectar ao Empório PDV", 22f, true).apply {
            setTextColor(forest)
            setPadding(0, 0, 0, dp(6))
        }
        root.addView(header)
        val status = text("Aponte a câmera para o QR Code exibido no PDV.", 15f)
        root.addView(status.apply { setTextColor(muted); setPadding(0, dp(6), 0, dp(12)) })
        previewView = PreviewView(this).apply {
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        root.addView(previewView, LinearLayout.LayoutParams(-1, 0, 1f))
        val manual = actionButton("Voltar para conexão manual")
        root.addView(manual, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(12) })
        manual.setOnClickListener {
            pairingQrMode = false
            cameraProvider?.unbindAll()
            buildPairingScreen()
        }
        statusView = status
        setContentView(root)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun pairFromQr(raw: String) {
        if (!pairingQrMode || sending) return
        val payload = try { JSONObject(raw) } catch (_: Exception) { return }
        if (payload.optInt("version") != 1) return
        val url = payload.optString("url")
        val code = payload.optString("code")
        val uri = try { java.net.URI(url) } catch (_: Exception) { return }
        val host = uri.host ?: return
        val port = uri.port
        if (uri.scheme != "http" || uri.path.isNotEmpty() || uri.query != null || uri.userInfo != null ||
            !validPrivateIpv4(host) || port !in 1..65535 || !code.matches(Regex("\\d{6}"))) {
            runOnUiThread { statusView?.text = "QR Code inválido. Gere um novo código no PDV." }
            return
        }
        sending = true
        runOnUiThread { statusView?.text = "Conectando ao PDV..." }
        val target = url
        networkExecutor.execute {
            try {
                val (httpCode, body) = request(
                    "$target/pair", "POST",
                    JSONObject().put("code", code).put("deviceName", android.os.Build.MODEL), null
                )
                runOnUiThread {
                    sending = false
                    pairingQrMode = false
                    if (httpCode == 200 && body.optString("token").isNotBlank()) {
                        baseUrl = target
                        bearerToken = body.getString("token")
                        startHeartbeat(target, bearerToken!!)
                        cameraProvider?.unbindAll()
                        showCameraScreen()
                    } else {
                        statusView?.text = when (body.optString("error")) {
                            "INVALID_PAIRING_CODE" -> "Código inválido. Gere um novo QR Code no PDV."
                            "PAIRING_UNAVAILABLE" -> "QR Code expirado ou já utilizado. Gere outro no PDV."
                            "RATE_LIMITED" -> "Muitas tentativas. Aguarde um minuto."
                            else -> "Não foi possível parear (HTTP $httpCode)."
                        }
                    }
                }
            } catch (error: Exception) {
                runOnUiThread {
                    sending = false
                    statusView?.text = "Falha de conexão: ${error.message ?: "verifique se ambos estão no mesmo Wi-Fi"}"
                }
            }
        }
    }

    private fun validPrivateIpv4(value: String): Boolean {
        if (!Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$").matches(value)) return false
        val parts = value.split(".").mapNotNull { it.toIntOrNull() }
        return parts.size == 4 && parts.all { it in 0..255 } &&
            (parts[0] == 10 || (parts[0] == 172 && parts[1] in 16..31) || (parts[0] == 192 && parts[1] == 168))
    }

    private fun validHost(value: String): Boolean {
        val match = Regex("^(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{1,5})$").matchEntire(value) ?: return false
        val octets = match.groupValues[1].split(".").mapNotNull { it.toIntOrNull() }
        val port = match.groupValues[2].toIntOrNull() ?: return false
        return octets.size == 4 && octets.all { it in 0..255 } && port in 1..65535
    }

    private var weightInput: EditText? = null
    private var scannerButton: Button? = null

    private fun showCameraScreen() {
        pairingQrMode = false
        captureReady = false
        val root = baseColumn().apply { setPadding(dp(14), dp(12), dp(14), dp(18)) }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(12))
            background = rounded(forest)
        }
        header.addView(text("EMPÓRIO NATURE", 12f, true).apply { setTextColor(Color.rgb(207, 231, 192)) })
        header.addView(text("Leitor de etiquetas", 20f, true).apply { setTextColor(Color.WHITE); setPadding(0, dp(3), 0, 0) })
        root.addView(header, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })

        statusView = text("Conectado ao PDV. Toque em Iniciar scanner para ler uma etiqueta.", 14f)
        root.addView(statusView!!.apply { setTextColor(muted); setPadding(0, dp(4), 0, dp(8)) })
        connectionView = text("Verificando conex?o com o PDV...", 13f, true).apply {
            setTextColor(muted)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            background = rounded(Color.WHITE, Color.rgb(218, 226, 215))
        }
        root.addView(connectionView, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })

        previewView = PreviewView(this).apply {
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
            scaleType = PreviewView.ScaleType.FILL_CENTER
            setBackgroundColor(Color.rgb(31, 43, 35))
        }
        root.addView(previewView, LinearLayout.LayoutParams(-1, dp(190)).apply { bottomMargin = dp(6) })

        root.addView(text("Modo de leitura", 14f, true).apply { setPadding(0, dp(4), 0, dp(5)) })
        val modeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        weightModeButton = actionButton("Etiqueta + gramas").apply { setOnClickListener { setScanMode("WEIGHT") } }
        unitModeButton = actionButton("Somente unidade").apply { setOnClickListener { setScanMode("UNIT") } }
        modeRow.addView(weightModeButton, LinearLayout.LayoutParams(0, dp(46), 1f).apply { rightMargin = dp(5) })
        modeRow.addView(unitModeButton, LinearLayout.LayoutParams(0, dp(46), 1f).apply { leftMargin = dp(5) })
        root.addView(modeRow, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
        setScanMode("WEIGHT")

        scannerButton = actionButton("Iniciar scanner").apply {
            setOnClickListener { requestScannerStart() }
        }
        root.addView(scannerButton, LinearLayout.LayoutParams(-1, dp(50)).apply { bottomMargin = dp(8) })

        resultView = text("Nenhuma etiqueta capturada.", 13f)
        root.addView(resultView!!.apply {
            setTextColor(ink)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = rounded(Color.WHITE, Color.rgb(226, 231, 218))
        }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })

        weightLabelView = text("Peso da etiqueta (gramas)", 14f, true).apply { setPadding(0, 0, 0, dp(4)) }
        root.addView(weightLabelView)
        weightInput = field("Ex.: 516", InputType.TYPE_CLASS_NUMBER)
        weightInput?.setText("")
        root.addView(weightInput, LinearLayout.LayoutParams(-1, dp(52)).apply { bottomMargin = dp(8) })
        weightInput?.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) {
                val grams = text?.toString()?.trim()?.toIntOrNull()
                sendButton?.isEnabled = captureReady && scanMode == "WEIGHT" && grams != null && grams in 1..1_000_000 && !sending
            }
            override fun afterTextChanged(editable: android.text.Editable?) = Unit
        })

        sendButton = actionButton("Enviar leitura ao PDV").apply {
            isEnabled = false
            setOnClickListener { sendCurrentScan() }
        }
        root.addView(sendButton, LinearLayout.LayoutParams(-1, dp(50)).apply { bottomMargin = dp(6) })

        val cancel = actionButton("Cancelar leitura").apply {
            setTextColor(forest)
            background = rounded(Color.WHITE, Color.rgb(190, 207, 190))
            isEnabled = false
            setOnClickListener { discardCapture() }
        }
        root.addView(cancel, LinearLayout.LayoutParams(-1, dp(48)))
        cancelButton = cancel

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = true
            addView(root)
        }
        setContentView(scroll)
        stopCamera()
    }

    private var cancelButton: Button? = null

    private fun setScanMode(mode: String) {
        if (captureReady || sending || !barcodeValue.isNullOrBlank()) return
        scanMode = mode
        val weightMode = mode == "WEIGHT"
        weightModeButton?.apply { alpha = if (weightMode) 1f else 0.62f; text = if (weightMode) "? Etiqueta + gramas" else "Etiqueta + gramas" }
        unitModeButton?.apply { alpha = if (!weightMode) 1f else 0.62f; text = if (!weightMode) "? Somente unidade" else "Somente unidade" }
        weightLabelView?.visibility = if (weightMode) android.view.View.VISIBLE else android.view.View.GONE
        weightInput?.visibility = if (weightMode) android.view.View.VISIBLE else android.view.View.GONE
        sendButton?.visibility = if (weightMode) android.view.View.VISIBLE else android.view.View.GONE
        statusView?.text = if (weightMode) "Modo gramas: o peso reconhecido ser? enviado automaticamente." else "Modo unidade: leia o c?digo de barras para adicionar uma unidade automaticamente."
    }

    private fun requestScannerStart() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            scannerButton?.text = "Parar scanner"
            scannerButton?.setOnClickListener { stopCamera(); scannerButton?.text = "Iniciar scanner"; scannerButton?.setOnClickListener { requestScannerStart() }; statusView?.text = "Scanner pausado." }
            startCamera()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun stopCamera() {
        cameraProvider?.unbindAll()
        if (!pairingQrMode) {
            scannerButton?.text = "Iniciar scanner"
            scannerButton?.setOnClickListener { requestScannerStart() }
            if (!captureReady && scanMode == "WEIGHT" && !barcodeValue.isNullOrBlank() && !sending) {
                captureReady = true
                weightInput?.setText("")
                cancelButton?.isEnabled = true
                statusView?.text = "C?digo preservado. Informe as gramas manualmente ou cancele para ler novamente."
            }
        }
    }

    private fun discardCapture() {
        if (sending) return
        stopCamera()
        clearCapture()
        weightInput?.setText("")
        cancelButton?.isEnabled = false
        statusView?.text = "Leitura descartada. Toque em Iniciar scanner para tentar novamente."
    }

    private fun startCamera() {
        if (destroyed || previewView == null) return
        val providerFuture = ProcessCameraProvider.getInstance(this)
        providerFuture.addListener({
            try {
                val provider = providerFuture.get()
                cameraProvider = provider
                val preview = Preview.Builder().build().also {
                    it.setSurfaceProvider(previewView?.surfaceProvider)
                }
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(cameraExecutor, ::analyzeFrame)
                provider.unbindAll()
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
            } catch (error: Exception) {
                runOnUiThread { statusView?.text = "Não foi possível iniciar a câmera: ${error.message}" }
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun textForBarcode(result: com.google.mlkit.vision.text.Text, barcode: Barcode): String {
        val barcodeBox = barcode.boundingBox ?: return result.text
        val horizontalMargin = (barcodeBox.width() * 0.35f).toInt()
        val verticalAbove = (barcodeBox.height() * 6f).toInt()
        val verticalBelow = (barcodeBox.height() * 2f).toInt()
        return result.textBlocks.flatMap { it.lines }
            .filter { line ->
                val box = line.boundingBox ?: return@filter false
                val lineCenterX = (box.left + box.right) / 2
                val lineCenterY = (box.top + box.bottom) / 2
                lineCenterX in (barcodeBox.left - horizontalMargin)..(barcodeBox.right + horizontalMargin) &&
                    lineCenterY in (barcodeBox.top - verticalAbove)..(barcodeBox.bottom + verticalBelow)
            }
            .sortedBy { it.boundingBox?.top ?: 0 }
            .joinToString("\\n") { it.text }
            .ifBlank { result.text }
    }

    @androidx.annotation.OptIn(markerClass = [ExperimentalGetImage::class])
    private fun analyzeFrame(proxy: ImageProxy) {
        if (captureReady || !frameInFlight.compareAndSet(false, true)) {
            proxy.close()
            return
        }
        val mediaImage = proxy.image
        if (mediaImage == null) {
            proxy.close()
            frameInFlight.set(false)
            return
        }

        val input = InputImage.fromMediaImage(mediaImage, proxy.imageInfo.rotationDegrees)
        val barcodeTask = barcodeScanner.process(input)
        val textTask = textRecognizer.process(input)

        Tasks.whenAllComplete(barcodeTask, textTask).addOnCompleteListener {
            try {
                if (pairingQrMode) {
                    val qrPayload = if (barcodeTask.isSuccessful) {
                        barcodeTask.result.firstOrNull { it.format == Barcode.FORMAT_QR_CODE }?.rawValue
                    } else null
                    if (!qrPayload.isNullOrBlank()) pairFromQr(qrPayload)
                    return@addOnCompleteListener
                }
                val barcodeCandidate = if (barcodeTask.isSuccessful) {
                    barcodeTask.result.firstOrNull {
                        (it.format == Barcode.FORMAT_EAN_13 && it.rawValue?.length == 13) ||
                            (it.format == Barcode.FORMAT_EAN_8 && it.rawValue?.length == 8) ||
                            (it.format == Barcode.FORMAT_UPC_A && it.rawValue?.length == 12) ||
                            (it.format == Barcode.FORMAT_CODE_128 &&
                                it.rawValue?.matches(Regex("\\d{6,32}")) == true)
                    }
                } else null
                val barcode = barcodeCandidate?.rawValue
                val textResult = if (textTask.isSuccessful && barcodeCandidate != null) {
                    textForBarcode(textTask.result, barcodeCandidate)
                } else ""
                if (barcodeValue == null && barcode != null) barcodeValue = barcode
                if (textResult.isNotBlank() && (recognizedText.isNullOrBlank() ||
                    (extractWeightGrams(recognizedText.orEmpty()) == null && extractWeightGrams(textResult) != null))) {
                    recognizedText = textResult
                }

                if (!barcodeValue.isNullOrBlank()) {
                    val detectedGrams = if (scanMode == "WEIGHT") extractWeightGrams(recognizedText.orEmpty()) else null
                    if (scanMode == "UNIT" || detectedGrams != null) {
                        captureReady = true
                        runOnUiThread {
                            stopCamera()
                            resultView?.text = "C?digo: " + barcodeValue + "\\n\\nTexto reconhecido:\\n" + (recognizedText ?: "N?o identificado")
                            cancelButton?.isEnabled = true
                            if (scanMode == "UNIT") {
                                statusView?.text = "C?digo reconhecido. Enviando uma unidade ao PDV..."
                                sendCurrentScan()
                            } else if (detectedGrams != null) {
                                weightInput?.setText(detectedGrams.toString())
                                statusView?.text = "Peso reconhecido: " + detectedGrams + " g. Enviando automaticamente ao PDV..."
                                sendCurrentScan()
                            }
                        }
                    } else {
                        runOnUiThread {
                            cancelButton?.isEnabled = true
                            statusView?.text = "C?digo reconhecido. Procurando o campo PESO; se n?o for identificado, pare o scanner para informar as gramas."
                            resultView?.text = "C?digo: " + barcodeValue + "\\n\\nAguardando reconhecimento do peso..."
                        }
                    }
                }
            } catch (_: Exception) {
                // Uma imagem parcialmente legível não encerra a captura; a próxima pode resolver.
            } finally {
                proxy.close()
                frameInFlight.set(false)
            }
        }
    }

    private fun extractWeightGrams(text: String): Int? {
        val matches = Regex("(?i)PESO\\s*:?\\s*(\\d{1,4}(?:[.,]\\d{1,3})?)\\s*(kg|g)\\b").findAll(text).toList()
        if (matches.size != 1) return null
        val match = matches.single()
        val amount = match.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return null
        val grams = if (match.groupValues[2].equals("kg", true)) amount * 1000.0 else amount
        if (!grams.isFinite() || grams < 1.0 || grams > 1_000_000.0) return null
        return kotlin.math.round(grams).toInt()
    }

    private fun startHeartbeat(target: String, token: String) {
        heartbeatTask?.cancel(true)
        connectionActive = false
        heartbeatTask = heartbeatExecutor.scheduleWithFixedDelay({
            if (destroyed) return@scheduleWithFixedDelay
            val pingId = UUID.randomUUID().toString()
            try {
                val (code, body) = request(
                    "$target/heartbeat",
                    "POST",
                    JSONObject().put("pingId", pingId),
                    token
                )
                val alive = code == 200 && body.optBoolean("ok") && body.optString("pong") == pingId
                connectionActive = alive
                runOnUiThread {
                    connectionView?.text = if (alive) {
                        "Conectado ao PDV - ping/pong confirmado"
                    } else {
                        "Sem resposta valida do PDV - verificando novamente..."
                    }
                    connectionView?.setTextColor(if (alive) forest else Color.rgb(164, 82, 22))
                }
                if (code == 401 && !sending) {
                    heartbeatTask?.cancel(false)
                    connectionActive = false
                    bearerToken = null
                    baseUrl = null
                    runOnUiThread { buildPairingScreen() }
                }
            } catch (_: Exception) {
                connectionActive = false
                runOnUiThread {
                    connectionView?.text = "Conexao perdida - tentando reconectar..."
                    connectionView?.setTextColor(Color.rgb(164, 82, 22))
                }
            }
        }, 0, 4, TimeUnit.SECONDS)
    }

    private fun sendCurrentScan() {
        val barcode = barcodeValue
        val ocr = recognizedText.orEmpty()
        val grams = if (scanMode == "WEIGHT") weightInput?.text?.toString()?.trim()?.toIntOrNull() else null
        val target = baseUrl
        val token = bearerToken
        if (barcode.isNullOrBlank() || (scanMode == "WEIGHT" && (grams == null || grams !in 1..1_000_000)) ||
            target == null || token == null || !connectionActive || sending) {
            statusView?.text = if (!connectionActive) "Sem conexao confirmada com o PDV. Aguarde o ping/pong e tente novamente."
                else if (scanMode == "WEIGHT") "Informe um peso valido em gramas ou cancele a leitura." else "Codigo de barras invalido."
            return
        }

        sending = true
        sendButton?.isEnabled = false
        statusView?.text = "Enviando leitura ao PDV..."
        val scanId = UUID.randomUUID().toString()
        lastScanId = scanId
        networkExecutor.execute {
            try {
                val (code, body) = request(
                    "$target/scan",
                    "POST",
                    JSONObject().put("scanId", scanId)
                        .put("barcode", barcode)
                        .put("ocrText", ocr)
                        .put("mode", scanMode)
                        .apply { if (scanMode == "WEIGHT" && grams != null) put("weightGrams", grams) },
                    token
                )
                if (code == 202) {
                    runOnUiThread {
                        statusView?.text = "Leitura aceita pelo servico. Aguardando confirmacao de recebimento no caixa..."
                        resultView?.text = "O servico recebeu PLU e gramatura. Aguardando confirmacao da interface do PDV."
                    }
                    waitForPdvDecision(target, token, scanId)
                } else if (body.optString("error") == "UNAUTHORIZED") {
                    runOnUiThread {
                        sending = false
                        bearerToken = null
                        baseUrl = null
                        buildPairingScreen()
                    }
                } else {
                    runOnUiThread {
                        statusView?.text = when (body.optString("error")) {
                            "LABEL_NOT_RECOGNIZED" -> body.optString("message", "Etiqueta não reconhecida.")
                            "PLU_NOT_FOUND" -> "PLU não encontrado no cadastro do PDV."
                            "SCAN_AWAITING_CONFIRMATION" -> "Finalize a leitura anterior no PDV antes de enviar outra."
                            "DUPLICATE_SCAN" -> "Esta leitura já foi enviada."
                            else -> "O PDV recusou a leitura (HTTP $code)."
                        }
                        sending = false
                        lastScanId = null
                        clearCapture()
                        scannerButton?.text = "Iniciar scanner"
                        statusView?.text = "Leitura recusada. Corrija ou tente novamente."
                    }
                }
            } catch (error: Exception) {
                runOnUiThread {
                    statusView?.text = "Falha ao enviar. Verificando se o PDV recebeu a leitura..."
                    waitForPdvDecision(target, token, scanId)
                }
            }
        }
    }

    private fun waitForPdvDecision(target: String, token: String, scanId: String) {
        networkExecutor.execute {
            var notifiedPdv = false
            repeat(90) {
                if (destroyed) return@execute
                try {
                    Thread.sleep(2000)
                    val (statusCode, body) = request("$target/scan-status?id=$scanId", "GET", null, token)
                    if (statusCode == 401) {
                        runOnUiThread {
                            sending = false
                            bearerToken = null
                            baseUrl = null
                            buildPairingScreen()
                        }
                        return@execute
                    }
                    if (statusCode == 404) {
                        runOnUiThread {
                            sending = false
                            lastScanId = null
                            clearCapture()
                            statusView?.text = "O PDV não recebeu esta leitura. Toque em Iniciar scanner para tentar novamente."
                        }
                        return@execute
                    }
                    if (statusCode == 200 && body.optBoolean("receivedByPdv", false) && !notifiedPdv) {
                        notifiedPdv = true
                        runOnUiThread {
                            statusView?.text = "Recebimento confirmado pelo PDV. A leitura foi adicionada ao carrinho."
                            resultView?.text = "Leitura entregue ao caixa sem necessidade de nova confirmacao."
                        }
                    }
                    if (statusCode == 200 && !body.optBoolean("pending", true)) {
                        runOnUiThread {
                            sending = false
                            lastScanId = null
                            clearCapture()
                            statusView?.text = if (body.optBoolean("expired", false)) {
                                "A leitura expirou sem confirmação. Capture a etiqueta novamente."
                            } else {
                                "Leitura finalizada no PDV. Você já pode capturar outra etiqueta."
                            }
                            scannerButton?.text = "Iniciar scanner"
                        }
                        return@execute
                    }
                } catch (_: Exception) {
                    // A próxima consulta tenta recuperar a confirmação sem reenviar a leitura.
                }
            }
            runOnUiThread {
                sending = false
                statusView?.text = "Ainda não foi possível confirmar o resultado. Verifique o PDV e consulte novamente."
                sendButton?.isEnabled = true
                sendButton?.text = "Consultar resultado no PDV"
                sendButton?.setOnClickListener {
                    val pendingId = lastScanId ?: return@setOnClickListener
                    val currentTarget = baseUrl ?: return@setOnClickListener
                    val currentToken = bearerToken ?: return@setOnClickListener
                    sending = true
                    sendButton?.isEnabled = false
                    waitForPdvDecision(currentTarget, currentToken, pendingId)
                }
            }
        }
    }

    private fun clearCapture() {
        barcodeValue = null
        recognizedText = null
        lastScanId = null
        captureReady = false
        sendButton?.isEnabled = false
        sendButton?.text = "Enviar leitura ao PDV"
        sendButton?.setOnClickListener { sendCurrentScan() }
        cancelButton?.isEnabled = false
        resultView?.text = "Nenhuma etiqueta capturada."
    }

    private fun request(
        address: String,
        method: String,
        body: JSONObject?,
        token: String?
    ): Pair<Int, JSONObject> {
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = 5000
        connection.readTimeout = 5000
        connection.setRequestProperty("Accept", "application/json")
        if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        }
        return try {
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val content = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
            Pair(code, JSONObject(content))
        } finally {
            connection.disconnect()
        }
    }

    override fun onDestroy() {
        destroyed = true
        cameraProvider?.unbindAll()
        barcodeScanner.close()
        textRecognizer.close()
        cameraExecutor.shutdown()
        networkExecutor.shutdownNow()
        heartbeatTask?.cancel(true)
        heartbeatExecutor.shutdownNow()
        connectionActive = false
        super.onDestroy()
    }
}
