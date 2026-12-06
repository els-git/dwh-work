#!/bin/sh
# DWH demo video (English): joins the cards and the recorded scenes with the voice files, 1920x1080, H.264 + AAC.
#   1. python3 voice_timings.py <voice dir>        start of every narration line -> timings.json
#   2. node cards.cjs <out dir>; node run.cjs <out dir>   cards and scenes, actions at the start of their lines
#   3. ./build.sh <out dir> <voice dir> [music.mp3]   -> <out dir>/DWH_demo_en.mp4
# Every line of the voice is placed where its action really started (place_voice.py), so a slow action makes the
# narrator pause instead of running ahead; scenes are joined with a short fade through black. Music (optional) is quiet and is ducked further under the voice.
set -e
OUT=$1; VOICE=$2; MUSIC=$3
HERE=$(cd "$(dirname "$0")" && pwd)
LIST="$OUT/segments.txt"; : > "$LIST"; : > "$OUT/lengths.txt"
for S in S01 S02 S03 S04 S05 S06 S07 S08 S09 S10 S11 S12; do
  A0=$(ls "$VOICE/$S".* | head -1)
  LEN=$(python3 "$HERE/place_voice.py" "$S" "$A0" "$OUT"); A="$OUT/voice_$S.wav"
  if [ -f "$OUT/$S.png" ]; then
    ffmpeg -y -loglevel error -loop 1 -framerate 30 -t "$LEN" -i "$OUT/$S.png" -i "$A" \
      -filter_complex "[0:v]scale=1920:1080,zoompan=z='1+0.0004*on':d=1:s=1920x1080:fps=30,fade=t=in:d=0.4,fade=t=out:st=$(python3 -c "print($LEN-0.4)"):d=0.4[v];[1:a]apad,atrim=0:$LEN,aformat=sample_rates=48000:channel_layouts=stereo[a]" \
      -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k "$OUT/seg_$S.mp4"
  else
    BEGIN=$(python3 -c "import json;print(json.load(open('$OUT/scenes.json'))['$S']['begin'])")
    ffmpeg -y -loglevel error -ss "$BEGIN" -i "$OUT/$S.webm" -i "$A" -t "$LEN" \
      -filter_complex "[0:v]fps=30,scale=1920:1080:flags=lanczos,fade=t=in:d=0.3,fade=t=out:st=$(python3 -c "print($LEN-0.3)"):d=0.3[v];[1:a]apad,atrim=0:$LEN,aformat=sample_rates=48000:channel_layouts=stereo[a]" \
      -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k "$OUT/seg_$S.mp4"
  fi
  echo "file 'seg_$S.mp4'" >> "$LIST"; echo "$S $LEN s"; echo "$S $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/seg_$S.mp4")" >> "$OUT/lengths.txt"
done
ffmpeg -y -loglevel error -f concat -safe 0 -i "$LIST" -c copy "$OUT/demo_voice.mp4"
if [ -n "$MUSIC" ]; then
  T=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/demo_voice.mp4")
  ffmpeg -y -loglevel error -i "$OUT/demo_voice.mp4" -stream_loop -1 -i "$MUSIC" -filter_complex \
    "[1:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:$T,afade=t=in:d=1,afade=t=out:st=$(python3 -c "print($T-3)"):d=3,volume=0.18[m];[0:a]asplit=2[vs][vo];[m][vs]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=600[md];[md][vo]amix=inputs=2:normalize=0,loudnorm=I=-16:TP=-1.5[a]" \
    -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -movflags +faststart "$OUT/DWH_demo_en.mp4"
else
  ffmpeg -y -loglevel error -i "$OUT/demo_voice.mp4" -af loudnorm=I=-16:TP=-1.5 -c:v copy -c:a aac -b:a 192k -movflags +faststart "$OUT/DWH_demo_en.mp4"
fi
ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/DWH_demo_en.mp4"
python3 "$HERE/check_overlap.py" "$OUT"   # no two lines of the narration at the same time
