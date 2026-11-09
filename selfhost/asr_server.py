"""Local OpenAI-compatible speech recognition for Tilde.

Tilde's platform model `transcription` tier speaks the audio-transcriptions
protocol. This service answers that shape with faster-whisper on CPU:

    GET  /health
    GET  /v1/models
    POST /v1/models/load            {"model": "tiny" | "small" | "medium"}
    POST /v1/audio/transcriptions   (file, model, prompt, response_format)
    WS   /v1/stream                 16 kHz mono s16le frames; partials and one final

The batch model is faster-whisper. Live dictation uses sherpa-onnx's bilingual
Chinese/English streaming zipformer and is enabled by default.

One request transcribes at a time. A model loads the first time a request
names it, then stays in memory; when `TILDE_ASR_MAX_MODELS` are loaded, the
least recently used one is dropped. The model field accepts a short alias
(`tiny`, `small`, `medium`) or a full faster-whisper repository id.
"""

import asyncio
import gc
import json
import logging
import os
import tempfile
import threading
import time
from pathlib import Path

import av
import numpy as np
from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, PlainTextResponse
from faster_whisper import WhisperModel

logger = logging.getLogger("uvicorn.error")

try:
    import sherpa_onnx
    from huggingface_hub import snapshot_download

    SHERPA_AVAILABLE = True
except Exception as error:  # batch ASR still runs without the streaming extra
    SHERPA_AVAILABLE = False
    logger.warning("streaming ASR is unavailable: %s", error)

