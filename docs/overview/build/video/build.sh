#!/bin/sh
# Burn the Russian subtitles into the recording and scale to 1920x1080 (H.264, no sound).
set -e
D=${1:-$(dirname "$0")/out}
ffmpeg -y -loglevel error -i "$D/promo_raw.webm" \
  -vf "scale=1920:1080:flags=lanczos,subtitles=$D/promo.srt:force_style='FontName=DejaVu Sans,FontSize=10,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=10,Alignment=2'" \
  -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart -an "$D/DWH_promo_ru_silent.mp4"
ffprobe -v error -show_entries format=duration -of csv=p=0 "$D/DWH_promo_ru_silent.mp4"
