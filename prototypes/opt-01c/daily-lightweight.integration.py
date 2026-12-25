"""Offline E30 supervisor; standard library only, sequential workers, no network.

Use the previous E23 worker protocol and exact E22 fixtures. A small Python
supervisor replaces the Node process that used 53 MiB in E23. E30 keeps the same budget and worker configuration. Worker stdout is
spooled to a temporary file, not kept in memory. Both OS RSS high-water marks
are included; the sum is a conservative upper bound, not a simultaneous sample.
"""
import json
import os
import platform
import resource
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

MIB = 1024**2
BUDGET = 1024 * MIB
TARGET = BUDGET * 9 // 10
FLAGS = ['--max-old-space-size=288', '--max-semi-space-size=4', '--expose-gc']
ALLOCATOR = {'MALLOC_ARENA_MAX': '2', 'MALLOC_TRIM_THRESHOLD_': '65536', 'MALLOC_MMAP_THRESHOLD_': '131072'}
REFERENCE = [
    ('70e7b26d7bde244174c514496145c269c44f19796c3d2652b28fd8431c1d6cb7', 300, 300, 0, 349, 300, 0, 348, 119, 3794496, 359, 61, 10982036, 3411759),
    ('dab66be2deaa8664073ae6f958f8c87309696487fd029fcaf808aba57cecd1cb', 330, 342, 12, 379, 42, 12, 102, 180, 7557409, 365, 61, 18093540, 3762913),
    ('c43d270dde1fcfe880154ad62c2053fc9895622e4cf4d5b2383b089d68d4dc41', 342, 366, 24, 391, 30, 18, 96, 241, 11443842, 487, 61, 26692234, 3886433),
    ('93d0d998a5b76e8b6a0cb329dc27d0e2b0c8fc7ea7dd5317a31ec3c15bc4efcf', 348, 372, 24, 397, 12, 6, 66, 302, 15390179, 365, 61, 19593160, 3946337),
]
KEYS = ['artifactDigest', 'details', 'registered', 'held', 'indexedUrls', 'added', 'removed', 'changed', 'storedObjects', 'storedBytes']
IO_KEYS = ['gets', 'sets', 'readBytes', 'writeBytes']
PREFIX = b'OPT-01F4E23_WORKER '


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def validate_report(result, day):
    r = result['report']
    for key, value in {'integrity': 'pass', 'day': day + 1, 'cas': day + 2, 'evidenceBuilds': 3 * (day + 1), 'externalCalls': 0, 'translationCalls': 0}.items():
        require(result.get(key) == value, f'Worker protocol mismatch: day {day + 1} {key}')
    expected = dict(zip(KEYS, REFERENCE[day][:len(KEYS)]))
    expected['refreshIO'] = dict(zip(IO_KEYS, REFERENCE[day][len(KEYS):]))
    expected.update(selected=300, revision=day + 2, ledger=day + 1, evidenceBuilds=3, missingProviderRejected=day == 2, knownRoutes=REFERENCE[day][2])
    for key, value in expected.items():
        require(r.get(key) == value, f'E22 parity mismatch: day {day + 1} {key}')
    peak = result['peakRssBytes']
    require(isinstance(peak, int) and 0 < r['processPeakRssBytes'] <= peak < BUDGET and result['withinBudget'] is True, 'Invalid worker RSS measurement')
    return {**r, 'pid': result['pid'], 'workerPeakRssBytes': peak, 'workerElapsedMs': result['elapsedMs'], 'collections': result['collections'], 'phasePeaks': result.get('phasePeaks', []), 'tailPeaks': result.get('tailPeaks', [])}


def summarize_rss(parent, workers):
    require(isinstance(parent, int) and parent > 0 and workers and all(isinstance(n, int) and n > 0 for n in workers), 'Invalid RSS measurement')
    upper = parent + max(workers)
    return dict(parentPeakRssBytes=parent, maxWorkerPeakRssBytes=max(workers), aggregateUpperBoundRssBytes=upper, budgetBytes=BUDGET, targetBytes=TARGET, withinBudget=upper < BUDGET, reserveGoalAchieved=upper <= TARGET, reserveBytes=BUDGET-upper)


def run():
    require(platform.system() == 'Linux' and platform.libc_ver()[0] == 'glibc', 'E30 native allocator benchmark requires glibc Linux')
    node = shutil.which('node')
    require(node is not None, 'Node executable required')
    script = Path(__file__).with_name('daily-capacity.integration.mjs').resolve()
    env = {key: os.environ.get(key, fallback) for key, fallback in [('PATH', ''), ('TZ', 'UTC'), ('LANG', 'C.UTF-8')]}
    env.update(ALLOCATOR)
    started = time.monotonic()
    reports = []
    print('OPT-01F4E30_CONFIG ' + json.dumps(dict(workerFlags=FLAGS, allocator=ALLOCATOR, budgetBytes=BUDGET, targetBytes=TARGET)), flush=True)
    with tempfile.TemporaryDirectory(prefix='opt-e30-daily-') as tmp:
        checkpoint = str(Path(tmp) / 'checkpoint.json')
        for day in range(4):
            with tempfile.TemporaryFile(dir=tmp) as log:
                child = subprocess.run([node, *FLAGS, str(script), '60', 'phase-checkpoints', '4', str(day), checkpoint], env=env, stdout=log, stderr=subprocess.STDOUT, timeout=480, check=False)
                log.seek(0)
                if child.returncode != 0:
                    print(log.read(2*MIB).decode('utf-8', 'replace'), flush=True)
                    raise RuntimeError(f'Isolated worker {day + 1} failed ({child.returncode})')
                results = []
                for line in log:
                    require(len(line) <= 2*MIB, 'Worker log line too large')
                    if line.startswith(PREFIX):
                        results.append(json.loads(line[len(PREFIX):]))
                require(len(results) == 1, 'Missing or duplicate worker report')
                reports.append(validate_report(results[0], day))
                print('OPT-01F4E30_DAY ' + json.dumps(reports[-1], separators=(',', ':')), flush=True)
    parent = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024
    rss = summarize_rss(parent, [r['workerPeakRssBytes'] for r in reports])
    print('OPT-01F4E30_ISOLATED ' + json.dumps(dict(integrity='pass', days=4, cas=5, evidenceBuilds=12, externalCalls=0, translationCalls=0, e22ExactParity=True, elapsedMs=round((time.monotonic()-started)*1000), reports=reports, **rss), separators=(',', ':')), flush=True)
    require(rss['withinBudget'], 'Aggregate RSS must be below 1 GiB')
    require(rss['reserveGoalAchieved'], 'Aggregate RSS must retain at least 10% headroom')


if __name__ == '__main__':
    run()
