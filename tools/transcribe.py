"""Transcribe every sources/<day>/*.mp4 to <id>.transcript.txt (timestamped) with faster-whisper.

Usage: python tools/transcribe.py [day ...]
Also writes <id>.sheet*.jpg contact sheets of on-screen text (one frame per 4 s) for spelling checks.
"""
import subprocess, sys
from pathlib import Path
import os
import numpy as np

try:  # pip wheels nvidia-cublas-cu12 / nvidia-cudnn-cu12 ship the DLLs ctranslate2 needs on Windows
    import nvidia.cublas, nvidia.cudnn
    for pkg in (nvidia.cublas, nvidia.cudnn):
        bin_dir = os.path.join(list(pkg.__path__)[0], "bin")
        os.add_dll_directory(bin_dir)
        os.environ["PATH"] = bin_dir + os.pathsep + os.environ["PATH"]
except ImportError:
    pass
from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parent.parent


def main(days):
    model = WhisperModel("large-v3", device="cuda", compute_type="float16")
    for mp4 in sorted((ROOT / "sources").glob("*/*.mp4")):
        if days and mp4.parent.name not in days:
            continue
        out = mp4.with_suffix(".transcript.txt")
        if not out.exists():
            # Narration is English with Czech examples; forcing "en" stops Whisper translating it into Czech.
            pcm = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(mp4), "-f", "s16le", "-ac", "1", "-ar", "16000", "-"],
                                 capture_output=True, check=True).stdout
            audio = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768
            segs, info = model.transcribe(audio, language="en", vad_filter=True, beam_size=5,
                                          initial_prompt="Dobrý den. In Czech we say ahoj, děkuji, na shledanou, paní Nováková, pane Nováku.")
            lines = [f"[{s.start:6.1f}] {s.text.strip()}" for s in segs]
            out.write_text(f"# lang={info.language} p={info.language_probability:.2f}\n" + "\n".join(lines), "utf-8")
            print(mp4.parent.name, mp4.stem, info.language, len(lines), flush=True)
        if not list(mp4.parent.glob(mp4.stem + ".sheet*.jpg")):
            subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(mp4), "-vf",
                            "fps=1/4,scale=320:-2,tile=6x3", str(mp4.parent / (mp4.stem + ".sheet%02d.jpg"))])


if __name__ == "__main__":
    main(sys.argv[1:])
