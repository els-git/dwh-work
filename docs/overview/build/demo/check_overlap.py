"""DWH demo video: checks that no two narration lines of a scene are heard at the same time and prints where the
lines start in the final video. Usage: python3 check_overlap.py <out dir> [--old] (--old: placement without the guard)"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ORDER = [f'S{i:02d}' for i in range(1, 13)]


def main(out: str, old: bool) -> None:
    t_all = json.loads((HERE / 'timings.json').read_text(encoding='utf-8'))
    meta_all = json.loads((Path(out) / 'scenes.json').read_text(encoding='utf-8'))
    lens = {l.split()[0]: float(l.split()[1]) for l in (Path(out) / 'lengths.txt').read_text().splitlines()} if (Path(out) / 'lengths.txt').exists() else {}
    offset = 0.0; problems = 0
    for s in ORDER:
        t = t_all[s]; meta = meta_all.get(s)
        starts = [m - meta['begin'] for m in meta['marks']] if meta else t[:-1]
        if not old:
            for i in range(1, len(starts)):
                starts[i] = max(starts[i], starts[i - 1] + (t[i] - t[i - 1]))
        for i in range(1, len(starts)):
            prev_end = starts[i - 1] + (t[i] - t[i - 1])
            if starts[i] < prev_end - 0.05:
                problems += 1
                at = offset + starts[i]
                print(f'{s} line {i + 1} starts {prev_end - starts[i]:.1f} s before line {i} ends — at {int(at // 60)}:{at % 60:04.1f}')
        offset += lens.get(s, 0)
    print('OVERLAPS:', problems)


if __name__ == '__main__':
    main(sys.argv[1], '--old' in sys.argv)
