"""DWH demo video: the voice track of one scene with every line placed where its action really starts on the screen.
timings.json gives the lines in the voice file; scenes.json (run.cjs) gives the second each line started in the
recording. A line whose action ran late is simply heard later — the narrator pauses while the screen catches up.
Usage: python3 place_voice.py <scene> <voice file> <out dir> -> <out dir>/voice_<scene>.wav, prints the scene length"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main(scene: str, voice: str, out: str) -> None:
    t = json.loads((HERE / 'timings.json').read_text(encoding='utf-8'))[scene]
    meta = json.loads((Path(out) / 'scenes.json').read_text(encoding='utf-8')).get(scene)
    starts = [m - meta['begin'] for m in meta['marks']] if meta else [t[i] for i in range(len(t) - 1)]
    for i in range(1, len(starts)):   # lines never overlap: the next one waits for the end of the previous one
        starts[i] = max(starts[i], starts[i - 1] + (t[i] - t[i - 1]))
    parts, labels = [], []
    for i in range(len(t) - 1):
        a, b = t[i], t[i + 1] if i + 2 < len(t) else t[-1]
        ms = int(max(0.0, starts[i]) * 1000)
        parts.append(f"[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS,adelay={ms}|{ms}[l{i}]"); labels.append(f"[l{i}]")
    length = max(starts[i] + (t[i + 1] - t[i]) for i in range(len(t) - 1)) + 0.8
    if meta: length = max(length, meta['end'] - meta['begin'] + 0.3)
    graph = ";".join(parts) + ";" + "".join(labels) + f"amix=inputs={len(labels)}:normalize=0,apad=whole_dur={length:.2f},atrim=0:{length:.2f},aformat=sample_rates=48000:channel_layouts=stereo[a]"
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', voice, '-filter_complex', graph, '-map', '[a]', '-t', f'{length:.2f}', str(Path(out) / f'voice_{scene}.wav')], stdin=subprocess.DEVNULL, check=True)
    print(f'{length:.2f}')


if __name__ == '__main__':
    main(*sys.argv[1:4])
