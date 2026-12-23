FROM python:3.11.18-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
    STUDIO_DATA_DIR=/data STUDIO_FFMPEG_PATH=/usr/bin/ffmpeg \
    OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1
# MediaPipe requires opencv-contrib-python. Install its native libraries rather
# than overlaying a conflicting headless cv2 distribution after installation.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg libgl1 libegl1 libgles2 libglib2.0-0 libportaudio2 fonts-dejavu-core ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 studio \
    && mkdir -p /data/scratch && chown -R studio:studio /data
WORKDIR /app
COPY requirements.lock pyproject.toml ./
RUN pip install --no-cache-dir -r requirements.lock
COPY studio ./studio
RUN pip install --no-cache-dir --no-deps . && STUDIO_DATA_DIR=/tmp/build-check python -c "import cv2, mediapipe; from studio.providers import FaceDetector; detector=FaceDetector(); detector.close(); from studio.media import filters; assert {'vidstabdetect','vidstabtransform','subtitles','afftdn','loudnorm'} <= filters()"
COPY alembic.ini ./
COPY migrations ./migrations
USER studio
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD python -c "from urllib.request import urlopen; urlopen('http://127.0.0.1:8000/api/v1/health',timeout=4)" || exit 1
CMD ["uvicorn", "studio.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
