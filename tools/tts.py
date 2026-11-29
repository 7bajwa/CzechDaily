"""Pre-render every sentence a lesson (page + video) can say into audio/clips/*.mp3.

Usage: python tools/tts.py [day ...]        (default: every day in lessons/index.json)
Writes audio/<day>.json mapping "cs|text" / "en|text" -> clip file name, which app.js plays
instead of the browser voice. Clips are content-addressed, so re-runs only render new sentences.
Needs: pip install edge-tts playwright && python -m playwright install chromium; ffmpeg.
"""
import asyncio, contextlib, functools, hashlib, http.server, json, subprocess, sys, tempfile, threading
from pathlib import Path
import edge_tts
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
CLIPS = ROOT / "audio" / "clips"
# Host = cheerful English teacher, native = Czech speaker at learner speed (app treats 0.85 as 1x).
VOICES = {"en": ("en-US-EmmaMultilingualNeural", "+5%"), "cs": ("cs-CZ-VlastaNeural", "-10%")}


def clip_name(key):
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:14] + ".mp3"


async def synth(key, sem):
    out = CLIPS / clip_name(key)
    if out.exists():
        return
    lang, text = key.split("|", 1)
    voice, rate = VOICES[lang]
    async with sem:
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "raw.mp3"
            for attempt in range(4):
                try:
                    await edge_tts.Communicate(text, voice, rate=rate).save(str(raw))
                    break
                except Exception as e:  # service hiccups / rate limits: back off and retry
                    if attempt == 3:
                        raise RuntimeError(f"TTS failed for {key!r}: {e}")
                    await asyncio.sleep(2 * (attempt + 1))
            # 32 kbps mono keeps 60 lessons of audio small enough for GitHub Pages
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(raw), "-ac", "1", "-ar", "24000", "-b:a", "32k", str(out)], check=True)


@contextlib.contextmanager
def serve(port=8799):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{port}/"
    finally:
        srv.shutdown()


async def collect(base, day, page):
    await page.goto(f"{base}#/day/{day}")
    await page.wait_for_selector("#lessonText")
    return await page.evaluate("d => collectSpeech(d)", day)


async def main(days):
    CLIPS.mkdir(parents=True, exist_ok=True)
    days = days or json.loads((ROOT / "lessons/index.json").read_text("utf-8"))
    sem = asyncio.Semaphore(4)
    with serve() as base:
        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page()
            for day in days:
                keys = await collect(base, day, page)
                assert keys and all("|" in k for k in keys), f"day {day}: nothing to say"
                await asyncio.gather(*(synth(k, sem) for k in keys))
                (ROOT / "audio" / f"{day}.json").write_text(
                    json.dumps({k: clip_name(k) for k in sorted(keys)}, ensure_ascii=False, indent=0), "utf-8")
                print(day, len(keys), "clips", flush=True)
            await browser.close()
    # Drop clips no lesson references any more (old wording) so the repo does not keep dead audio.
    used = {f for m in (ROOT / "audio").glob("*.json") for f in json.loads(m.read_text("utf-8")).values()}
    stale = [c for c in CLIPS.glob("*.mp3") if c.name not in used]
    for c in stale:
        c.unlink()
    print(len(stale), "unused clips removed")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
