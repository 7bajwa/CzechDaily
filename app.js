/* CzechDaily — 60 daily Czech lessons. Plain JS, no build step. */
const TOTAL_DAYS = 60;
const KEY = "czechdaily.v1";
const $ = (s, el = document) => el.querySelector(s);
const pad = n => String(n).padStart(2, "0");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let store = load();
let OLD = {}, LESSONS = [];
const lessonCache = {};

function load() {
  try { return Object.assign({ progress: {}, settings: { old: false, rate: 0.85, voice: "" } }, JSON.parse(localStorage.getItem(KEY))); }
  catch { return { progress: {}, settings: { old: false, rate: 0.85, voice: "" } }; }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} }
const prog = d => store.progress[d] || {};
const starsOf = d => Math.round((prog(d).best || 0) * 5);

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
    u.lang = "cs-CZ"; u.rate = store.settings.rate;
    u.voice = voices.find(v => v.name === store.settings.voice) || voices.find(v => v.lang.toLowerCase().startsWith("cs")) || null;
  } else {
    u.lang = "en-US";
    u.voice = voices.find(v => v.lang === "en-US" && v.localService) || voices.find(v => v.lang.startsWith("en")) || null;
  }
  return u;
}
/* Premade voices: tools/tts.py renders every sentence of a lesson to audio/clips/*.mp3 and maps
   "cs|text" / "en|text" -> file in audio/<day>.json. Missing clips fall back to the browser voice. */
