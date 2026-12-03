#!/bin/sh
# DWH promo v2: cut the stage recording from its start, burn the subtitles, H.264 1920x1080.
#   ./build.sh <out dir>                          -> DWH_promo_ru_silent.mp4
#   ./build.sh <out dir> <music.mp3>              -> + DWH_promo_ru_music.mp4
#   ./build.sh <out dir> <music.mp3> <voice.mp3>  -> + DWH_promo_ru_voice.mp4 (phrases by voice_cues.txt,
#      subtitles at the real phrase times, the music is ducked under the voice)
#   VOICE_CUES=<file> — another cue file for another take (default voice_cues.txt).
#   NO_SUBS=1 — the voice version without subtitles (English and Azerbaijani versions).
#   OUT_NAME=<name> — the file name of the voice version (default DWH_promo_ru_voice.mp4).
# The track is laid from MUSIC_START seconds (default 14.26 — the scenes of stage.html follow its beat from there),
# fading in for 0.5 s and out over the last 3 s.
set -e
HERE=$(dirname "$0")
D=${1:-$HERE/out}
MUSIC=$2
VOICE=$3
START=${MUSIC_START:-14.26}
LEN=56
OFF=$(cat "$D/offset.txt")
# only the frame-by-frame render of stage.cjs: an old screen recording (stage_raw.webm) is not taken by mistake
RAW="$D/stage_raw.mp4"
if [ ! -f "$RAW" ] || [ "$OFF" != "0" ]; then echo "STOP: $RAW is missing or old — run stage.cjs first" >&2; exit 1; fi
STYLE="FontName=Inter,FontSize=13,PrimaryColour=&H00FFFFFF,BackColour=&H90000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=28,Alignment=2"
video() {  # $1 subtitles, $2 output
  ffmpeg -y -loglevel error -ss "$OFF" -i "$RAW" -t $LEN -vf "fps=30,subtitles=$1:force_style='$STYLE'" \
    -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -movflags +faststart -an "$2"
}
video "$D/promo.srt" "$D/DWH_promo_ru_silent.mp4"
MUS="aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:st=0:d=0.5,afade=t=out:st=$((LEN - 3)):d=3"
if [ -n "$MUSIC" ]; then
  ffmpeg -y -loglevel error -i "$D/DWH_promo_ru_silent.mp4" -ss "$START" -t $LEN -i "$MUSIC" \
    -filter_complex "[1:a]$MUS,volume=0.9[a]" \
    -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -shortest -movflags +faststart "$D/DWH_promo_ru_music.mp4"
fi
if [ -n "$VOICE" ]; then
  python3 "$HERE/voice.py" "$VOICE" "${VOICE_CUES:-$HERE/voice_cues.txt}" "$D"
  if [ -n "$NO_SUBS" ]; then
    ffmpeg -y -loglevel error -ss "$OFF" -i "$RAW" -t $LEN -vf "fps=30" \
      -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -an "$D/voice_video.mp4"
  else
    video "$D/promo_voice.srt" "$D/voice_video.mp4"
  fi
  ffmpeg -y -loglevel error -i "$D/voice_video.mp4" -ss "$START" -t $LEN -i "$MUSIC" -i "$D/voice_track.wav" -filter_complex \
    "[1:a]$MUS,volume=0.75[m];[2:a]asplit=2[vs][vo];[m][vs]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=500[md];[md][vo]amix=inputs=2:normalize=0,alimiter=limit=0.95[a]" \
    -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -movflags +faststart "$D/${OUT_NAME:-DWH_promo_ru_voice.mp4}"
  rm -f "$D/voice_video.mp4"
fi
for f in "$D"/DWH_promo_*.mp4; do echo "$f $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")"; done
