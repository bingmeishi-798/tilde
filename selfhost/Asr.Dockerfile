# Local speech recognition for Tilde's transcription tier: faster-whisper on
# CPU behind the OpenAI audio-transcriptions shape (selfhost/asr_server.py).
FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
ENV PIP_INDEX_URL=${PIP_INDEX_URL} \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/models \
    HF_HUB_DISABLE_TELEMETRY=1 \
    PYTHONUNBUFFERED=1

RUN pip install --no-cache-dir \
      "faster-whisper>=1.1,<2" \
      "sherpa-onnx>=1.12,<2" \
      "av>=14" \
      "fastapi>=0.115,<1" \
      "uvicorn[standard]>=0.30,<1" \
      "python-multipart>=0.0.9,<1"

COPY selfhost/asr_server.py /app/asr_server.py
WORKDIR /app
EXPOSE 8000

CMD ["uvicorn", "asr_server:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