let CLIPS = {}, playToken = 0;
const audioEl = new Audio();
const clipKey = (cz, t) => (cz ? "cs|" : "en|") + t.replace(/\s+/g, " ").trim();
const speakable = t => /[\p{L}\d]/u.test(t);
async function loadClips(d) { CLIPS = d ? await getJSON(`audio/${d}.json`).catch(() => ({})) : {}; }
function stopAll() { playToken++; audioEl.pause(); speechSynthesis.cancel(); }
function playOne(text, isCz) {
  return new Promise(res => {
    const f = CLIPS[clipKey(isCz, text)];
    if (f) {
      audioEl.src = "audio/clips/" + f;
      audioEl.playbackRate = isCz ? store.settings.rate / 0.85 : 1; // clips are recorded at the default 0.85 learner speed
      audioEl.onended = audioEl.onerror = audioEl.onpause = () => res();
      audioEl.play().catch(() => res());
    } else {
      const u = utter(text, isCz); u.onend = u.onerror = () => res();
      speechSynthesis.speak(u);
    }
  });
}
/* Play [{text, cz}] in order; resolves false if interrupted by another playback. */
async function playSeq(chunks, onChunk = () => {}, gap = 250) {
  stopAll();
  const tok = playToken;
  for (const c of chunks) {
    if (tok !== playToken) return false;
    onChunk(c);
    await playOne(c.text, c.cz);
    if (tok !== playToken) return false;
    await new Promise(r => setTimeout(r, gap));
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

/* Everything a lesson page or its video can say — used by tools/tts.py to pre-render clips. */
window.collectSpeech = async d => {
  const L = await lesson(d), keys = new Set();
  speechChunks($("#lessonText")).forEach(c => keys.add(clipKey(c.cz, c.text)));
  (JSON.stringify(L).match(/\{([^{}"]+)\}/g) || []).forEach(m => keys.add(clipKey(true, m.slice(1, -1))));
  (L.exercises || []).forEach(e => e.say && keys.add(clipKey(true, e.say)));
  if (window.videoSteps) (await videoSteps(d)).forEach(s => s.speech.forEach(c => c.text && keys.add(clipKey(c.cz, c.text))));
  return [...keys];
};

/* {Czech text} -> clickable, speakable span */
const cz = s => String(s).replace(/\{([^{}]+)\}/g, (_, t) => `<span class="cz" lang="cs" data-say="${esc(t)}">${t}</span>`);

/* ---------- data ---------- */
async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url); return r.json(); }
async function lesson(d) {
  if (!(d in lessonCache)) lessonCache[d] = LESSONS.includes(d) ? await getJSON(`lessons/${d}.json`).catch(() => null) : null;
  return lessonCache[d];
}
const hasDay = d => LESSONS.includes(d) || d in OLD;
const titleOf = d => (lessonCache[d] && lessonCache[d].title) || (OLD[d] && OLD[d].title) || "";

/* ---------- layout ---------- */
const DAYS_PER_WEEK = 5;
const weeks = () => Array.from({ length: Math.ceil(TOTAL_DAYS / DAYS_PER_WEEK) }, (_, w) =>
  Array.from({ length: DAYS_PER_WEEK }, (_, k) => w * DAYS_PER_WEEK + k + 1).filter(i => i <= TOTAL_DAYS));
const weekDone = days => days.filter(i => prog(pad(i)).done).length;

function renderNav(cur) {
  $("#days").innerHTML = weeks().map((days, w) => `<div class="week${days.some(i => pad(i) === cur) ? " cur" : ""}">
    <span class="wk" title="Week ${w + 1}: ${weekDone(days)}/${days.length} done">W${w + 1}</span>${days.map(i => {
      const d = pad(i), has = hasDay(d), p = prog(d);
      const cls = [has ? "" : "empty", d === cur ? "current" : "", p.done ? "done" : ""].join(" ");
      return `<a class="${cls}" href="#/day/${d}" title="Day ${i}${titleOf(d) ? ": " + esc(titleOf(d)) : has ? "" : " (not yet)"}">${i}${starSVG(has ? starsOf(d) : 0)}</a>`;
    }).join("")}</div>`).join("");
  const cw = $("#days .week.cur");
  if (cw) $("#days").scrollLeft = cw.offsetLeft - 8; // keep the current week visible in the mobile scroller
  const done =Object.values(store.progress).filter(p => p.done).length;
  const stars = Object.keys(store.progress).reduce((s, d) => s + starsOf(d), 0);
  $("#overall").textContent = `${done} / ${TOTAL_DAYS} lessons done · ${stars} ★ arms`;
}

function nextDay() {
  for (let i = 1; i <= TOTAL_DAYS; i++) { const d = pad(i); if (hasDay(d) && !prog(d).done) return d; }
  return null;
}

async function home() {
  const nd = nextDay();
  await Promise.all(LESSONS.map(lesson));
  const cards = weeks().map((days, w) => `<h2>Week ${w + 1} <span class="muted small">· days ${days[0]}–${days[days.length - 1]} · ${weekDone(days)}/${days.length} done</span></h2>
    <div class="grid">${days.map(i => {
      const d = pad(i), has = hasDay(d);
      return `<a class="card ${has ? "" : "empty"}" href="#/day/${d}"><div class="kicker">Day ${i}</div>
        <div><b>${has ? esc(titleOf(d)) : "Not available yet"}</b></div>
        <div class="score">${starSVG(has ? starsOf(d) : 0, 28)} <span class="muted small">${prog(d).done ? "finished" : ""}</span></div></a>`;
    }).join("")}</div>`).join("");
  return `<h1>Czech in 60 days</h1>
    <p>One short lesson a day: read it (or press <b>Read lesson aloud</b>), tap any <span class="cz" data-say="česky">Czech word</span> to hear it, then do the exercises.
    Each exercise set gives you a star with five arms — every 20&nbsp;% adds one arm, a full star means a perfect score.</p>
    ${nd ? `<p><a class="btn primary" href="#/day/${nd}">Continue with day ${+nd} →</a></p>` : ""}
    ${cards}`;
}

function tabs(d, view) {
  if (!store.settings.old || !(d in OLD)) return "";
  return `<div class="tabs no-read"><a href="#/day/${d}" class="${view === "new" ? "on" : ""}">New lesson</a><a href="#/day/${d}/old" class="${view === "old" ? "on" : ""}">Old version</a></div>`;
}
function pager(d) {
  const i = +d, prev = i > 1 ? `<a href="#/day/${pad(i - 1)}">← Day ${i - 1}</a>` : "<span></span>";
  const next = i < TOTAL_DAYS ? `<a href="#/day/${pad(i + 1)}">Day ${i + 1} →</a>` : "";
  return `<div class="toolbar no-read" style="justify-content:space-between">${prev}${next}</div>`;
}

function oldPage(d) {
  const o = OLD[d];
  const vid = id => `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}" title="Lesson video" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`;
  return `<div class="kicker">Day ${+d} · old version</div><h1>${esc(o.title)}</h1>${tabs(d, "old")}
    <div class="card"><p>${esc(o.text)}</p></div>
    ${o.videos.length ? `<h2>Video</h2>${o.videos.map(vid).join("")}` : ""}
    ${o.exerciseVideos.length ? `<h2>Pronunciation exercise video</h2>${o.exerciseVideos.map(vid).join("")}` : ""}
    ${o.forms.length ? `<h2>Exercises</h2>${o.forms.map((f, i) => `<div class="card"><p><a href="${esc(f)}" target="_blank" rel="noopener">Open exercise ${i + 1} in Google Forms ↗</a></p>
      <details><summary>Show exercise ${i + 1} here</summary><iframe class="form" loading="lazy" src="${esc(f)}?embedded=true" title="Exercise ${i + 1}"></iframe></details></div>`).join("")}` : ""}
    ${o.links.length ? `<h2>Resources</h2><ul>${o.links.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a></li>`).join("")}</ul>` : ""}
    ${pager(d)}`;
}

async function newPage(d) {
  const L = await lesson(d);
  if (!L) return `<div class="kicker">Day ${+d}</div><h1>${hasDay(d) ? esc(titleOf(d)) : "Not available yet"}</h1>${tabs(d, "new")}
    <div class="card"><p>${hasDay(d) ? "The improved lesson for this day is being prepared." : "This lesson has not arrived yet."}
    ${d in OLD ? (store.settings.old ? ` Open the <a href="#/day/${d}/old">old version</a> meanwhile.` : " You can enable old pages in Settings ⚙ meanwhile.") : ""}</p></div>${pager(d)}`;
  const vocab = L.vocab && L.vocab.length ? `<h2>Vocabulary</h2><table><thead><tr><th>Czech</th><th>English</th><th>Note</th></tr></thead><tbody>
    ${L.vocab.map(v => `<tr><td>${cz(`{${v[0]}}`)}</td><td>${esc(v[1])}</td><td class="muted">${cz(v[2] || "")}</td></tr>`).join("")}</tbody></table>` : "";
  return `<div class="kicker">Day ${+d}${L.topic ? " · " + esc(L.topic) : ""}</div><h1>${esc(L.title)}</h1>${tabs(d, "new")}
    <div class="toolbar no-read"><a class="btn primary" href="#/watch/${d}">🎬 Watch video lesson</a><button id="readBtn">▶ Read lesson aloud</button><button onclick="document.getElementById('exercises').scrollIntoView()">Jump to exercises ↓</button></div>
    <article id="lessonText">
      ${L.intro ? `<p>${cz(L.intro)}</p>` : ""}
      ${L.goals ? `<div class="card"><b>Today you will learn</b><ul class="goals">${L.goals.map(g => `<li>${cz(g)}</li>`).join("")}</ul></div>` : ""}
      ${(L.sections || []).map(s => `<h2>${cz(s.h)}</h2>${cz(s.html)}`).join("")}
      ${vocab}
      ${L.summary ? `<h2>Summary</h2><div class="card">${cz(L.summary)}</div>` : ""}
    </article>
    <h2 id="exercises">Exercises</h2>
    <div class="card no-read" id="exBox"></div>
    ${pager(d)}`;
}

/* ---------- exercises ---------- */
const norm = s => s.toLowerCase().trim().replace(/[.!?,;:]+$/g, "").replace(/\s+/g, " ");
const strip = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const ACCENTS = "á é ě í ó ú ů ý č ď ň ř š ť ž".split(" ");

function mountExercises(d, L) {
  const box = $("#exBox"), ex = L.exercises || [];
  if (!ex.length) { box.innerHTML = "<p>No exercises for this lesson.</p>"; markRead(d); return; }
  const results = new Array(ex.length).fill(null);
  box.innerHTML = `<div class="score" id="scoreLine"></div>` + ex.map((e, i) => `<div class="ex" data-i="${i}"></div>`).join("") +
    `<div class="toolbar"><button id="retry">↻ Start again</button></div>`;
  const update = () => {
    const answered = results.filter(r => r !== null).length, pts = results.reduce((s, r) => s + (r || 0), 0), frac = pts / ex.length;
    const p = store.progress[d] = Object.assign(prog(d), { total: ex.length });
    if (answered === ex.length) { p.done = true; p.best = Math.max(p.best || 0, frac); p.last = frac; save(); renderNav(d); }
    $("#scoreLine").innerHTML = `${starSVG(answered === ex.length ? Math.round(frac * 5) : Math.floor(frac * 5), 48)}
      <div><b>${Math.round(pts * 10) / 10} / ${ex.length}</b> points · ${answered}/${ex.length} answered
      ${p.best != null ? `<div class="muted small">Best: ${Math.round(p.best * 100)} %</div>` : ""}
      ${answered === ex.length ? `<div>${frac === 1 ? "Výborně! Perfect — full star." : frac >= .6 ? "Dobře! Good job." : "Try again to earn more arms of the star."}</div>` : ""}</div>`;
  };
  ex.forEach((e, i) => renderEx(box.querySelector(`[data-i="${i}"]`), e, i, v => { if (results[i] === null) { results[i] = v; update(); } }));
  $("#retry").onclick = () => mountExercises(d, L);
  update();
}

function renderEx(el, e, i, done) {
  const n = `<span class="muted">${i + 1}.</span> `;
  const fb = (ok, msg) => { const f = el.querySelector(".fb"); f.className = "fb " + (ok ? "ok" : "no"); f.innerHTML = cz(msg); };
  if (e.type === "choice" || e.type === "listen") {
    const opts = e.shuffle === false ? e.options.map((o, k) => [o, k]) : shuffle(e.options.map((o, k) => [o, k]));
    el.innerHTML = `<div class="q">${n}${cz(e.q)} ${e.type === "listen" ? `<button class="play">🔊 Play</button>` : ""}</div>
      <div class="opts">${opts.map(([o, k]) => `<button data-k="${k}">${cz(o)}</button>`).join("")}</div><div class="fb"></div>`;
    if (e.type === "listen") el.querySelector(".play").onclick = () => say(e.say);
    el.querySelectorAll(".opts button").forEach(b => b.onclick = ev => {
      ev.stopPropagation();
      const k = +b.dataset.k, ok = k === e.answer;
      el.querySelectorAll(".opts button").forEach(x => { x.disabled = true; if (+x.dataset.k === e.answer) x.classList.add("right"); });
      if (!ok) b.classList.add("wrong");
      fb(ok, (ok ? "Správně! " : `Not quite. Correct answer: <b>${e.options[e.answer]}</b><br>`) + (e.explain || ""));
      done(ok ? 1 : 0);
    });
  } else if (e.type === "type") {
    el.innerHTML = `<div class="q">${n}${cz(e.q)}</div><input type="text" lang="cs" autocomplete="off" spellcheck="false" aria-label="Your answer">
      <button class="check">Check</button><div class="keys">${ACCENTS.map(a => `<button tabindex="-1">${a}</button>`).join("")}</div><div class="fb"></div>`;
    const inp = el.querySelector("input");
    el.querySelectorAll(".keys button").forEach(b => b.onclick = () => {
      const s = inp.selectionStart ?? inp.value.length; inp.value = inp.value.slice(0, s) + b.textContent + inp.value.slice(inp.selectionEnd ?? s);
      inp.focus(); inp.setSelectionRange(s + 1, s + 1);
    });
    const check = () => {
      if (!inp.value.trim()) return;
      const v = norm(inp.value), answers = [].concat(e.answer), main = answers[0];
      let pts = 0, msg;
      if (answers.some(a => norm(a) === v)) { pts = 1; msg = "Správně! " + (answers.length > 1 && norm(main) !== v ? `(Also: <b>${main}</b>) ` : ""); }
      else if (answers.some(a => strip(norm(a)) === strip(v))) { pts = .5; msg = `Almost — check the accents: <b>${main}</b> (half point). `; }
      else msg = `Correct answer: <b>${main}</b><br>`;
      inp.disabled = true; el.querySelector(".check").disabled = true;
      fb(pts > 0, msg + (e.explain || "")); done(pts);
    };
    el.querySelector(".check").onclick = check;
    inp.onkeydown = ev => { if (ev.key === "Enter") check(); };
  } else if (e.type === "match") {
    const left = e.pairs.map((p, k) => [p[0], k]), right = shuffle(e.pairs.map((p, k) => [p[1], k]));
    el.innerHTML = `<div class="q">${n}${cz(e.q || "Match the pairs.")}</div><div class="match">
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
}

function markRead(d) { store.progress[d] = Object.assign(prog(d), { done: true, best: prog(d).best ?? 1 }); save(); renderNav(d); }

/* ---------- router ---------- */
async function route() {
  stopAll();
  const [, page, d, view] = location.hash.split("/");
  const main = $("#main");
  await loadClips(/^\d\d$/.test(d) ? d : null);
  if (page === "watch" && /^\d\d$/.test(d) && await lesson(d)) {
    main.innerHTML = playerPage(d);
    renderNav(d);
    document.title = `Video · Day ${+d} · ${titleOf(d)} — CzechDaily`;
    await mountPlayer(d);
  } else if (page === "day" && /^\d\d$/.test(d)) {
    const isOld = view === "old" && store.settings.old && d in OLD;
    main.innerHTML = isOld ? oldPage(d) : await newPage(d);
    renderNav(d);
    document.title = `Day ${+d}${titleOf(d) ? " · " + titleOf(d) : ""} — CzechDaily`;
    const L = !isOld && await lesson(d);
    if (L) { mountExercises(d, L); $("#readBtn").onclick = e => readAloud($("#lessonText"), e.target); }
  } else {
    main.innerHTML = await home(); renderNav(null); document.title = "CzechDaily — Czech in 60 days";
  }
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

document.addEventListener("click", e => { const c = e.target.closest(".cz"); if (c && !c.closest("button")) say(c.dataset.say); });

/* ---------- settings ---------- */
function settingsUI() {
  const dlg = $("#settings"), s = store.settings;
  $("#settingsBtn").onclick = () => { $("#optOld").checked = s.old; $("#optRate").value = s.rate; $("#rateOut").textContent = s.rate + "×"; loadVoices(); dlg.showModal(); };
  $("#optOld").onchange = e => { s.old = e.target.checked; save(); route(); };
  $("#optRate").oninput = e => { s.rate = +e.target.value; $("#rateOut").textContent = s.rate + "×"; save(); };
  $("#optVoice").onchange = e => { s.voice = e.target.value; save(); say("Dobrý den, jak se máte?"); };
  $("#resetBtn").onclick = () => { if (confirm("Delete all progress and stars? This cannot be undone.")) { store.progress = {}; save(); route(); } };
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
  settingsUI();
  [OLD, LESSONS] = await Promise.all([getJSON("data/old.json").catch(() => ({})), getJSON("lessons/index.json").catch(() => [])]);
  addEventListener("hashchange", route);
  route();
})();
