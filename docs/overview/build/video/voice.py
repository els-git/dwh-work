"""DWH promo: lays the narration on the scenes. Takes one voice file with all phrases in order and the cue file
(voice_cues.txt: phrase number, start and end of the phrase in the voice file, seconds), places phrase N at the start
of scene N + 0.3 s (TIMELINE of stage.html, bar grid of the music) and writes voice_track.wav (48 kHz, -16 LUFS) and
promo_voice.srt (subtitles at the real phrase times). Usage: python3 voice.py <voice file> <cue file> <out dir>"""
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
    at = [0.25] + [DOWN + n * BAR + 0.3 for n in SCENE_BARS[1:]]
    parts, labels = [], []
    for i, ((a, b), t) in enumerate(zip(cut, at)):
        ms = int(t * 1000)
        parts.append(f"[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS,afade=t=in:d=0.03,"
                     f"afade=t=out:st={b - a - 0.06:.2f}:d=0.06,adelay={ms}|{ms}[v{i}]")
        labels.append(f"[v{i}]")
    graph = ";".join(parts) + ";" + "".join(labels) + \
        f"amix=inputs={len(cut)}:normalize=0,apad=whole_dur={LEN},atrim=0:{LEN},loudnorm=I=-16:TP=-1.5:LRA=11[voice]"
    Path(out).mkdir(parents=True, exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', voice, '-filter_complex', graph, '-map', '[voice]',
                    '-ar', '48000', '-ac', '2', str(Path(out) / 'voice_track.wav')], check=True)
    srt = "\n".join(f"{i + 1}\n{stamp(at[i])} --> {stamp(at[i] + cut[i][1] - cut[i][0] + 0.3)}\n{TEXT[i]}\n"
                    for i in range(len(TEXT)))
    (Path(out) / 'promo_voice.srt').write_text(srt, encoding='utf-8')
    for i, t in enumerate(at):
        print(f"{i + 1}: {t:5.2f}–{t + cut[i][1] - cut[i][0]:5.2f} s")


if __name__ == '__main__':
    main(*sys.argv[1:4])
