package br.com.emporio.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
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
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : ComponentActivity() {
    private val cameraPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startCamera() else statusView?.text = "A permissão da câmera é necessária para ler as etiquetas."
    }

    private val networkExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val cameraExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val frameInFlight = AtomicBoolean(false)

    private val barcodeScanner: BarcodeScanner by lazy {
        val options = BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_UPC_A, Barcode.FORMAT_CODE_128)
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
    private var resultView: TextView? = null
    private var sendButton: Button? = null
    private var barcodeValue: String? = null
    private var recognizedText: String? = null
    private var lastScanId: String? = null
    @Volatile private var captureReady = false
    @Volatile private var sending = false
    @Volatile private var destroyed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        buildPairingScreen()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun baseColumn(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(24), dp(20), dp(20))
        setBackgroundColor(Color.rgb(248, 250, 252))
    }

    private fun text(value: String, size: Float, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(Color.rgb(15, 23, 42))
            if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        }

    private fun field(hintText: String, inputTypeValue: Int): EditText =
        EditText(this).apply {
            hint = hintText
            inputType = inputTypeValue
            textSize = 16f
            setSingleLine(true)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            setBackgroundColor(Color.WHITE)
        }

    private fun actionButton(label: String): Button = Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 15f
    }

    private fun buildPairingScreen() {
        val content = baseColumn()
        content.addView(text("Empório - Leitor de etiquetas", 24f, true))
        content.addView(text(
            "Conecte este celular ao mesmo Wi-Fi do computador que executa o PDV. " +
                "No PDV, abra “Conectar leitor móvel” e inicie o pareamento.",
            15f
        ).apply { setPadding(0, dp(12), 0, dp(20)) })

        val hostInput = field("IP do computador e porta (ex.: 192.168.0.10:45678)", InputType.TYPE_CLASS_TEXT)
        val pinInput = field("Código temporário de 6 dígitos", InputType.TYPE_CLASS_NUMBER)
        content.addView(text("Endereço do PDV", 14f, true))
        content.addView(hostInput, LinearLayout.LayoutParams(-1, dp(58)).apply { bottomMargin = dp(12) })
        content.addView(text("Código de pareamento", 14f, true))
        content.addView(pinInput, LinearLayout.LayoutParams(-1, dp(58)).apply { bottomMargin = dp(18) })

        val connect = actionButton("Conectar ao PDV")
        val status = text("O código temporário expira em 5 minutos.", 14f)
        content.addView(connect, LinearLayout.LayoutParams(-1, dp(54)))
        content.addView(status.apply { setPadding(0, dp(12), 0, 0) })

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

        val scroll = ScrollView(this).apply { addView(content) }
        setContentView(scroll)
    }

    private fun validHost(value: String): Boolean {
        val match = Regex("^(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{1,5})$").matchEntire(value) ?: return false
        val octets = match.groupValues[1].split(".").mapNotNull { it.toIntOrNull() }
        val port = match.groupValues[2].toIntOrNull() ?: return false
        return octets.size == 4 && octets.all { it in 0..255 } && port in 1..65535
    }

    private fun showCameraScreen() {
        val root = baseColumn()
        root.setPadding(dp(12), dp(12), dp(12), dp(12))
        root.addView(text("Leitor de etiquetas", 22f, true))
        statusView = text("Aponte a câmera para uma etiqueta da balança.", 14f)
        root.addView(statusView!!.apply { setPadding(0, dp(8), 0, dp(8)) })

        previewView = PreviewView(this).apply {
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        root.addView(previewView, LinearLayout.LayoutParams(-1, 0, 1f))

        resultView = text("Aguardando código de barras e texto da etiqueta...", 13f)
        root.addView(resultView!!.apply { setPadding(0, dp(10), 0, dp(8)) })

        sendButton = actionButton("Enviar leitura ao PDV").apply {
            isEnabled = false
            setOnClickListener { sendCurrentScan() }
        }
        root.addView(sendButton, LinearLayout.LayoutParams(-1, dp(54)))
        setContentView(root)

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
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
                val barcode = if (barcodeTask.isSuccessful) {
                    barcodeTask.result.firstOrNull {
                        (it.format == Barcode.FORMAT_EAN_13 && it.rawValue?.length == 13) ||
                            ((it.format == Barcode.FORMAT_UPC_A || it.format == Barcode.FORMAT_CODE_128) &&
                                it.rawValue?.matches(Regex("\\d{12}")) == true)
                    }?.rawValue
                } else null
                val textResult = if (textTask.isSuccessful) textTask.result.text.trim() else ""
                if (barcodeValue == null && barcode != null) barcodeValue = barcode
                if (recognizedText.isNullOrBlank() && textResult.isNotBlank()) recognizedText = textResult

                if (!barcodeValue.isNullOrBlank() && !recognizedText.isNullOrBlank()) {
                    captureReady = true
                    runOnUiThread {
                        cameraProvider?.unbindAll()
                        statusView?.text = "Etiqueta capturada. Confira o texto e envie para o PDV."
                        resultView?.text = "Código: ${barcodeValue}\n\nTexto reconhecido:\n${recognizedText}"
                        sendButton?.isEnabled = true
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

    private fun sendCurrentScan() {
        val barcode = barcodeValue
        val ocr = recognizedText
        val target = baseUrl
        val token = bearerToken
        if (barcode.isNullOrBlank() || ocr.isNullOrBlank() || target == null || token == null || sending) return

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
                    JSONObject()
                        .put("scanId", scanId)
                        .put("barcode", barcode)
                        .put("ocrText", ocr),
                    token
                )
                if (code == 202) {
                    runOnUiThread {
                        statusView?.text = "Leitura recebida. Aguarde a confirmação no PDV."
                        resultView?.text = "PLU e gramatura foram enviados para conferência no caixa."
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
                        startCamera()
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
                            statusView?.text = "O PDV não recebeu esta leitura. Capture a etiqueta novamente."
                            startCamera()
                        }
                        return@execute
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
                            startCamera()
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
        resultView?.text = "Aguardando código de barras e texto da etiqueta..."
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
        super.onDestroy()
    }
}
