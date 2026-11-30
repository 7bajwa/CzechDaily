/* Video lessons. videoSteps() turns a lesson JSON into narrated scenes; the same steps drive the live
   interactive player (#/watch/DD) and the MP4 renderer (tools/video.py via window.__render). */

const sp = (text, isCz = false) => ({ text: String(text).replace(/\s+/g, " ").trim(), cz: isCz });
const htmlEl = html => { const el = document.createElement("div"); el.innerHTML = cz(html); return el; };
const chunksOf = html => speechChunks(htmlEl(html)).map(c => ({ text: c.text, cz: c.cz }));
const plain = html => htmlEl(html).textContent.replace(/\s+/g, " ").trim();
const pick = (arr, i) => arr[i % arr.length];
const enSay = t => t.replace(/\s*\/\s*/g, ", or ").replace(/\(([^)]*)\)/g, ", $1,");

async function videoSteps(d) {
  const L = await lesson(d), n = +d, steps = [];
  const add = (scene, speech = [], pause = .6, extra = {}) => steps.push(Object.assign({ scene, speech, pause }, extra));

  add({ kind: "title", n, title: L.title, topic: L.topic || "" },
    [sp("Ahoj!", true), sp(`Welcome to day ${n} of Czech Daily! Today: ${plain(L.title)}. ${pick(["Let's get started!", "Let's go!", "Ready? Here we go!"], n)}`)], .8);
  if (L.intro) add({ kind: "text", h: "", html: L.intro }, chunksOf(L.intro));
  (L.goals || []).forEach((g, i) => add({ kind: "list", h: "Today you will learn", items: L.goals, show: i + 1 },
    [...(i ? [] : [sp("Here's what you'll learn today.")]), ...chunksOf(g)], .3));

  for (const s of L.sections || []) {
    let first = true;
    const head = () => { const r = first ? chunksOf(s.h) : []; first = false; return r; };
    for (const el of htmlEl(s.html).children) {
      if (el.tagName === "UL" || el.tagName === "OL") {
        const items = [...el.children].map(li => li.innerHTML);
        items.forEach((it, i) => add({ kind: "list", h: s.h, items, show: i + 1 }, [...head(), ...chunksOf(it)], .4));
      } else if (el.tagName === "TABLE") {
        const headRow = [...el.querySelectorAll("thead th")].map(t => t.innerHTML);
        const rows = [...el.querySelectorAll("tbody tr")].map(tr => [...tr.children].map(td => td.innerHTML));
        rows.forEach((r, i) => add({ kind: "table", h: s.h, head: headRow, rows, show: i + 1 }, [...head(), ...r.flatMap(chunksOf)], .5));
      } else add({ kind: "text", h: s.h, html: el.outerHTML, tip: el.classList.contains("tip") }, [...head(), ...chunksOf(el.outerHTML)], .6);
    }
  }

  const V = L.vocab || [];
  if (V.length) {
    add({ kind: "banner", text: "Vocabulary", sub: "Listen - then repeat out loud" }, [sp("Vocabulary time! Listen, and repeat after me.")], .4);
    V.forEach((v, i) => {
      const scene = { kind: "word", cz: v[0], en: v[1], note: v[2] || "", i: i + 1, total: V.length };
      const czParts = v[0].split("/").map(t => sp(t, true));
      add(scene, [sp(enSay(v[1])), ...czParts], 1.6);
      add(Object.assign({ again: true }, scene), [...(i % 4 === 0 ? [sp(pick(["Again!", "Once more!", "Your turn!"], i))] : []), ...czParts], 1.2);
    });
  }

  const Q = (L.exercises || []).filter(e => e.type === "choice" || e.type === "listen").slice(0, 6);
  if (Q.length) {
    add({ kind: "banner", text: "Quiz time!", sub: "Answer before the timer runs out" },
      [sp("Quiz time! Let's see what you remember. Pick your answer before the timer runs out.")], .4);
    Q.forEach((e, i) => {
      const base = { kind: "quiz", q: e.q, options: e.options, answer: e.answer, i: i + 1, total: Q.length, listen: e.type === "listen" };
      add(Object.assign({ phase: "ask" }, base), [...chunksOf(e.q), ...(e.say ? [sp(e.say, true), sp(e.say, true)] : [])], .2);
      [3, 2, 1].forEach(k => add(Object.assign({ phase: "count", count: k }, base), [], 1, { tick: true }));
      add(Object.assign({ phase: "reveal" }, base),
        [{ sfx: "chime" }, sp(pick(["The answer is:", "Correct answer:", "And the answer is:"], i)), ...chunksOf(e.options[e.answer]), ...(e.explain ? chunksOf(e.explain) : [])], 1);
    });
  }

  add({ kind: "end", html: L.summary || "", n },
    [sp(pick(["Great job today!", "Výborně! That's it for today.", "Well done!"], n)), ...(L.summary ? [sp("Quick recap."), ...chunksOf(L.summary)] : []),
      sp("Now try the exercise to earn your star. See you tomorrow!"), sp("Na shledanou!", true)], 1.5);
  return steps.map(s => Object.assign(s, { speech: s.speech.filter(c => c.sfx || speakable(c.text)) }));
}

