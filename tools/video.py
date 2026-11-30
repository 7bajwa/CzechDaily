"""Render video lessons to MP4, landscape 16:9 and portrait 9:16, from the same scenes the live player uses.

Usage: python tools/video.py [day ...]      (default: days 01-10 that have a lesson)
Output: video/<day>-landscape.mp4, video/<day>-portrait.mp4, video/index.json.
Each step is drawn once by the browser (window.__render) and held for exactly as long as its narration;
narration = the premade clips from tools/tts.py, plus quiz chimes/ticks and a soft ducked music bed.
"""
import asyncio, json, subprocess, sys, tempfile, wave
from pathlib import Path
import numpy as np
from playwright.async_api import async_playwright
from tts import ROOT, CLIPS, clip_name, serve, synth

SR = 24000
GAP = .25  # silence between spoken chunks, same as the live player
ASPECTS = {"landscape": (1920, 1080), "portrait": (1080, 1920)}


def decode(path):
    pcm = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(pcm, np.int16).astype(np.float32) / 32768


def tone(notes, length):
    """Sine notes [(freq, start_s)] with exponential decay - same sounds as player.js sfx()."""
    out = np.zeros(int(SR * (max(s for _, s in notes) + length)), np.float32)
    t = np.arange(int(SR * length)) / SR
    for f, s in notes:
        i = int(SR * s)
        out[i:i + len(t)] += .35 * np.sin(2 * np.pi * f * t) * np.exp(-t * 6 / length)
    return out


CHIME, TICK = tone([(880, 0), (1320, .12)], .5), tone([(1000, 0)], .06)


def music_bed(n):
    """Quiet, upbeat pluck arpeggio over C - G - Am - F (120 bpm), looped for the whole lesson."""
    beat = .25  # eighth notes at 120 bpm
    chords = [[261.6, 329.6, 392.0, 523.3], [196.0, 246.9, 293.7, 392.0], [220.0, 261.6, 329.6, 440.0], [174.6, 220.0, 261.6, 349.2]]
    bar = []
    for ch in chords:
        for k in range(8):
            f = ch[[0, 1, 2, 3, 2, 1, 2, 3][k]]
            t = np.arange(int(SR * beat)) / SR
            bar.append((np.sin(2 * np.pi * f * t) + .3 * np.sin(4 * np.pi * f * t)) * np.exp(-t * 9))
    loop = np.concatenate(bar).astype(np.float32)
    return np.tile(loop, n // len(loop) + 1)[:n]


async def timeline(day, steps):
    """Return per-step durations and the mixed narration track."""
    clipmap = json.loads((ROOT / "audio" / f"{day}.json").read_text("utf-8"))
    sem, cache, parts, durs = asyncio.Semaphore(4), {}, [], []
    for s in steps:
        seg = []
        if s["tick"]:
            seg.append(TICK)
        for c in s["speech"]:
            if c.get("sfx"):
                seg.append(CHIME[:int(SR * .45)])
                continue
            key = ("cs|" if c["cz"] else "en|") + c["text"]
            f = clipmap.get(key) or clip_name(key)
            if not (CLIPS / f).exists():
                await synth(key, sem)  # sentence not seen by tts.py yet
            if f not in cache:
                cache[f] = decode(CLIPS / f)
            seg += [cache[f], np.zeros(int(SR * GAP), np.float32)]
        body = np.concatenate(seg) if seg else np.zeros(0, np.float32)
        hold = max(len(body) / SR, s["pause"] if s["tick"] else 0) + (0 if s["tick"] else s["pause"])
        track = np.zeros(int(SR * hold), np.float32)
        track[:len(body)] = body[:len(track)]
        parts.append(track)
        durs.append(len(track) / SR)
    voice = np.concatenate(parts)
    # duck the music under speech: envelope from voice loudness, smoothed over ~0.3 s
    env = np.convolve(np.abs(voice), np.ones(SR // 3) / (SR // 3), mode="same")
    duck = np.where(env > .01, .025, .07).astype(np.float32)
    duck = np.convolve(duck, np.ones(SR // 5) / (SR // 5), mode="same")
    mix = voice + music_bed(len(voice)) * duck
    return durs, np.clip(mix / max(1, np.abs(mix).max()), -1, 1)


def write_wav(path, x):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype(np.int16).tobytes())


async def render(day, page, base, tmp):
    await page.goto(f"{base}?render=1#/day/{day}")
    await page.wait_for_selector("#lessonText")
    steps = await page.evaluate("d => __render.init(d)", day)
    durs, mix = await timeline(day, steps)
    audio = tmp / f"{day}.wav"
    write_wav(audio, mix)
    for name, (w, h) in ASPECTS.items():
        await page.set_viewport_size({"width": w, "height": h})
        frames = tmp / f"{day}-{name}"
        frames.mkdir(exist_ok=True)
        lines = []
        for i, dur in enumerate(durs):
            await page.evaluate("i => __render.show(i)", i)
            png = frames / f"{i:04d}.png"
            await page.screenshot(path=str(png))
            lines += [f"file '{png.as_posix()}'", f"duration {dur:.3f}"]
        lines.append(f"file '{png.as_posix()}'")  # concat demuxer needs the last frame repeated
        (frames / "list.txt").write_text("\n".join(lines), "utf-8")
        out = ROOT / "video" / f"{day}-{name}.mp4"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(frames / "list.txt"), "-i", str(audio),
                        "-fps_mode", "cfr", "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "30", "-tune", "stillimage",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "64k", "-shortest", "-movflags", "+faststart", str(out)], check=True)
        print(day, name, f"{sum(durs) / 60:.1f} min", f"{out.stat().st_size / 1e6:.1f} MB", flush=True)


async def main(days):
    lessons = json.loads((ROOT / "lessons/index.json").read_text("utf-8"))
    days = days or [d for d in lessons if int(d) <= 10]
    (ROOT / "video").mkdir(exist_ok=True)
    with serve(8798) as base, tempfile.TemporaryDirectory() as tmp:
        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page()
            for day in days:
                await render(day, page, base, Path(tmp))
            await browser.close()
    done = sorted(d for d in lessons if all((ROOT / "video" / f"{d}-{a}.mp4").exists() for a in ASPECTS))
    (ROOT / "video" / "index.json").write_text(json.dumps(done), "utf-8")


if __name__ == "__main__":
    assert len(music_bed(3 * SR + 1)) == 3 * SR + 1 and CHIME.max() <= .71  # cheap self-check of the synth helpers
    asyncio.run(main(sys.argv[1:]))
