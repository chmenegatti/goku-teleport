#!/usr/bin/env bash
# Baixa os modelos oficiais do MediaPipe (Apache 2.0) para ./models.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p models
base=https://storage.googleapis.com/mediapipe-models
get() { [ -s "models/$2" ] || curl -fsSL "$base/$1" -o "models/$2"; }
get hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task hand_landmarker.task
get face_landmarker/face_landmarker/float16/latest/face_landmarker.task face_landmarker.task
get image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite selfie_segmenter_landscape.tflite
ls -la models
