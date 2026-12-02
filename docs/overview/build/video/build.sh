#!/bin/sh
# DWH promo v2: cut the stage recording from its start, burn the narration subtitles, H.264 1920x1080 without sound.
set -e
D=${1:-$(dirname "$0")/out}
OFF=$(cat "$D/offset.txt")
ffmpeg -y -loglevel error -ss "$OFF" -i "$D/stage_raw.webm" -t 53 \
  -vf "fps=30,subtitles=$D/promo.srt:force_style='FontName=Inter,FontSize=13,PrimaryColour=&H00FFFFFF,BackColour=&H90000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=28,Alignment=2'" \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -movflags +faststart -an "$D/DWH_promo_ru_silent.mp4"
ffprobe -v error -show_entries format=duration -of csv=p=0 "$D/DWH_promo_ru_silent.mp4"
