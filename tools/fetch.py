"""Download every resource listed in data/old.json into sources/<day>/.

Usage: python tools/fetch.py [day ...]
Needs: yt-dlp (python -m yt_dlp), ffmpeg.
"""
import json, re, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "Mozilla/5.0"}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read().decode("utf-8", "replace")


def ytdlp(vid, out):
    subprocess.run([sys.executable, "-m", "yt_dlp", "-q", "--no-warnings", "--no-overwrites",
                    "-f", "bv*[vcodec^=avc1][width<=1280][height<=1280]+ba[ext=m4a]/b", "--merge-output-format", "mp4",
                    "--write-info-json", "--sleep-requests", "1", "-o", str(out / "%(id)s.%(ext)s"),
                    f"https://www.youtube.com/watch?v={vid}"], check=False)


def parse_form(html):
    m = re.search(r"FB_PUBLIC_LOAD_DATA_ = (.*?);\s*</script>", html, re.S)
    if not m:
        return None
    data = json.loads(m.group(1))
    items = []
    for it in data[1][1] or []:
        q = {"title": it[1], "desc": it[2], "type": it[3]}
        if it[4]:
            q["fields"] = [{"options": [o[0] for o in (f[1] or [])]} for f in it[4]]
        if len(it) > 6 and it[6]:
            q["media"] = it[6]
        items.append(q)
    return {"title": data[3] if len(data) > 3 else "", "desc": data[1][0], "items": items}


def main(days):
    old = json.loads((ROOT / "data/old.json").read_text("utf-8"))
    for day, d in old.items():
        if days and day not in days:
            continue
        out = ROOT / "sources" / day
        out.mkdir(parents=True, exist_ok=True)
        for vid in d["videos"] + d["exerciseVideos"]:
            print(day, "video", vid, flush=True)
            ytdlp(vid, out)
        for i, url in enumerate(d["forms"], 1):
            print(day, "form", i, flush=True)
            html = get(url)
            (out / f"form{i}.html").write_text(html, "utf-8")
            parsed = parse_form(html)
            if parsed:
                (out / f"form{i}.json").write_text(json.dumps(parsed, ensure_ascii=False, indent=1), "utf-8")
        for i, link in enumerate(d["links"], 1):
            print(day, "link", link["url"], flush=True)
            if "playlist" in link["url"]:
                continue
            try:
                (out / f"link{i}.html").write_text(get(link["url"]), "utf-8")
            except Exception as e:
                print("  failed:", e)


if __name__ == "__main__":
    main(sys.argv[1:])
