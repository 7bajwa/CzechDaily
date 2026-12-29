"""Download every resource listed in data/old.json into sources/<day>/.

Usage: python tools/fetch.py [day ...]
Needs: yt-dlp (python -m yt_dlp), ffmpeg.
Canva slide decks become slides<N>.txt (text per slide) plus slides<N>-<NN>.mp4 (the recordings on them).
"""
import json, re, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36"}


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


def canva_text(node):
    """All text runs below a node, in document order (runs sit in {"a": {"C": {"A": [...]}}})."""
    if isinstance(node, list):
        return [t for v in node for t in canva_text(v)]
    if not isinstance(node, dict):
        return []
    out = []
    a = node.get("a")
    if isinstance(a, dict) and isinstance(a.get("C"), dict):
        out = [r["A"] for r in a["C"].get("A") or [] if isinstance(r, dict) and isinstance(r.get("A"), str)]
        out += [r for r in a["C"].get("A") or [] if isinstance(r, str)]
    return ["".join(out).strip()] * bool(out) + [t for k, v in node.items() if not (out and k == "a") for t in canva_text(v)]


def fetch_canva(url, out, n):
    # shortcut: reads Canva's minified page data, recheck the keys if a deck comes back empty
    m = re.search(r'bootstrap_json__">(.*?)</script>', get(url), re.S)
    doc = json.loads(m.group(1))["page"]["Bj"]["A"]
    pages = [canva_text(p) for p in doc["D"]["A"]["A"]]
    if not any(pages):
        raise ValueError("no slide text found")
    (out / f"slides{n}.txt").write_text("\n\n".join(f"## Slide {i}\n" + "\n".join(t for t in p if t) for i, p in enumerate(pages, 1)), "utf-8")
    for i, f in enumerate(doc.get("J") or [], 1):
        dst = out / f"slides{n}-{i:02d}.mp4"
        small = [x for x in f["files"] if x["quality"] == "480P"] or f["files"]
        if not dst.exists():
            dst.write_bytes(urllib.request.urlopen(urllib.request.Request(small[0]["url"], headers=UA), timeout=120).read())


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
                if "canva.com/design" in link["url"]:
                    fetch_canva(link["url"], out, i)
                    continue
                (out / f"link{i}.html").write_text(get(link["url"]), "utf-8")
            except Exception as e:
                print("  failed:", e)


if __name__ == "__main__":
    main(sys.argv[1:])
