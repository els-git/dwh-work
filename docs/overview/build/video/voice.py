"""DWH promo: lays the narration on the scenes. Takes one voice file with all phrases in order and the cue file
(voice_cues.txt: phrase number, start and end of the phrase in the voice file, seconds), places phrase N at the start
of scene N + 0.3 s (TIMELINE of stage.html, bar grid of the music) and writes voice_track.wav (48 kHz, -16 LUFS) and
promo_voice.srt (subtitles at the real phrase times). A phrase must end before the next one starts (next scene + 0.15 s);
a longer one starts right after its cut and, if still too long, is sped up (at most 1.12x; a slower take stops the build).
Usage: python3 voice.py <voice file> <cue file> <out dir>"""
import subprocess
import sys
from pathlib import Path

BAR, DOWN, LEN = 1.7778, 0.889, 56
SCENE_BARS = [None, 2, 5, 9, 13, 20, 24, 27]          # scene starts in bars (the first scene starts at 0)
TEXT = [
    'Данные компании разбросаны по системам? Соберите их в одном месте.',
    'DWH подключается к базам данных, API и файлам за минуты.',
    'Загрузка — в один клик или по расписанию. Статусы видны сразу.',
    'Витрина из готового SQL: подсказки, проверка, публикация.',
    'Просмотр витрин и графики — быстро и удобно. Настроили, нажали — увидели.',
    'Спросите обычными словами — ИИ-помощник соберёт отчёт. Данные остаются в вашей сети.',
    'Роли, вход через домен, журнал аудита и шифрование — по умолчанию.',
    'DWH от ASGAR Systems. Ваши данные — под вашим контролем.',
]


def stamp(s: float) -> str:
    ms = round(s * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def main(voice: str, cues: str, out: str) -> None:
    cut = []
    for line in Path(cues).read_text(encoding='utf-8').splitlines():
        line = line.split('#')[0].strip()
        if line:
            _, a, b = line.split()
            cut.append((float(a), float(b)))
    if len(cut) != len(TEXT):
        raise SystemExit(f'voice_cues: {len(cut)} phrases, {len(TEXT)} expected')
    scene = [0.0] + [DOWN + n * BAR for n in SCENE_BARS[1:]] + [float(LEN)]
    at, length, tempo = [], [], []
    for i, (a, b) in enumerate(cut):
        start = scene[i] + (0.25 if i == 0 else 0.3)
        limit = scene[i + 1] + 0.15 if i + 1 < len(cut) else LEN - 1.0
        if b - a > limit - start:
            start = scene[i] + (0.1 if i == 0 else 0.12)
        speed = max(1.0, (b - a) / (limit - start))
        if speed > 1.12:
            raise SystemExit(f'phrase {i + 1}: {b - a:.2f} s does not fit {limit - start:.2f} s — record it faster')
        at.append(start); length.append((b - a) / speed); tempo.append(speed)
    parts, labels = [], []
    for i, ((a, b), t) in enumerate(zip(cut, at)):
        ms = int(t * 1000)
        speed = f",atempo={tempo[i]:.4f}" if tempo[i] > 1.0 else ""
        parts.append(f"[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS{speed},afade=t=in:d=0.03,"
                     f"afade=t=out:st={length[i] - 0.06:.2f}:d=0.06,adelay={ms}|{ms}[v{i}]")
        labels.append(f"[v{i}]")
    graph = ";".join(parts) + ";" + "".join(labels) + \
        f"amix=inputs={len(cut)}:normalize=0,apad=whole_dur={LEN},atrim=0:{LEN},loudnorm=I=-16:TP=-1.5:LRA=11[voice]"
    Path(out).mkdir(parents=True, exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', voice, '-filter_complex', graph, '-map', '[voice]',
                    '-ar', '48000', '-ac', '2', str(Path(out) / 'voice_track.wav')], check=True)
    srt = "\n".join(f"{i + 1}\n{stamp(at[i])} --> {stamp(at[i] + length[i] + 0.3)}\n{TEXT[i]}\n"
                    for i in range(len(TEXT)))
    (Path(out) / 'promo_voice.srt').write_text(srt, encoding='utf-8')
    for i, t in enumerate(at):
        print(f"{i + 1}: {t:5.2f}–{t + length[i]:5.2f} s" + (f"  x{tempo[i]:.3f}" if tempo[i] > 1.0 else ""))


if __name__ == '__main__':
    main(*sys.argv[1:4])
