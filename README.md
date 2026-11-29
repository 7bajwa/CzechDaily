# CzechDaily

Learn Czech in 60 short daily lessons. A static web app — no build step, no server code.

- **New lessons** — rewritten and expanded lessons with clickable, spoken Czech words, a "Read lesson aloud" mode (English parts in an English voice, Czech parts in a Czech voice), vocabulary tables and interactive exercises (multiple choice, listening, typing with accent keys, matching pairs).
- **Scoring** — every lesson earns a five-armed star: each 20 % of the exercise score lights one arm, a perfect score gives the full star. The top bar shows all 60 days with their stars and which ones are finished.
- **Old version** — the original daily emails with the embedded videos and links to the original exercises. Hidden by default; turn it on in **Settings ⚙ → Show old version pages**.

Progress is stored in the browser (`localStorage`). Use Settings → Export / Import to move it between devices.

For the best listening experience install a Czech voice in your operating system (Windows: Settings → Time & language → Speech → Add voices → Czech).

## Run locally

```
python -m http.server 8765
```

Then open http://localhost:8765.

## Adding a new day

1. Save the email as `emails/NN.pdf` (kept local, not committed).
2. Add an entry `"NN"` to `data/old.json` with title, text, `videos` (YouTube IDs), `exerciseVideos`, `forms` and `links`. This alone makes the old-version page appear.
3. Download the material and transcribe the videos (needs `yt-dlp`, `ffmpeg`, `faster-whisper`; raw files go to `sources/NN/`, which is not committed):
   ```
   python tools/fetch.py NN
   python tools/transcribe.py NN
   ```
4. Write the improved lesson as `lessons/NN.json` (see `lessons/01.json` for the format). Wrap every Czech word in `{curly braces}` to make it clickable and spoken.
5. Validate and re-index:
   ```
   python tools/build_index.py
   ```
6. Pre-record the voices (English teacher + native Czech speaker, neural TTS) so the lesson, its words and its video lesson play real recordings instead of the browser voice:
   ```
   python tools/tts.py NN
   ```
   Clips go to `audio/clips/` (content-addressed, only new sentences are recorded) with a map in `audio/NN.json`.
7. Commit and push — GitHub Pages updates automatically.

## Video lessons

Every lesson has a **🎬 Watch video lesson** button (`#/watch/NN`). The player builds a narrated lesson from the lesson JSON — title, goals, explanations, a listen-and-repeat vocabulary drill and a timed quiz — and plays it live with the pre-recorded voices. It fits landscape screens as 16:9 and phones as 9:16, and the quiz is interactive: tap an answer and it reveals right/wrong (tick *Auto-answer quizzes* for hands-free viewing).

To export the same lessons as MP4 files (landscape 1920×1080 and portrait 1080×1920):

```
python tools/video.py            # days 01–10, or: python tools/video.py 11 12
```

Files land in `video/` (not committed — upload them to YouTube or a release). Needs `pip install edge-tts playwright numpy`, `python -m playwright install chromium` and `ffmpeg`.

## Lesson format

```json
{
  "title": "…", "topic": "…", "intro": "…", "goals": ["…"],
  "sections": [{ "h": "Heading", "html": "<p>HTML with {Czech words}</p>" }],
  "vocab": [["czech", "english", "note"]],
  "summary": "<ul><li>…</li></ul>",
  "exercises": [
    { "type": "choice", "q": "…", "options": ["…"], "answer": 0, "explain": "…" },
    { "type": "listen", "q": "Listen…", "say": "Czech text", "options": ["…"], "answer": 1 },
    { "type": "type",   "q": "…", "answer": ["main", "alternative"] },
    { "type": "match",  "q": "…", "pairs": [["czech", "english"]] }
  ]
}
```
