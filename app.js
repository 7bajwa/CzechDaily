/* CzechDaily - 60 daily Czech lessons. Plain JS, no build step. */
const TOTAL_DAYS = 60;
const KEY = "czechdaily.v1";
const $ = (s, el = document) => el.querySelector(s);
const pad = n => String(n).padStart(2, "0");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let store = load();
let OLD = {}, LESSONS = [];
const lessonCache = {};

function load() {
  try { return Object.assign({ progress: {}, settings: { old: false, rate: 0.85, voice: "" }, week: {} }, JSON.parse(localStorage.getItem(KEY))); }
  catch { return { progress: {}, settings: { old: false, rate: 0.85, voice: "" }, week: {} }; }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} }
const prog = d => store.progress[d] || {};
const starsOf = d => Math.round((prog(d).best || 0) * 5);
const vr = () => store.settings.vrate || 1;  // video/voice playback speed
const vol = () => store.settings.vol ?? 1;

/* ---------- star with 5 arms, each arm lights up per 20 % ---------- */
function starSVG(n, size = 24) {
  const c = 12, R = 11, r = 4.6, arms = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * 2 * Math.PI / 5, l = a - Math.PI / 5, rr = a + Math.PI / 5;
    const p = [[c, c], [c + r * Math.cos(l), c + r * Math.sin(l)], [c + R * Math.cos(a), c + R * Math.sin(a)], [c + r * Math.cos(rr), c + r * Math.sin(rr)]];
    arms.push(`<polygon points="${p.map(q => q.map(v => v.toFixed(2)).join(",")).join(" ")}" fill="var(${i < n ? "--star" : "--star-off"})"/>`);
  }
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" role="img" aria-label="${n} of 5">${arms.join("")}</svg>`;
}

/* ---------- speech ---------- */
let voices = [];
function loadVoices() {
  voices = speechSynthesis.getVoices();
  const sel = $("#optVoice"), cz = voices.filter(v => v.lang.toLowerCase().startsWith("cs"));
  sel.innerHTML = cz.length ? cz.map(v => `<option ${v.name === store.settings.voice ? "selected" : ""}>${esc(v.name)}</option>`).join("")
    : `<option value="">No Czech voice installed (add “Czech” in OS language/speech settings)</option>`;
}
function utter(text, cz) {
  const u = new SpeechSynthesisUtterance(text);
  if (cz) {
    u.lang = "cs-CZ"; u.rate = store.settings.rate * vr();
    u.voice = voices.find(v => v.name === store.settings.voice) || voices.find(v => v.lang.toLowerCase().startsWith("cs")) || null;
  } else {
    u.lang = "en-US"; u.rate = vr();
    u.voice = voices.find(v => v.lang === "en-US" && v.localService) || voices.find(v => v.lang.startsWith("en")) || null;
  }
  u.volume = vol();
  return u;
}
/* Premade voices: tools/tts.py renders every sentence of a lesson to audio/clips/*.mp3 and maps
   "cs|text" / "en|text" -> file in audio/<day>.json. Missing clips fall back to the browser voice. */
let CLIPS = {}, playToken = 0, curDone = null, curCz = false, curClip = false, held = false, holdWaiters = [];
const audioEl = new Audio();
const clipKey = (cz, t) => (cz ? "cs|" : "en|") + t.replace(/\s+/g, " ").trim();
const speakable = t => /[\p{L}\d]/u.test(t);
async function loadClips(days) { CLIPS = Object.assign({}, ...await Promise.all([].concat(days || []).map(d => getJSON(`audio/${d}.json`).catch(() => ({}))))); }
function stopAll() {
  playToken++; held = false; audioEl.pause(); speechSynthesis.cancel();
  const r = curDone; curDone = null; r && r();
  holdWaiters.splice(0).forEach(w => w(false));
}
/* hold() pauses mid-sentence; release() continues from the same spot. */
function hold() { held = true; audioEl.pause(); speechSynthesis.pause(); }
function release() {
  if (!held) return;
  held = false;
  if (curDone && curClip) audioEl.play().catch(() => {});
  speechSynthesis.resume();
  holdWaiters.splice(0).forEach(w => w(true));
}
/* resolves true when not held (now or after release), false if playback was stopped meanwhile */
const unheld = () => held ? new Promise(r => holdWaiters.push(r)) : Promise.resolve(true);
const applyRate = () => { audioEl.playbackRate = (curCz ? store.settings.rate / 0.85 : 1) * vr(); }; // clips are recorded at the default 0.85 learner speed
function playOne(text, isCz) {
  return new Promise(res => {
    const f = CLIPS[clipKey(isCz, text)];
    const fin = () => { if (curDone === res) curDone = null; res(); };
    curDone = res; curCz = isCz; curClip = !!f;
    if (f) {
      audioEl.src = "audio/clips/" + f;
      applyRate(); audioEl.volume = vol();
      audioEl.onended = audioEl.onerror = fin;
      audioEl.play().catch(() => { if (!held) fin(); });
    } else {
      const u = utter(text, isCz); u.onend = u.onerror = fin;
      speechSynthesis.speak(u);
    }
  });
}
/* Play [{text, cz}] in order; resolves false if interrupted by another playback. */
async function playSeq(chunks, onChunk = () => {}, gap = 250) {
  stopAll();
  const tok = playToken;
  for (const c of chunks) {
    if (!(await unheld()) || tok !== playToken) return false;
    onChunk(c);
    await playOne(c.text, c.cz);
    if (tok !== playToken) return false;
    await new Promise(r => setTimeout(r, gap / vr()));
  }
  return tok === playToken;
}
function say(text) { playSeq([{ text, cz: true }]); }