DEFAULT_MODEL = os.environ.get("TILDE_ASR_MODEL", "Systran/faster-whisper-small")
DEVICE = os.environ.get("TILDE_ASR_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("TILDE_ASR_COMPUTE_TYPE", "int8")
MODEL_DIR = os.environ.get("TILDE_ASR_MODEL_DIR", "/models")
BEAM_SIZE = int(os.environ.get("TILDE_ASR_BEAM_SIZE", "1"))
CPU_THREADS = int(os.environ.get("TILDE_ASR_CPU_THREADS", "0"))
MAX_MODELS = max(1, int(os.environ.get("TILDE_ASR_MAX_MODELS", "2")))
SAMPLE_RATE = 16_000

# Streaming ASR: sherpa-onnx's bilingual Chinese/English streaming zipformer.
SHERPA_ENABLED = os.environ.get("TILDE_SHERPA_ASR_ENABLED", "true").lower() not in (
    "0",
    "false",
    "no",
)
SHERPA_MODEL = os.environ.get(
    "TILDE_SHERPA_MODEL",
    "csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20",
)
SHERPA_MODEL_DIR = Path(
    os.environ.get(
        "TILDE_SHERPA_MODEL_DIR",
        str(Path(MODEL_DIR) / "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20"),
    )
)
SHERPA_THREADS = int(os.environ.get("TILDE_SHERPA_CPU_THREADS", CPU_THREADS or 4))
SHERPA_PRELOAD = os.environ.get("TILDE_SHERPA_PRELOAD", "true").lower() not in (
    "0",
    "false",
    "no",
)

# Short names keep the platform profile's model field readable. A full
# repository id is accepted too, as long as it is configured.
MODEL_ALIASES = {
    "tiny": "Systran/faster-whisper-tiny",
    "base": "Systran/faster-whisper-base",
    "small": "Systran/faster-whisper-small",
    "medium": "Systran/faster-whisper-medium",
    "large-v3": "Systran/faster-whisper-large-v3",
    "distil-small.en": "Systran/faster-distil-whisper-small.en",
    "distil-medium.en": "Systran/faster-distil-whisper-medium.en",
}


def configured_models():
    raw = os.environ.get("TILDE_ASR_MODELS", "tiny,small,medium")
    names = [name.strip() for name in raw.split(",") if name.strip()]
    return names or ["tiny", "small", "medium"]


CONFIGURED = configured_models()
# The model Tilde names in the platform transcription tier is either an alias
# or a full id. Every configured name is allowed, plus the default.
ALLOWED_IDS = {MODEL_ALIASES.get(name, name) for name in CONFIGURED}
ALLOWED_IDS.add(DEFAULT_MODEL)
COVERED_IDS = {MODEL_ALIASES.get(name, name) for name in CONFIGURED}
DISPLAY_IDS = list(
    dict.fromkeys(
        name if name in MODEL_ALIASES else MODEL_ALIASES.get(name, name)
        for name in CONFIGURED
    )
)
if DEFAULT_MODEL not in COVERED_IDS:
    DISPLAY_IDS.insert(0, DEFAULT_MODEL)

# model id -> (model, monotonic time of last use)
models: dict[str, tuple[WhisperModel, float]] = {}
transcribe_lock = threading.Lock()
sherpa_recognizer = None
sherpa_load_lock = threading.Lock()
sherpa_decode_lock = threading.Lock()
app = FastAPI(title="Tilde local ASR")


def resolve_model(name):
    """The full repository id a request may use, or 404."""
    requested = (name or "").strip() or DEFAULT_MODEL
    full = MODEL_ALIASES.get(requested, requested)
    if full not in ALLOWED_IDS:
        raise HTTPException(
            status_code=404,
            detail=f"model {requested!r} is not configured; this server serves {sorted(ALLOWED_IDS)}",
        )
    return full


def load_model(full):
    """Loads under `transcribe_lock` and returns (model, seconds it took)."""
    if full in models:
        model, _ = models[full]
        models[full] = (model, time.monotonic())
        return model, 0.0

    if len(models) >= MAX_MODELS:
        victim = min(models, key=lambda key: models[key][1])
        del models[victim]
        gc.collect()

    started = time.monotonic()
    model = WhisperModel(
        full,
        device=DEVICE,
        compute_type=COMPUTE_TYPE,
        download_root=MODEL_DIR,
        cpu_threads=CPU_THREADS,
        num_workers=1,
    )
    seconds = time.monotonic() - started
    models[full] = (model, time.monotonic())
    return model, seconds


def _sherpa_file(prefix: str) -> str:
    """The best available ONNX file for an encoder, decoder or joiner."""
    for pattern in (f"{prefix}*.int8.onnx", f"{prefix}*.onnx"):
        matches = sorted(SHERPA_MODEL_DIR.glob(pattern))
        if matches:
            return str(matches[0])
    raise RuntimeError(f"streaming ASR model has no {prefix} file in {SHERPA_MODEL_DIR}")


def ensure_sherpa_recognizer():
    """Loads the bilingual streaming model once; downloads it on first use."""
    global sherpa_recognizer
    if sherpa_recognizer is not None:
        return sherpa_recognizer

    with sherpa_load_lock:
        if sherpa_recognizer is not None:
            return sherpa_recognizer
        if not SHERPA_AVAILABLE:
            raise RuntimeError("sherpa-onnx is not installed")

        SHERPA_MODEL_DIR.mkdir(parents=True, exist_ok=True)
        if not (SHERPA_MODEL_DIR / "tokens.txt").exists():
            started = time.monotonic()
            snapshot_download(
                repo_id=SHERPA_MODEL,
                local_dir=str(SHERPA_MODEL_DIR),
                allow_patterns=["*.int8.onnx", "tokens.txt"],
            )
            if not list(SHERPA_MODEL_DIR.glob("encoder*.onnx")):
                snapshot_download(
                    repo_id=SHERPA_MODEL,
                    local_dir=str(SHERPA_MODEL_DIR),
                    allow_patterns=["*.onnx", "tokens.txt"],
                )
            logger.info("downloaded streaming ASR model in %.1fs", time.monotonic() - started)

        started = time.monotonic()
        sherpa_recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
            tokens=str(SHERPA_MODEL_DIR / "tokens.txt"),
            encoder=_sherpa_file("encoder"),
            decoder=_sherpa_file("decoder"),
            joiner=_sherpa_file("joiner"),
            num_threads=SHERPA_THREADS,
            sample_rate=SAMPLE_RATE,
            feature_dim=80,
            decoding_method="greedy_search",
            enable_endpoint_detection=False,
        )
        logger.info("loaded streaming ASR model in %.1fs", time.monotonic() - started)
        return sherpa_recognizer


def _sherpa_text(recognizer, stream) -> str:
    result = recognizer.get_result(stream)
    return result if isinstance(result, str) else getattr(result, "text", "")


def _sherpa_decode(recognizer, stream, samples) -> str:
    with sherpa_decode_lock:
        stream.accept_waveform(SAMPLE_RATE, samples)
        while recognizer.is_ready(stream):
            recognizer.decode_stream(stream)
        return _sherpa_text(recognizer, stream)


def _sherpa_final(recognizer, stream) -> str:
    with sherpa_decode_lock:
        stream.input_finished()
        while recognizer.is_ready(stream):
            recognizer.decode_stream(stream)
        return _sherpa_text(recognizer, stream)


def _preload_sherpa():
    try:
        ensure_sherpa_recognizer()
    except Exception as error:
        logger.warning("streaming ASR could not load: %s", error)