/* ---------- scene drawing (sizes in container units, so the same scene fits 16:9 and 9:16) ---------- */
function sceneHTML(s, chosen) {
  const len = s.html ? plain(s.html).length : 0, size = len > 420 ? "xl" : len > 220 ? "l" : "";
  switch (s.kind) {
    case "title": return `<div class="sc sc-title"><div class="flag"></div><div class="kick">Day ${s.n}</div><h1>${cz(s.title)}</h1>
      <div class="sub">${esc(s.topic)}</div><div class="brand">Czech<b>Daily</b></div></div>`;
    case "text": return `<div class="sc sc-text ${size}">${s.h ? `<div class="sc-h">${cz(s.h)}</div>` : ""}<div class="sc-body ${s.tip ? "tip" : ""}">${cz(s.html)}</div></div>`;
    case "list": return `<div class="sc sc-text"><div class="sc-h">${cz(s.h)}</div><ul class="sc-list">${s.items.map((it, i) =>
      `<li class="${i < s.show ? (i === s.show - 1 ? "on now" : "on") : ""}">${cz(it)}</li>`).join("")}</ul></div>`;
    case "table": return `<div class="sc sc-text"><div class="sc-h">${cz(s.h)}</div><table class="sc-table"><thead><tr>${s.head.map(h => `<th>${cz(h)}</th>`).join("")}</tr></thead>
      <tbody>${s.rows.map((r, i) => `<tr class="${i < s.show ? (i === s.show - 1 ? "on now" : "on") : ""}">${r.map(c => `<td>${cz(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    case "banner": return `<div class="sc sc-banner"><div class="big">${esc(s.text)}</div><div class="sub">${esc(s.sub)}</div></div>`;
    case "word": return `<div class="sc sc-word"><div class="count">${s.i} / ${s.total}</div><div class="w">${cz(`{${s.cz}}`)}</div>
      <div class="en">${esc(s.en)}</div>${s.note ? `<div class="note">${cz(s.note)}</div>` : ""}<div class="rep ${s.again ? "on" : ""}">🎙 Your turn - say it!</div></div>`;
    case "quiz": return `<div class="sc sc-quiz"><div class="count">Question ${s.i} / ${s.total}</div><div class="q">${s.listen ? "🔊 " : ""}${cz(s.q)}</div>
      <div class="qopts">${s.options.map((o, k) => `<button data-k="${k}" class="${s.phase === "reveal" ? (k === s.answer ? "right" : k === chosen ? "wrong" : "dim") : ""}">
        <b>${"ABCDEF"[k]}</b> ${cz(o)}</button>`).join("")}</div>
      <div class="timer ${s.phase === "reveal" && (chosen == null || chosen === s.answer) ? "done" : ""}">${s.phase === "count" ? s.count : s.phase === "reveal" ? (chosen == null || chosen === s.answer ? "✓" : "✗") : "?"}</div></div>`;
    case "end": return `<div class="sc sc-end"><div class="big">${cz("{Výborně!}")}</div>${s.html ? `<div class="sc-body">${cz(s.html)}</div>` : ""}
      <div class="sub">See you tomorrow - ${cz("{Na shledanou!}")}</div></div>`;
  }
  return "";
}

/* ---------- sound effects (live player; the renderer mixes the same sounds with ffmpeg) ---------- */
let actx;
function sfx(kind) {
  try {
    actx = actx || new AudioContext();
    const notes = kind === "chime" ? [[880, 0], [1320, .12]] : [[1000, 0]];
    for (const [f, t] of notes) {
      const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + t, len = kind === "chime" ? .5 : .06;
      o.frequency.value = f; o.type = "sine";
      g.gain.setValueAtTime(.18 * vol() + .0001, t0); g.gain.exponentialRampToValueAtTime(.001, t0 + len);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + len);
    }
  } catch {}
}

/* Live player on the day page. onEnd() runs when the lesson plays to its end. Returns play/pause controls. */
async function mountPlayer(d, onEnd) {
  const steps = await videoSteps(d), stage = $("#stage"), scene = $("#scene"), endcard = $("#endcard");
  let i = 0, playing = false, suspended = false, chosen = null, answerWait = null, finished = false;
  const show = k => {
    const s = steps[k];
    if (s.scene.kind !== "quiz" || s.scene.phase === "ask") chosen = null;
    scene.innerHTML = sceneHTML(s.scene, chosen);
    $("#pfill").style.width = (100 * k / (steps.length - 1)) + "%";
    scene.querySelectorAll(".qopts button").forEach(b => b.onclick = ev => {
      ev.stopPropagation();
      if (s.scene.phase === "reveal") return;
      chosen = +b.dataset.k; b.classList.add("picked");
      answerWait && answerWait();
    });
  };
  const speak = async s => {
    const parts = s.speech.filter(c => !c.sfx);
    if (s.speech.some(c => c.sfx)) sfx("chime");
    if (s.tick) sfx("tick");
    return parts.length ? playSeq(parts, c => {
      scene.querySelectorAll(".speaking").forEach(e => e.classList.remove("speaking"));
      if (c.cz) [...scene.querySelectorAll(".cz")].filter(e => e.dataset.say === c.text).forEach(e => e.classList.add("speaking"));
    }) : true;
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms / vr()));
  const btn = $("#pPlay"), setBtn = () => {
    btn.textContent = playing ? "⏸ Pause" : finished ? "↻ Replay" : "▶ Play";
    stage.classList.toggle("paused", !playing && endcard.hidden);
  };
  async function run() {
    const me = Symbol(); run.cur = me;
    playing = true; suspended = false; endcard.hidden = true; setBtn();
    // false when this run was replaced (jump) or stopped by other audio (word click, read aloud)
    const alive = ok => { if (run.cur !== me) return false; if (!ok) { playing = suspended = false; setBtn(); } return ok; };
    while (i < steps.length) {
      const s = steps[i]; show(i);
      if (!alive(await speak(s)) || !alive(await unheld())) return;
      if (s.scene.phase === "ask" && !$("#pAuto").checked) {
        if (chosen == null) { await new Promise(r => answerWait = r); answerWait = null; } // may already be answered mid-question
        if (!alive(await unheld())) return;
        i = steps.findIndex((x, k) => k > i && x.scene.kind === "quiz" && x.scene.phase === "reveal");
        continue;
      }
      await sleep(s.pause * 1000);
      if (!alive(await unheld())) return;
      if (i === steps.length - 1) break;
      i++;
    }
    playing = false; finished = true; setBtn();
    onEnd && onEnd(); setBtn();
  }
  const stop = () => { run.cur = null; stopAll(); answerWait && answerWait(); playing = suspended = false; };
  // pause keeps the run alive and holds the audio mid-sentence, so play continues where it stopped
  const pause = () => { if (!playing) return; playing = false; suspended = true; hold(); setBtn(); };
  const play = () => {
    if (playing) return;
    if (suspended) { suspended = false; playing = true; release(); setBtn(); return; }
    if (finished) { i = 0; finished = false; }
    sfx(""); run();
  };
  const jump = k => { const was = playing || suspended; stop(); endcard.hidden = true; finished = false; i = Math.max(0, Math.min(steps.length - 1, k)); show(i); setBtn(); if (was) run(); };
  btn.onclick = () => playing ? pause() : play();
  $("#bigplay").onclick = e => { e.stopPropagation(); play(); };
  $("#pPrev").onclick = () => jump(i - 1);
  $("#pNext").onclick = () => jump(i + 1);
  stage.onclick = e => { if (!e.target.closest("button, a, .cz, .endcard")) btn.onclick(); };
  show(0);
  getJSON("video/index.json").then(v => {
    if (v.includes(d)) $("#pDl").innerHTML = `Download as video: <a href="video/${d}-landscape.mp4" download>landscape 16:9</a> · <a href="video/${d}-portrait.mp4" download>portrait 9:16</a>`;
  }).catch(() => {});
  return { play, pause, restart: () => { stop(); i = 0; finished = false; run(); }, get playing() { return playing; } };
}

/* Renderer hook for tools/video.py: init returns timing data, show draws one step. */
window.__render = {
  async init(d) { this.steps = await videoSteps(d); return this.steps.map(s => ({ speech: s.speech, pause: s.pause, tick: !!s.tick })); },
  show(i) {
    const s = this.steps[i];
    $("#main").innerHTML = `<div class="player"><div class="stage" id="stage"><div class="scene" id="scene">${sceneHTML(s.scene, null)}</div>
      <div class="pbar"><i style="width:${100 * i / (this.steps.length - 1)}%"></i></div></div></div>`;
  }
};