/* Split rendered HTML into speech chunks: English runs for the host voice, .cz runs for the Czech voice. */
function speechChunks(root) {
  const chunks = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentElement.closest(".no-read, button, script") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  for (let n; (n = walk.nextNode());) {
    const t = n.textContent.replace(/\s+/g, " ");
    if (!t.trim()) continue;
    const czEl = n.parentElement.closest('.cz, [lang="cs"]'), isCz = !!czEl;
    const block = n.parentElement.closest("p,li,td,th,h1,h2,h3,div");
    const last = chunks[chunks.length - 1];
    if (last && last.cz === isCz && last.block === block) last.text += t;
    else chunks.push({ text: t, cz: isCz, block, el: czEl });
  }
  return chunks.filter(c => speakable(c.text)).map(c => Object.assign(c, { text: c.text.replace(/\s+/g, " ").trim() }));
}

let reading = false;
async function readAloud(root, btn) {
  const reset = () => { reading = false; btn.textContent = "▶ Read lesson aloud"; document.querySelectorAll(".speaking").forEach(e => e.classList.remove("speaking")); };
  if (reading) { stopAll(); reset(); return; }
  reading = true; btn.textContent = "■ Stop reading";
  await playSeq(speechChunks(root), c => {
    document.querySelectorAll(".speaking").forEach(e => e.classList.remove("speaking"));
    (c.el || c.block) && (c.el || c.block).classList.add("speaking");
  });
  reset();
}