def decode_audio(path):
    """16 kHz mono float32 samples, decoded by PyAV directly.

    faster-whisper 1.2 passes `metadata_errors=` to `av.open`, which PyAV 19 no
    longer accepts; decoding here keeps the two independent.
    """
    resampler = av.AudioResampler(format="flt", layout="mono", rate=SAMPLE_RATE)
    chunks = []
    with av.open(path, mode="r") as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise ValueError("the file holds no audio stream")
        for frame in container.decode(stream):
            for converted in resampler.resample(frame):
                chunks.append(converted.to_ndarray().reshape(-1))
    for converted in resampler.resample(None):
        chunks.append(converted.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": DEFAULT_MODEL,
        "loaded": sorted(models),
        "configured": DISPLAY_IDS,
        "streaming": sherpa_recognizer is not None,
        "streamingConfigured": SHERPA_ENABLED and SHERPA_AVAILABLE,
    }


@app.get("/v1/models")
def list_models():
    return {
        "object": "list",
        "data": [
            {"id": name, "object": "model", "created": 0, "owned_by": "local"}
            for name in DISPLAY_IDS
        ],
    }


@app.post("/v1/models/load")
def warm_model(payload: dict | None = Body(default=None)):
    full = resolve_model((payload or {}).get("model", ""))
    with transcribe_lock:
        _, seconds = load_model(full)
    return {"model": full, "loaded": True, "seconds": round(seconds, 2)}


def _batch_text(full, path, language, prompt):
    with transcribe_lock:
        whisper, _ = load_model(full)
        samples = decode_audio(path)
        segments, _info = whisper.transcribe(
            samples,
            language=language or None,
            initial_prompt=prompt or None,
            beam_size=BEAM_SIZE,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        return "".join(segment.text for segment in segments).strip()


@app.post("/v1/audio/transcriptions")
async def transcriptions(
    file: UploadFile = File(...),
    model: str = Form(""),
    prompt: str = Form(""),
    response_format: str = Form("json"),
    language: str = Form(""),
):
    full = resolve_model(model)

    suffix = os.path.splitext(file.filename or "audio.mp3")[1] or ".mp3"
    handle, path = tempfile.mkstemp(suffix=suffix)
    try:
        with os.fdopen(handle, "wb") as sink:
            sink.write(await file.read())

        text = await asyncio.get_running_loop().run_in_executor(
            None, _batch_text, full, path, language, prompt
        )
    except HTTPException:
        raise
    except Exception as error:  # surfaced as a 400 to the caller, not a crash
        raise HTTPException(status_code=400, detail=f"could not transcribe the audio: {error}") from error
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass

    if response_format == "text":
        return PlainTextResponse(text)
    return JSONResponse({"text": text})


@app.websocket("/v1/stream")
async def stream_audio(websocket: WebSocket):
    """One speech segment: 16 kHz mono s16le frames in, partials and a final out."""
    await websocket.accept()

    if not (SHERPA_ENABLED and SHERPA_AVAILABLE):
        await websocket.send_json(
            {"type": "error", "message": "streaming ASR is not configured"}
        )
        await websocket.close(code=1013)
        return

    loop = asyncio.get_running_loop()
    try:
        recognizer = await loop.run_in_executor(None, ensure_sherpa_recognizer)
    except Exception as error:
        await websocket.send_json(
            {"type": "error", "message": f"streaming ASR could not load: {error}"}
        )
        await websocket.close(code=1011)
        return

    stream = recognizer.create_stream()
    last = ""
    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                return
            data = message.get("bytes")
            text = message.get("text")
            if data is not None:
                if len(data) % 2 != 0 or len(data) == 0:
                    continue
                samples = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
                current = await loop.run_in_executor(
                    None, _sherpa_decode, recognizer, stream, samples
                )
                if current and current != last:
                    last = current
                    await websocket.send_json({"type": "partial", "text": current})
            elif text:
                try:
                    payload = json.loads(text)
                except json.JSONDecodeError:
                    continue
                if payload.get("type") == "end":
                    final = await loop.run_in_executor(
                        None, _sherpa_final, recognizer, stream
                    )
                    final = (final or last).strip()
                    await websocket.send_json({"type": "final", "text": final})
                    await websocket.close(code=1000)
                    return
    except WebSocketDisconnect:
        return
    except Exception as error:
        try:
            await websocket.send_json({"type": "error", "message": str(error)})
        except Exception:
            pass


# A deployment that wants no first-request download can warm models at start.
for _preload in os.environ.get("TILDE_ASR_PRELOAD", "").split(","):
    _name = _preload.strip()
    if _name:
        with transcribe_lock:
            load_model(resolve_model(_name))

if SHERPA_ENABLED and SHERPA_AVAILABLE and SHERPA_PRELOAD:
    threading.Thread(target=_preload_sherpa, name="sherpa-preload", daemon=True).start()
