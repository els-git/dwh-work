#!/bin/sh
# DWH promo v2: cut the stage recording from its start, burn the narration subtitles, H.264 1920x1080.
# With a music file (2nd argument) the track is laid from MUSIC_START seconds (default 14.26 — the scenes of
# stage.html follow its beat from there), fading in for 0.5 s and out over the last 3 s: DWH_promo_ru_music.mp4.
set -e
D=${1:-$(dirname "$0")/out}
MUSIC=$2
START=${MUSIC_START:-14.26}
LEN=56
OFF=$(cat "$D/offset.txt")
ffmpeg -y -loglevel error -ss "$OFF" -i "$D/stage_raw.webm" -t $LEN \
  -vf "fps=30,subtitles=$D/promo.srt:force_style='FontName=Inter,FontSize=13,PrimaryColour=&H00FFFFFF,BackColour=&H90000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=28,Alignment=2'" \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -movflags +faststart -an "$D/DWH_promo_ru_silent.mp4"
if [ -n "$MUSIC" ]; then
  ffmpeg -y -loglevel error -i "$D/DWH_promo_ru_silent.mp4" -ss "$START" -t $LEN -i "$MUSIC" \
    -filter_complex "[1:a]afade=t=in:st=0:d=0.5,afade=t=out:st=$((LEN - 3)):d=3,volume=0.9[a]" \
    -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -shortest -movflags +faststart "$D/DWH_promo_ru_music.mp4"
  ffprobe -v error -show_entries format=duration -of csv=p=0 "$D/DWH_promo_ru_music.mp4"
fi
ffprobe -v error -show_entries format=duration -of csv=p=0 "$D/DWH_promo_ru_silent.mp4"