/* Everything a lesson page or its video can say - used by tools/tts.py to pre-render clips. */
window.collectSpeech = async d => {
  const L = await lesson(d), keys = new Set();
  while (!$(`#lessonText[data-day="${d}"]`)) await new Promise(r => setTimeout(r, 50)); // route() may still show the previous day
  speechChunks($("#lessonText")).forEach(c => keys.add(clipKey(c.cz, c.text)));
  (JSON.stringify(L).match(/\{([^{}"]+)\}/g) || []).forEach(m => keys.add(clipKey(true, m.slice(1, -1))));
  (L.exercises || []).forEach(e => e.say && keys.add(clipKey(true, e.say)));
  if (window.videoSteps) (await videoSteps(d)).forEach(s => s.speech.forEach(c => c.text && keys.add(clipKey(c.cz, c.text))));
  return [...keys];
};

/* {Czech text} -> clickable, speakable span */
const cz = s => String(s).replace(/\{([^{}]+)\}/g, (_, t) => `<span class="cz" lang="cs" data-say="${esc(t)}">${t}</span>`);

/* ---------- data ---------- */
let WEEKS = {};
async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url); return r.json(); }
async function lesson(d) {
  if (!(d in lessonCache)) lessonCache[d] = LESSONS.includes(d) ? await getJSON(`lessons/${d}.json`).catch(() => null) : null;
  return lessonCache[d];
}
const hasDay = d => LESSONS.includes(d) || d in OLD;
const titleOf = d => (lessonCache[d] && lessonCache[d].title) || (OLD[d] && OLD[d].title) || "";

/* ---------- weeks: 12 × 5 days ---------- */
const DAYS_PER_WEEK = 5, NWEEKS = Math.ceil(TOTAL_DAYS / DAYS_PER_WEEK);
const weekDays = w => Array.from({ length: DAYS_PER_WEEK }, (_, k) => pad((w - 1) * DAYS_PER_WEEK + k + 1)).filter(d => +d <= TOTAL_DAYS);
const weekOf = d => Math.ceil(+d / DAYS_PER_WEEK);
const weekTitle = w => WEEKS[w] || (weekDays(w).some(hasDay) ? weekDays(w).filter(hasDay).map(titleOf).join(" · ") : "Coming soon");
const isDone = d => !!prog(d).done;

function renderOverall() {
  const days = Object.keys(store.progress).filter(d => /^\d\d$/.test(d));
  const stars = days.reduce((s, d) => s + starsOf(d), 0);
  $("#overall").textContent = `${days.filter(isDone).length} / ${TOTAL_DAYS} days done · ${stars} ★ arms`;
}
const nextUndone = () => { for (let i = 1; i <= TOTAL_DAYS; i++) { const d = pad(i); if (hasDay(d) && !isDone(d)) return d; } return null; };
const nextAfter = d => { for (let i = +d + 1; i <= TOTAL_DAYS; i++) if (hasDay(pad(i))) return pad(i); return null; };

/* Landing page: title, one button to the current lesson, one to all weeks. */
async function home() {
  await Promise.all(LESSONS.map(lesson));
  const nd = nextUndone(), started = Object.keys(store.progress).length > 0;
  const days = Object.keys(store.progress).filter(d => /^\d\d$/.test(d));
  const go = !store.settings.introSeen ? "#/intro" : nd ? `#/day/${nd}` : "#/weeks";
  return `<section class="hero">
    <div class="flag" aria-hidden="true"></div>
    <h1>Learn Czech in 60 days <button class="help" id="helpBtn" aria-label="How it works" aria-expanded="false">?</button></h1>
    <div class="card helptext" id="helpText" hidden>
      <p>12 weeks, 5 lessons a week. Watch the day's video lesson, then do its exercise to earn a star: every 20&nbsp;% of the score lights one arm, a perfect score gives the full star. Then move on to the next day.</p>
      <p><a href="#/intro">Show the full introduction →</a></p>
    </div>
    ${started ? `<p class="muted">${days.filter(isDone).length} / ${TOTAL_DAYS} days done · ${days.reduce((s, d) => s + starsOf(d), 0)} star arms</p>` : ""}
    <div class="hero-btns">
      <a class="btn primary big" href="${go}">▶ ${started && nd ? `Continue · Day ${+nd}: ${esc(titleOf(nd))}` : "Start learning"}</a>
      <a class="btn blue big" href="#/weeks">All weeks</a>
    </div>
  </section>`;
}

async function weeksPage() {
  await Promise.all(LESSONS.map(lesson));
  return `<div class="crumb"><a class="btn blue" href="#/">← Home</a></div><h1>All weeks</h1>
    <div class="grid">${Array.from({ length: NWEEKS }, (_, k) => {
      const w = k + 1, days = weekDays(w), any = days.some(hasDay);
      return `<a class="card ${any ? "" : "empty"}" href="#/week/${w}"><div class="kicker">Week ${w} · days ${+days[0]}-${+days[days.length - 1]}</div>
        <div><b>${esc(weekTitle(w))}</b></div>
        <div class="stars">${days.map(d => starSVG(hasDay(d) ? starsOf(d) : 0, 22)).join("")}</div>
        <div class="muted small">${days.filter(isDone).length} / ${days.length} done${store.week[w] ? ` · practice best ${Math.round(store.week[w].best * 100)} %` : ""}</div></a>`;
    }).join("")}</div>`;
}

/* First-run introduction: a few cards with Back / Next, ending on the current lesson. */
const INTRO = [
  ["{Vítejte!} Welcome", "CzechDaily teaches you Czech in 60 short daily lessons: 12 weeks with 5 lessons each. One lesson takes about 15-20 minutes."],
  ["Watch the lesson", "Every day starts with a video lesson that fills your screen. Use ⏱ to change the speed (0.5× to 2×) and 🔊 for the volume. Tap the video to pause it and tap again to continue."],
  ["Read and listen", "Scroll or swipe down below the video for the full lesson text. The video pauses while you read and continues when you come back up. Tap any blue Czech word, like {dobrý den}, to hear it, or press <b>Read lesson aloud</b>."],
  ["Practise", "When the video ends, press <b>Exercise</b>. The questions come one at a time: pick an answer, listen and choose, type the answer or match pairs. For a harder round, try again and type every answer yourself."],
  ["Earn your star", "Each exercise earns a star with five arms. Every 20&nbsp;% of your score lights one arm, and a perfect score gives the full star. Then go on to the next day, or repeat any day whenever you like."],
  ["Weeks", "Lessons are grouped into weeks. Each week has a practice round that mixes questions from all its lessons. You find every week under <b>All weeks</b> on the home page. The original course emails can be switched on in Settings ⚙."],
];
function mountIntro() {
  let k = 0;
  const nd = nextUndone() || "01";
  const draw = () => {
    const [h, t] = INTRO[k], last = k === INTRO.length - 1;
    $("#main").innerHTML = `<section class="intro card">
      <div class="dots">${INTRO.map((_, j) => `<i class="${j === k ? "on" : ""}"></i>`).join("")}</div>
      ${k === 4 ? starSVG(5, 90) : ""}<h1>${cz(h)}</h1><p>${cz(t)}</p>
      <div class="intro-btns"><button id="iBack" ${k ? "" : "hidden"}>← Back</button><span class="spacer"></span>
        ${last ? "" : `<a href="#/day/${nd}" id="iSkip" class="muted small">Skip</a>`}
        <button class="primary" id="iNext">${last ? `Start Day ${+nd} →` : "Next →"}</button></div></section>`;
    $("#iBack").onclick = () => { k--; draw(); };
    $("#iNext").onclick = () => { if (last) { store.settings.introSeen = true; save(); location.hash = `#/day/${nd}`; } else { k++; draw(); } };
    const sk = $("#iSkip"); if (sk) sk.onclick = () => { store.settings.introSeen = true; save(); };
    $("#iNext").focus();
  };
  draw();
}

async function weekPage(w) {
  const days = weekDays(w);
  await Promise.all(days.map(lesson));
  const withEx = days.filter(d => lessonCache[d] && (lessonCache[d].exercises || []).length), wp = store.week[w];
  return `<div class="crumb"><a class="btn blue big" href="#/weeks">← All weeks</a></div>
    <div class="kicker">Week ${w} · days ${+days[0]}-${+days[days.length - 1]}</div><h1>${esc(weekTitle(w))}</h1>
    <div class="grid">${days.map(d => {
      const has = hasDay(d), p = prog(d);
      return `<a class="card ${has ? "" : "empty"}" href="#/day/${d}"><div class="kicker">Day ${+d}</div>
        <div><b>${has ? esc(titleOf(d)) : "Not available yet"}</b></div>
        <div class="score">${starSVG(has ? starsOf(d) : 0, 32)} <span class="muted small">${p.done ? "finished" : p.watched ? "video watched" : ""}</span></div></a>`;
    }).join("")}</div>
    ${withEx.length ? `<div class="card"><h2 style="margin-top:0">Week ${w} practice</h2>
      <p>A mix of questions from all lessons of this week${withEx.length < days.length ? ` (days ${withEx.map(Number).join(", ")})` : ""}.</p>
      <div class="score">${starSVG(wp ? Math.round(wp.best * 5) : 0, 48)}<span class="muted small">${wp ? `Best ${Math.round(wp.best * 100)} %` : "Not attempted yet"}</span></div>
      <div class="toolbar"><a class="btn primary" href="#/week/${w}/ex">${wp ? "↻ Practice again" : "✎ Start practice"}</a><a class="btn" href="#/week/${w}/ex/type">✍ Type the answers</a></div></div>` : ""}`;
}

function crumbDay(d, view) {
  const tabs = store.settings.old && d in OLD ? `<span class="tabs"><a href="#/day/${d}" class="${view === "new" ? "on" : ""}">Lesson</a><a href="#/day/${d}/old" class="${view === "old" ? "on" : ""}">Old version</a></span>` : "";
  return `<div class="crumb no-read"><a class="btn blue" href="#/week/${weekOf(d)}">← Week ${weekOf(d)}</a><b>Day ${+d}</b><span class="t">${esc(titleOf(d))}</span>${hasDay(d) ? starSVG(starsOf(d), 22) : ""}${tabs}</div>`;
}
function pager(d) {
  const i = +d, prev = i > 1 ? `<a href="#/day/${pad(i - 1)}">← Day ${i - 1}</a>` : "<span></span>";
  const next = i < TOTAL_DAYS ? `<a href="#/day/${pad(i + 1)}">Day ${i + 1} →</a>` : "";
  return `<div class="toolbar no-read" style="justify-content:space-between">${prev}${next}</div>`;
}

function oldPage(d) {
  const o = OLD[d];
  const vid = id => `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}" title="Lesson video" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`;
  const slides = o.links.filter(l => l.url.startsWith("https://www.canva.com/design/")).slice(0, 1); // the first deck is the day's own
  return `${crumbDay(d, "old")}<div class="kicker">Day ${+d} · old version</div><h1>${esc(o.title)}</h1>
    <div class="card"><p>${esc(o.text)}</p></div>
    ${o.videos.length ? `<h2>Video</h2>${o.videos.map(vid).join("")}` : ""}
    ${slides.length ? `<h2>Slides</h2>${slides.map(l => `<div class="video"><iframe src="${esc(l.url)}?embed" title="${esc(l.label)}" allow="fullscreen" allowfullscreen loading="lazy"></iframe></div>`).join("")}` : ""}
    ${o.exerciseVideos.length ? `<h2>Pronunciation exercise video</h2>${o.exerciseVideos.map(vid).join("")}` : ""}
    ${o.forms.length ? `<h2>Exercises</h2>${o.forms.map((f, i) => `<div class="card"><p><a href="${esc(f)}" target="_blank" rel="noopener">Open exercise ${i + 1} in Google Forms ↗</a></p>
      <details><summary>Show exercise ${i + 1} here</summary><iframe class="form" loading="lazy" src="${esc(f)}?embedded=true" title="Exercise ${i + 1}"></iframe></details></div>`).join("")}` : ""}
    ${o.links.length ? `<h2>Resources</h2><ul>${o.links.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a></li>`).join("")}</ul>` : ""}
    ${pager(d)}`;
}

function missingPage(d) {
  return `${crumbDay(d, "new")}<h1>${hasDay(d) ? esc(titleOf(d)) : `Day ${+d} is not available yet`}</h1>
    <div class="card"><p>${hasDay(d) ? "The improved lesson for this day is being prepared." : "This lesson has not arrived yet."}
    ${d in OLD ? (store.settings.old ? ` Open the <a href="#/day/${d}/old">old version</a> meanwhile.` : " You can enable old pages in Settings ⚙ meanwhile.") : ""}</p></div>${pager(d)}`;
}

/* Day page: the video lesson fills the screen; scroll (swipe) down for the full text. */
function dayPage(d, L) {
  const vocab = L.vocab && L.vocab.length ? `<h2>Vocabulary</h2><table><thead><tr><th>Czech</th><th>English</th><th>Note</th></tr></thead><tbody>
    ${L.vocab.map(v => `<tr><td>${cz(`{${v[0]}}`)}</td><td>${esc(v[1])}</td><td class="muted">${cz(v[2] || "")}</td></tr>`).join("")}</tbody></table>` : "";
  const exSeen = prog(d).watched || prog(d).best != null;
  return `<section class="watch no-read" id="watch">${crumbDay(d, "new")}
    <div class="stage paused" id="stage"><div class="scene" id="scene"></div><div class="pbar"><i id="pfill"></i></div>
      <button class="bigplay" id="bigplay" aria-label="Play">▶</button><div class="endcard" id="endcard" hidden></div></div>
    <div class="pctl"><button id="pPrev" aria-label="Previous">⏮</button><button id="pPlay" class="primary">▶ Play</button><button id="pNext" aria-label="Next">⏭</button>
      <label title="Playback speed">⏱ <select id="pSpeed">${[0.5, 0.75, 1, 1.25, 1.5, 2].map(r => `<option value="${r}" ${r === vr() ? "selected" : ""}>${r}×</option>`).join("")}</select></label>
      <label title="Volume">🔊 <input type="range" id="pVol" min="0" max="1" step="0.05" value="${vol()}"></label>
      <label title="Answer the video quizzes automatically"><input type="checkbox" id="pAuto"> Hands-free</label>
      <span class="spacer"></span>
      <a class="btn primary" id="pEx" href="#/day/${d}/ex" ${exSeen ? "" : "hidden"}>✎ Exercise</a>
      <button id="toRead">📖 Read ↓</button></div>
  </section>
  <section class="read" id="read">
    <div class="kicker">Day ${+d}${L.topic ? " · " + esc(L.topic) : ""}</div><h1>${esc(L.title)}</h1>
    <div class="toolbar no-read"><button id="readBtn">▶ Read lesson aloud</button></div>
    <article id="lessonText" data-day="${d}">
      ${L.intro ? `<p>${cz(L.intro)}</p>` : ""}
      ${L.goals ? `<div class="card"><b>Today you will learn</b><ul class="goals">${L.goals.map(g => `<li>${cz(g)}</li>`).join("")}</ul></div>` : ""}
      ${(L.sections || []).map(s => `<h2>${cz(s.h)}</h2>${cz(s.html)}`).join("")}
      ${vocab}
      ${L.summary ? `<h2>Summary</h2><div class="card">${cz(L.summary)}</div>` : ""}
    </article>
    <div class="card no-read center"><p><b>Ready?</b> Test yourself and earn your star.</p><a class="btn primary big" href="#/day/${d}/ex">✎ Start the exercise</a></div>
    <p class="muted small no-read" id="pDl"></p>
    ${pager(d)}
  </section>
  <button class="tovideo" id="toVideo" hidden>▲ Video</button>`;
}

function endCard(d) {
  const p = prog(d), nx = nextAfter(d), tried = p.best != null;
  return `<div class="big">${cz("{Výborně!}")}</div><div>Day ${+d} video finished</div>
    ${tried ? `<div class="score">${starSVG(starsOf(d), 56)}<span>Best ${Math.round(p.best * 100)} %</span></div>` : ""}
    <div class="row-btns"><button data-act="again">↻ Watch again</button>
      <a class="btn ${tried ? "" : "primary"}" href="#/day/${d}/ex">${tried ? "✎ Attempt exercise again" : "✎ Exercise"}</a>
      ${tried && nx ? `<a class="btn primary" href="#/day/${nx}">Next day →</a>` : ""}</div>`;
}

let cleanups = [];
async function mountDay(d) {
  const P = await mountPlayer(d, () => {
    store.progress[d] = Object.assign(prog(d), { watched: true }); save();
    $("#pEx").hidden = false;
    const ec = $("#endcard"); ec.innerHTML = endCard(d); ec.hidden = false;
    ec.querySelector('[data-act="again"]').onclick = e => { e.stopPropagation(); P.restart(); };
  });
  $("#pSpeed").onchange = e => { store.settings.vrate = +e.target.value; save(); applyRate(); };
  $("#pVol").oninput = e => { store.settings.vol = +e.target.value; audioEl.volume = vol(); save(); };
  $("#toRead").onclick = () => $("#read").scrollIntoView();
  $("#toVideo").onclick = () => $("#watch").scrollIntoView();
  // reading mode: scrolling the video out of view pauses it, scrolling back resumes
  let byScroll = false;
  $("#readBtn").onclick = e => { byScroll = false; readAloud($("#lessonText"), e.target); };
  const io = new IntersectionObserver(([en]) => {
    const r = en.intersectionRatio;
    if (r < .4 && P.playing) { P.pause(); byScroll = true; }
    else if (r > .7 && byScroll) { byScroll = false; P.play(); }
    $("#toVideo").hidden = r > .3;
  }, { threshold: [0, .3, .4, .7, 1] });
  io.observe($("#stage"));
  cleanups.push(() => io.disconnect());
  if (navigator.userActivation && navigator.userActivation.hasBeenActive && !document.body.classList.contains("render")) P.play();
}

/* ---------- exercises: one question at a time ---------- */
const norm = s => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const strip = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const ACCENTS = "á é ě í ó ú ů ý č ď ň ř š ť ž".split(" ");
/* first letter of every word, the rest as blanks: "Dobrý den" -> "D____ d__" */
const mask = a => a.split(" ").map(w => [...w].map((c, k) => /\p{L}/u.test(c) && (k || [...w].length === 1) ? "_" : c).join("")).join("  ");

/* Typing mode: a choice/listen question whose right option is Czech becomes a "type it" question. */
function typed(e) {
  if (e.type !== "choice" && e.type !== "listen") return e;
  const a = (e.options[e.answer].trim().match(/^\{([^{}]+)\}$/) || [])[1];
  if (!a) return e;
  return e.type === "listen" ? { type: "type", q: "Listen and type what you hear.", say: e.say, answer: [a], explain: e.explain }
    : { type: "type", q: e.q, hint: mask(a), answer: [a], explain: e.explain };
}

function quizPage(title, crumb) {
  return `${crumb}<h1>${title}</h1><div class="card no-read quiz" id="quiz"></div>`;
}
/* Runs the questions one by one, then shows the result. onFinish(frac) stores the score; actions(frac) -> buttons html. */
function mountQuiz(items, onFinish, actions) {
  const box = $("#quiz"), res = [];
  const pts = () => res.reduce((s, r) => s + (r || 0), 0);
  let i = 0;
  const step = () => {
    if (i >= items.length) return finish();
    const e = items[i];
    box.innerHTML = `<div class="qhead"><span class="muted">Question ${i + 1} / ${items.length}</span><div class="qbar"><i style="width:${100 * i / items.length}%"></i></div>
      ${starSVG(Math.floor(pts() / items.length * 5), 32)}</div><div class="ex" id="exQ"></div>
      <div class="toolbar end"><button class="primary" id="qNext" hidden>Next →</button></div>`;
    renderEx($("#exQ"), e, v => {
      res[i] = v;
      const b = $("#qNext"); b.hidden = false; b.textContent = i === items.length - 1 ? "See result" : "Next →"; b.focus();
    });
    $("#qNext").onclick = () => { stopAll(); i++; step(); };
    if (e.say) setTimeout(() => say(e.say), 300);
    const inp = $("#exQ input"); inp && inp.focus();
  };
  const finish = () => {
    const frac = items.length ? pts() / items.length : 1, best = onFinish(frac);
    renderOverall();
    box.innerHTML = `<div class="result">${starSVG(Math.round(frac * 5), 120)}
      <h2>${frac === 1 ? cz("{Výborně!} Perfect - full star.") : frac >= .6 ? cz("{Dobře!} Good job.") : "Keep practising to light more arms of the star."}</h2>
      <p><b>${Math.round(pts() * 10) / 10} / ${items.length}</b> points · ${Math.round(frac * 100)} % · best ${Math.round(best * 100)} %</p>
      <div class="toolbar center">${actions(frac)}</div></div>`;
  };
  step();
}

function renderEx(el, e, done) {
  const fb = (ok, msg) => { const f = el.querySelector(".fb"); f.className = "fb " + (ok ? "ok" : "no"); f.innerHTML = cz(msg); };
  const play = e.say ? `<button class="play">🔊 Play</button>` : "";
  if (e.type === "choice" || e.type === "listen") {
    const opts = e.shuffle === false ? e.options.map((o, k) => [o, k]) : shuffle(e.options.map((o, k) => [o, k]));
    el.innerHTML = `<div class="q">${cz(e.q)} ${play}</div>
      <div class="opts">${opts.map(([o, k]) => `<button data-k="${k}">${cz(o)}</button>`).join("")}</div><div class="fb"></div>`;
    el.querySelectorAll(".opts button").forEach(b => b.onclick = ev => {
      ev.stopPropagation();
      const k = +b.dataset.k, ok = k === e.answer;
      el.querySelectorAll(".opts button").forEach(x => { x.disabled = true; if (+x.dataset.k === e.answer) x.classList.add("right"); });
      if (!ok) b.classList.add("wrong");
      fb(ok, (ok ? "Správně! " : `Not quite. Correct answer: <b>${e.options[e.answer]}</b><br>`) + (e.explain || ""));
      done(ok ? 1 : 0);
    });
  } else if (e.type === "type") {
    el.innerHTML = `<div class="q">${cz(e.q)} ${play}</div>${e.hint ? `<div class="hint" lang="cs">${esc(e.hint)}</div>` : ""}
      <div class="typerow"><input type="text" lang="cs" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Your answer"><button class="check primary">Check</button></div>
      <div class="keys">${ACCENTS.map(a => `<button tabindex="-1">${a}</button>`).join("")}</div><div class="fb"></div>`;
    const inp = el.querySelector("input");
    el.querySelectorAll(".keys button").forEach(b => b.onclick = () => {
      const s = inp.selectionStart ?? inp.value.length; inp.value = inp.value.slice(0, s) + b.textContent + inp.value.slice(inp.selectionEnd ?? s);
      inp.focus(); inp.setSelectionRange(s + 1, s + 1);
    });
    const check = () => {
      if (!inp.value.trim() || inp.disabled) return;
      const v = norm(inp.value), answers = [].concat(e.answer), main = answers[0];
      let pts = 0, msg;
      if (answers.some(a => norm(a) === v)) { pts = 1; msg = "Správně! " + (answers.length > 1 && norm(main) !== v ? `(Also: <b>${esc(main)}</b>) ` : ""); }
      else if (answers.some(a => strip(norm(a)) === strip(v))) { pts = .5; msg = `Almost - check the accents: <b>${esc(main)}</b> (half point). `; }
      else msg = `Correct answer: <b>${esc(main)}</b><br>`;
      inp.disabled = true; el.querySelectorAll(".check, .keys button").forEach(b => b.disabled = true);
      fb(pts > 0, msg + (e.explain || "")); done(pts);
    };
    el.querySelector(".check").onclick = check;
    inp.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); check(); } };
  } else if (e.type === "match") {
    const left = e.pairs.map((p, k) => [p[0], k]), right = shuffle(e.pairs.map((p, k) => [p[1], k]));
    el.innerHTML = `<div class="q">${cz(e.q || "Match the pairs.")}</div><div class="match">
      <div style="display:grid;gap:.5rem">${left.map(([t, k]) => `<button data-side="l" data-k="${k}">${cz(`{${t}}`)}</button>`).join("")}</div>
      <div style="display:grid;gap:.5rem">${right.map(([t, k]) => `<button data-side="r" data-k="${k}">${esc(t)}</button>`).join("")}</div></div><div class="fb"></div>`;
    let sel = null, miss = 0, left_ = e.pairs.length;
    el.querySelectorAll(".match button").forEach(b => b.onclick = ev => {
      ev.stopPropagation();
      if (b.disabled) return;
      if (b.dataset.side === "l") say(e.pairs[+b.dataset.k][0]);
      if (!sel || sel.dataset.side === b.dataset.side) { sel && sel.classList.remove("sel"); sel = b; b.classList.add("sel"); return; }
      if (sel.dataset.k === b.dataset.k) {
        [sel, b].forEach(x => { x.classList.remove("sel"); x.classList.add("paired"); x.disabled = true; });
        if (--left_ === 0) { const pts = Math.max(0, 1 - miss * .2); fb(pts === 1, pts === 1 ? "Všechno správně! All pairs matched." : `Done with ${miss} mistake${miss > 1 ? "s" : ""}.`); done(pts); }
      } else { miss++; [sel, b].forEach(x => { x.classList.add("miss"); setTimeout(() => x.classList.remove("miss", "sel"), 350); }); }
      sel = null;
    });
  }
  if (e.say) el.querySelector(".play").onclick = () => say(e.say);
}

function dayQuiz(d, L, isTyped) {
  const items = (L.exercises || []).map(e => isTyped ? typed(e) : e);
  $("#main").innerHTML = quizPage(`${isTyped ? "✍ " : ""}Exercise · ${esc(L.title)}`, crumbDay(d, "new"));
  mountQuiz(items, frac => {
    const p = store.progress[d] = Object.assign(prog(d), { total: items.length, done: true, last: frac });
    p.best = Math.max(p.best || 0, frac); save();
    return p.best;
  }, () => {
    const nx = nextAfter(d);
    return `<a class="btn" href="#/day/${d}/ex${isTyped ? "/type" : ""}">↻ Attempt again</a>
      <a class="btn" href="#/day/${d}/ex${isTyped ? "" : "/type"}">${isTyped ? "☰ Attempt with options" : "✍ Attempt again - type the answers"}</a>
      <a class="btn" href="#/day/${d}">▶ Watch the lesson again</a>
      ${nx ? `<a class="btn primary" href="#/day/${nx}">Next day: Day ${+nx} →</a>` : `<a class="btn primary" href="#/week/${weekOf(d)}">Back to week ${weekOf(d)}</a>`}`;
  });
}

async function weekQuiz(w, isTyped) {
  const days = weekDays(w).filter(d => LESSONS.includes(d));
  const Ls = await Promise.all(days.map(lesson));
  await loadClips(days);
  // up to 20 questions, spread over the week's lessons
  const pool = Ls.map(L => shuffle((L && L.exercises) || []));
  const items = [];
  for (let k = 0; items.length < 20 && pool.some(p => p.length); k++) { const p = pool[k % pool.length]; p.length && items.push(p.pop()); }
  $("#main").innerHTML = quizPage(`${isTyped ? "✍ " : ""}Week ${w} practice`, `<div class="crumb"><a href="#/week/${w}">← Week ${w}</a><span class="t">${esc(weekTitle(w))}</span></div>`);
  mountQuiz(shuffle(items).map(e => isTyped ? typed(e) : e), frac => {
    const p = store.week[w] = Object.assign(store.week[w] || {}, { last: frac });
    p.best = Math.max(p.best || 0, frac); save();
    return p.best;
  }, () => `<a class="btn" href="#/week/${w}/ex${isTyped ? "/type" : ""}">↻ Practice again</a>
    <a class="btn" href="#/week/${w}/ex${isTyped ? "" : "/type"}">${isTyped ? "☰ With options" : "✍ Type the answers"}</a>
    <a class="btn primary" href="#/week/${w}">Back to week ${w}</a>`);
}

/* ---------- router ---------- */
async function route() {
  stopAll();
  cleanups.forEach(f => f()); cleanups = [];
  const [, page, a, view, mode] = location.hash.split("/");
  const main = $("#main"), isDay = page === "day" && /^\d\d$/.test(a);
  if (page === "watch" && /^\d\d$/.test(a)) return location.replace(`#/day/${a}`);
  main.className = ""; document.documentElement.classList.remove("snap");
  await loadClips(isDay ? a : null);
  if (isDay) {
    const d = a, L = await lesson(d);
    document.title = `Day ${+d}${titleOf(d) ? " · " + titleOf(d) : ""} - CzechDaily`;
    if (view === "old" && store.settings.old && d in OLD) main.innerHTML = oldPage(d);
    else if (!L) main.innerHTML = missingPage(d);
    else if (view === "ex") dayQuiz(d, L, mode === "type");
    else {
      main.className = "wide"; document.documentElement.classList.add("snap");
      main.innerHTML = dayPage(d, L);
      window.scrollTo(0, 0);
      await mountDay(d);
    }
  } else if (page === "week" && +a >= 1 && +a <= NWEEKS) {
    document.title = `Week ${+a} - CzechDaily`;
    if (view === "ex") await weekQuiz(+a, mode === "type");
    else main.innerHTML = await weekPage(+a);
  } else if (page === "weeks") {
    main.innerHTML = await weeksPage(); document.title = "All weeks - CzechDaily";
  } else if (page === "intro") {
    mountIntro(); document.title = "Welcome - CzechDaily";
  } else {
    main.innerHTML = await home(); document.title = "CzechDaily - Learn Czech in 60 days";
    $("#helpBtn").onclick = e => { const t = $("#helpText"); t.hidden = !t.hidden; e.currentTarget.setAttribute("aria-expanded", !t.hidden); };
  }
  renderOverall();
  if (!isDay || view) window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

document.addEventListener("click", e => {
  const c = e.target.closest(".cz"); if (c && !c.closest("button")) say(c.dataset.say);
  const a = e.target.closest('a[href^="#"]');
  if (a && a.getAttribute("href") === location.hash) { e.preventDefault(); route(); } // "attempt again" links to the current page
});
addEventListener("resize", () => document.documentElement.style.setProperty("--toph", $(".top").offsetHeight + "px"));

/* ---------- settings ---------- */
function settingsUI() {
  const dlg = $("#settings"), s = store.settings;
  $("#settingsBtn").onclick = () => { $("#optOld").checked = s.old; $("#optRate").value = s.rate; $("#rateOut").textContent = s.rate + "×"; loadVoices(); dlg.showModal(); };
  $("#optOld").onchange = e => { s.old = e.target.checked; save(); route(); };
  $("#optRate").oninput = e => { s.rate = +e.target.value; $("#rateOut").textContent = s.rate + "×"; save(); };
  $("#optVoice").onchange = e => { s.voice = e.target.value; save(); say("Dobrý den, jak se máte?"); };
  $("#resetBtn").onclick = () => { if (confirm("Delete all progress and stars? This cannot be undone.")) { store.progress = {}; store.week = {}; save(); route(); } };
  $("#exportBtn").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(store, null, 1)], { type: "application/json" }));
    a.download = "czechdaily-progress.json"; a.click();
  };
  $("#importBtn").onclick = () => {
    const f = document.createElement("input"); f.type = "file"; f.accept = "application/json";
    f.onchange = async () => { try { const j = JSON.parse(await f.files[0].text()); if (j && j.progress) { store = Object.assign(load(), j); save(); route(); } } catch { alert("Not a valid progress file."); } };
    f.click();
  };
}

(async function init() {
  if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
  else window.speechSynthesis = { speak() {}, cancel() {}, getVoices: () => [], speaking: false };
  if (new URLSearchParams(location.search).has("render")) document.body.classList.add("render");
  document.documentElement.style.setProperty("--toph", $(".top").offsetHeight + "px");
  settingsUI();
  [OLD, LESSONS, WEEKS] = await Promise.all([getJSON("data/old.json").catch(() => ({})), getJSON("lessons/index.json").catch(() => []), getJSON("data/weeks.json").catch(() => ({}))]);
  addEventListener("hashchange", route);
  route();
})();
