"""DWH demo video: start of every narration line in the voice files S01.mp3 ... S12.mp3 (one file per scene, lines
separated by pauses). N-1 pauses of a file split it into the N lines of TEXT (scenes.cjs): the pauses
closest to where the lines should end by their letter counts (the speaker reads at an even pace; an abbreviation read letter by letter counts three letters each); the result,
timings.json, gives for each scene the second where each line starts and the end of the speech.
Usage: python3 voice_timings.py <voice dir>    (writes timings.json next to this script)"""
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def line_words() -> dict:   # words of every line of every scene (scenes.cjs TEXT)
    out = subprocess.run(['node', '-e', "const S=require(process.argv[1]); const r={}; for (const [k,v] of Object.entries(S.TEXT)) r[k]=v.map(l=>l.replace(/\\b(?:[A-Z]-)+[A-Z]\\b|\\b[A-Z]{2,}\\b/g,m=>'x'.repeat(m.replace(/-/g,'').length*3)).replace(/[^A-Za-z0-9]/g,'').length); "
                          "console.log(JSON.stringify(r))", str(HERE / 'scenes.cjs')], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def choose(gaps: list, words: list, start: float, end: float) -> list:
    """The pauses that end the lines: the n-1 pauses closest to where the lines should end by their word counts,
    longer pauses preferred (a pause inside a sentence is short). Dynamic programming over the pauses in order."""
    n = len(words); total = sum(words); acc = 0; expect = []
    for w in words[:-1]:
        acc += w; expect.append(start + (end - start) * acc / total)
    cost = lambda k, g: (((g[0] + g[1]) / 2 - expect[k]) / (end - start)) ** 2 * 100 - min(g[1] - g[0], 1.2) * 0.5
    best = {}   # (k, j) -> (cost, path)
    for j, g in enumerate(gaps):
        best[(0, j)] = (cost(0, g), [j])
    for k in range(1, n - 1):
        for j, g in enumerate(gaps):
            prev = [best[(k - 1, i)] for i in range(j) if (k - 1, i) in best]
            if prev:
                c, path = min(prev, key=lambda x: x[0]); best[(k, j)] = (c + cost(k, g), path + [j])
    final = [v for (k, j), v in best.items() if k == n - 2]
    return [gaps[j] for j in min(final, key=lambda x: x[0])[1]] if final else []


def pauses(path: Path) -> tuple[list[tuple[float, float]], float, float]:
    log = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(path), '-af', 'silencedetect=noise=-38dB:d=0.18', '-f', 'null', '-'],
                         capture_output=True, text=True).stderr
    starts = [float(x) for x in re.findall(r'silence_start: ([\d.]+)', log)]
    ends = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', log)]
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                               capture_output=True, text=True).stdout)
    gaps = list(zip(starts, ends + [dur] * (len(starts) - len(ends))))
    speech_start = gaps[0][1] if gaps and gaps[0][0] < 0.05 else 0.0
    speech_end = gaps[-1][0] if gaps and gaps[-1][1] >= dur - 0.05 else dur
    inner = [(a, b) for a, b in gaps if a > speech_start + 0.1 and b < speech_end - 0.1]
    return inner, speech_start, speech_end


def main(voice_dir: str) -> None:
    words = line_words(); result = {}
    for scene, ws in sorted(words.items()):
        n = len(ws)
        f = next((p for p in Path(voice_dir).glob(scene + '.*')), None)
        if f is None:
            print(f'{scene}: no voice file'); continue
        inner, start, end = pauses(f)
        cut = choose(inner, ws, start, end) if n > 1 else []
        if len(cut) < n - 1:
            raise SystemExit(f'{scene}: {n} lines, only {len(cut) + 1} found — check the pauses between lines')
        result[scene] = [round(start, 2)] + [round(b - 0.05, 2) for _, b in cut] + [round(end, 2)]
        print(scene, result[scene])
    (HERE / 'timings.json').write_text(json.dumps(result, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1])
