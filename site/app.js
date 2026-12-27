/* Match Calculator. After login, every change sends the user's choices to the backend, which replies with counts only.
   No personal data reaches this page. The token and choices live in memory and vanish when the page closes. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const API = ((window.MC_CONFIG && window.MC_CONFIG.API_BASE) || "").replace(/\/$/, "");

  const YEARS = Array.from({ length: 70 - 18 + 1 }, (_, i) => [18 + i, String(18 + i)]);   // single ages 18–70
  const MY_SKIN = [["1.5", "Very fair"], ["2", "Very very fair"], ["1", "Fair"], ["0", "Wheatish / medium"]];
  const MY_EDU = [["2", "Graduate"], ["3", "Professional degree (engineer, B.Pharm…)"], ["4", "Postgraduate or doctor"],
    ["5", "Specialist doctor or PhD"], ["1", "Intermediate"], ["0", "SSC"]];
  const MY_MARRIED = [["never", "Never married"], ["before", "Divorced / khula / widowed"]];
  const MARITAL = [["never", "Single (never married)"], ["prev", "Divorced / widowed only"], ["any", "Both single and divorced"]];
  const RELIGION = [["", "Any"], ["rel", "Says religious / namazi"], ["hafiz", "Hafiz or Aalim(a)"]];
  const FATIHA = [["", "Any"], ["follows", "Must follow it"], ["against", "Must not follow it"]];
  const REQ = [["", "Any"], ["yes", "Required"]];

  const FORMS = {
    bride: {
      me: [
        ["age", "My age", YEARS, 25 - 18], ["skin", "My complexion", MY_SKIN], ["edu", "My education", MY_EDU], ["married", "My marital history", MY_MARRIED],
      ],
      want: [
        ["age_min", "His age from", YEARS, 24 - 18], ["age_max", "His age up to", YEARS, 31 - 18],
        ["edu", "His education at least", [["", "Any"], ["2", "Graduate"], ["3", "Professional degree"], ["4", "Postgraduate or doctor"], ["5", "Specialist or PhD"], ["doctor", "Doctors only"]], 0, "or better"],
        ["loc", "He lives in", [["", "Anywhere"], ["0", "India only"], ["1", "Abroad: Gulf or better"], ["2", "USA / Canada / UK / Australia"]]],
        ["skin", "His complexion", [["", "Any"], ["1", "Fair or fairer"], ["1.5", "Very fair or fairer"]], 0, "most men don't say"],
        ["marital", "His marital history", MARITAL],
        ["settled", "Well settled (job, business or abroad)", REQ], ["house", "Owns a house / property", REQ],
        ["religion", "Religious", RELIGION], ["fatiha", "Fatiha / Dargah", FATIHA],
      ],
    },
    groom: {
      me: [
        ["age", "My age", YEARS, 29 - 18], ["skin", "My complexion", MY_SKIN], ["edu", "My education", MY_EDU],
        ["loc", "I live in", [["0", "India"], ["1", "Gulf"], ["2", "USA / Canada / UK / Australia"]]], ["married", "My marital history", MY_MARRIED],
      ],
      want: [
        ["age_min", "Her age from", YEARS, 20 - 18], ["age_max", "Her age up to", YEARS, 27 - 18],
        ["edu", "Her education at least", [["", "Any"], ["1", "Intermediate"], ["2", "Graduate"], ["3", "Professional degree"], ["4", "Postgraduate or doctor"], ["doctor", "Doctors only"]], 0, "or better"],
        ["skin", "Her complexion", [["", "Any"], ["1", "Fair or fairer"], ["1.5", "Very fair or fairer"], ["2", "Very very fair"]], 0, "women who state it"],
        ["marital", "Her marital history", MARITAL],
        ["religion", "Religious", RELIGION], ["fatiha", "Fatiha / Dargah", FATIHA],
      ],
    },
  };
  const BOOL = new Set(["settled", "house"]);
  const INT = new Set(["age", "age_min", "age_max"]);

  let mode = "bride", token = null, expiryTimer = null, seq = 0, debounce = null;
  const state = { bride: { me: {}, want: {} }, groom: { me: {}, want: {} } };

  // ------------------------------------------------------------------ form
  function fields(part) {
    return FORMS[mode][part].map(([id, label, opts, def = 0, hint]) => {
      const cur = state[mode][part][id] ?? opts[def][0];
      return `<label class="field"><span>${esc(label)}${hint ? ` <i>${esc(hint)}</i>` : ""}</span>
        <select data-part="${part}" data-id="${id}">${opts.map(([v, t]) =>
          `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
    }).join("");
  }
  function drawForm() {
    $("#me-title").innerHTML = `About me <i>what I offer</i>`;
    $("#want-title").innerHTML = `What I want <i>in a ${mode === "bride" ? "husband" : "wife"}</i>`;
    $("#me").innerHTML = fields("me");
    $("#want").innerHTML = fields("want");
    document.querySelectorAll("#me select, #want select").forEach((el) => el.addEventListener("change", read));
    read();
  }
  function read() {
    document.querySelectorAll("#me select, #want select").forEach((el) => {
      const { part, id } = el.dataset;
      state[mode][part][id] = INT.has(id) ? Number(el.value) : el.value;
    });
    clearTimeout(debounce);
    debounce = setTimeout(update, 150);
  }
  function payload() {
    const s = state[mode];
    const want = {};
    for (const [k, v] of Object.entries(s.want)) want[k] = BOOL.has(k) ? v === "yes" : v;
    return { mode, me: { ...s.me }, want };
  }

  // ------------------------------------------------------------------ result: a small 3D scene
  // Glossy figurines on a glowing floor. One person stands on a pedestal in the middle; `n` people of the other kind
  // stand around them on perspective rings (drawn back to front). Whole people only. Pink = women, blue = men.
  const SVGW = 420, CX = 210, FLOOR = 200, PED = 26;                  // floor centre and pedestal height
  // Rings of figures between the pedestal and the edge of the floor. Up to 60 people use full-size figures; past that
  // the figures (and the gaps between rings) shrink until everyone fits, so the whole crowd is always shown.
  const RMAX = 186, SQ = 0.36, GAP = 39, STEP = 38;                    // outer ring, ry/rx, spacing along and across rings
  const perim = (a) => { const b = a * SQ; return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))); };
  function rings(f) {
    const out = [];
    for (let rx = 40 + 30 * f; rx <= RMAX + 0.01; rx += STEP * f) out.push([rx, rx * SQ, Math.max(1, Math.floor(perim(rx) / (GAP * f)))]);
    return out;
  }
  function layout(n) {
    let f = 1, rs = rings(f), cap = (q) => q.reduce((t, r) => t + r[2], 0);
    while (cap(rs) < n && f > 0.08) { f *= 0.97; rs = rings(f); }
    return { f, rs, room: cap(rs) };
  }
  const DEFS = `<defs>
    <linearGradient id="g-man-body" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1b4fa6"/><stop offset=".35" stop-color="#4b95f2"/><stop offset=".6" stop-color="#2f7be5"/><stop offset="1" stop-color="#163f86"/></linearGradient>
    <radialGradient id="g-man-head" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#d6e9ff"/><stop offset=".35" stop-color="#5a9cf0"/><stop offset="1" stop-color="#173f8a"/></radialGradient>
    <linearGradient id="g-woman-body" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a8245f"/><stop offset=".35" stop-color="#f77fb4"/><stop offset=".6" stop-color="#e0508f"/><stop offset="1" stop-color="#8e1d50"/></linearGradient>
    <radialGradient id="g-woman-head" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#ffe0ee"/><stop offset=".35" stop-color="#f590bd"/><stop offset="1" stop-color="#9c2560"/></radialGradient>
    <radialGradient id="g-shadow"><stop offset="0" stop-color="#000" stop-opacity=".45"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <radialGradient id="g-floor"><stop offset="0" stop-color="#9b82f0" stop-opacity=".42"/><stop offset=".6" stop-color="#6d4bd8" stop-opacity=".14"/><stop offset="1" stop-color="#6d4bd8" stop-opacity="0"/></radialGradient>
    <linearGradient id="g-ped" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#4a3a86"/><stop offset=".4" stop-color="#9b82f0"/><stop offset="1" stop-color="#3a2d6e"/></linearGradient>
    <linearGradient id="g-ped-top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cbbcff"/><stop offset="1" stop-color="#8a70e6"/></linearGradient>
  </defs>`;
  const defs = () => DEFS.replace("</defs>", `<g id="f-man">${figure("man")}</g><g id="f-woman">${figure("woman")}</g></defs>`);

  // One figurine, feet at (0,0), about 44 units tall before scaling. Men: straight kurta. Women: flared dress and long hair/dupatta.
  function figure(cls) {
    const shadow = `<ellipse cx="0" cy="0" rx="14" ry="4" fill="url(#g-shadow)"/>`;
    if (cls === "man") return shadow +
      `<path d="M-10.5,-25C-12.5,-25-13,-23-13,-21L-11,-3C-10.8,-1-9.5,0-7.5,0L7.5,0C9.5,0 10.8,-1 11,-3L13,-21C13,-23 12.5,-25 10.5,-25Z" fill="url(#g-man-body)"/>` +
      `<ellipse cx="-6" cy="-14" rx="1.8" ry="8" fill="#fff" opacity=".22"/>` +
      `<circle cx="0" cy="-33.5" r="7.8" fill="url(#g-man-head)"/><ellipse cx="-2.8" cy="-36.4" rx="2.6" ry="1.7" fill="#fff" opacity=".6"/>`;
    return shadow +
      `<path d="M-9.6,-31C-9.6,-38.5-5.3,-42.6 0,-42.6C5.3,-42.6 9.6,-38.5 9.6,-31L10.6,-21L-10.6,-21Z" fill="#9c2560"/>` +
      `<path d="M-7,-25C-9.5,-25-10.5,-23.5-11,-21L-15,-3C-15.4,-1.2-14.2,0-12.3,0L12.3,0C14.2,0 15.4,-1.2 15,-3L11,-21C10.5,-23.5 9.5,-25 7,-25Z" fill="url(#g-woman-body)"/>` +
      `<ellipse cx="-7" cy="-12" rx="1.8" ry="8" fill="#fff" opacity=".22" transform="rotate(12 -7 -12)"/>` +
      `<circle cx="0" cy="-33" r="6.6" fill="url(#g-woman-head)"/><ellipse cx="-2.4" cy="-35.6" rx="2.2" ry="1.5" fill="#fff" opacity=".6"/>`;
  }

  function scene(centreCls, ringCls, n, label) {
    const { f, rs, room } = layout(n), shown = Math.min(n, room), items = [];
    let left = shown, used = 0;
    for (const [rx, ry, cap] of rs) {
      if (left <= 0) break;
      const k = Math.min(left, cap); left -= k; used++;
      const off = Math.PI / k + (used - 1) * 2.39996;          // inner ring: nobody straight in front; others turned by the golden angle (no spokes)
      for (let i = 0; i < k; i++) {
        const a = -Math.PI / 2 + off + (2 * Math.PI * i) / k, depth = (Math.sin(a) + 1) / 2;   // 0 at the back, 1 in front
        items.push({ x: CX + rx * Math.cos(a), y: FLOOR + ry * Math.sin(a), s: f * (0.74 + 0.36 * depth), o: 0.78 + 0.22 * depth });
      }
    }
    const order = items.map((p, i) => ({ ...p, i })).sort((p, q) => p.y - q.y);   // painter's order
    const big = shown > 150;                                     // big crowds animate as two blocks: far lighter on phones
    const pop = (p) => `<g transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) scale(${p.s.toFixed(3)})" opacity="${p.o.toFixed(2)}">` +
      (big ? `<use href="#f-${ringCls}"/></g>` : `<g class="pop" data-i="${p.i}"><use href="#f-${ringCls}"/></g></g>`);
    const crowd = (list, back) => big ? `<g class="crowd${back ? " back" : ""}">${list.map(pop).join("")}</g>` : list.map(pop).join("");
    const top = FLOOR - PED;
    const hero = `<ellipse class="pulse" cx="${CX}" cy="${FLOOR}" rx="46" ry="15" fill="none" stroke="#b7a3ff" stroke-width="2"/>` +
      `<path d="M${CX - 28},${top}L${CX - 28},${FLOOR}A28,9 0 0 0 ${CX + 28},${FLOOR}L${CX + 28},${top}Z" fill="url(#g-ped)"/>` +
      `<ellipse cx="${CX}" cy="${top}" rx="28" ry="9" fill="url(#g-ped-top)"/>` +
      `<g transform="translate(${CX} ${top}) scale(1.95)"><g class="hero"><use href="#f-${centreCls}"/></g></g>` +
      `<text class="tag" x="${CX}" y="${top - 94}" text-anchor="middle">${esc(label)}</text>` +
      `<path class="heart" d="M0,3C-6,-2-7,-7-3.5,-8.5C-1.6,-9.3 0,-8 0,-6.5C0,-8 1.6,-9.3 3.5,-8.5C7,-7 6,-2 0,3Z" fill="#ff5fa2" transform="translate(${CX + 30} ${top - 66}) scale(1.4)"/>`;
    let g = `<ellipse cx="${CX}" cy="${FLOOR + 4}" rx="206" ry="80" fill="url(#g-floor)"/>`;
    if (used <= 6) for (let r = 0; r < used; r++) g += `<ellipse class="orbit" cx="${CX}" cy="${FLOOR}" rx="${rs[r][0].toFixed(1)}" ry="${rs[r][1].toFixed(1)}"/>`;
    g += crowd(order.filter((p) => p.y < FLOOR), true) + hero + crowd(order.filter((p) => p.y >= FLOOR), false);
    if (n > shown) g += `<g class="more"><rect x="${SVGW - 96}" y="270" width="92" height="22" rx="11"/><text x="${SVGW - 50}" y="285.5" text-anchor="middle">+${n - shown} more</text></g>`;   // only past ~2,500
    return `<svg viewBox="0 64 ${SVGW} 232" role="img" aria-label="1 ${centreCls} in the middle, ${n} ${ringCls === "man" ? "men" : "women"} around">${defs()}${g}</svg>` +
      `<div class="legend"><span class="w"><i></i>Women</span><span class="m"><i></i>Men</span></div>`;
  }
  function stagger() {   // CSP blocks inline styles, so delays are set through the DOM
    const pops = document.querySelectorAll("#circle .pop"), step = Math.min(40, 1100 / Math.max(pops.length, 1));
    pops.forEach((el) => { el.style.animationDelay = (Number(el.dataset.i) * step).toFixed(0) + "ms"; });
  }

  async function update() {
    const my = ++seq;
    const meWord = mode === "bride" ? "women" : "men", themOne = mode === "bride" ? "man" : "woman";
    const meCls = mode === "bride" ? "woman" : "man", themCls = mode === "bride" ? "man" : "woman";
    let r;
    try {
      r = await fetch(API + "/api/count", { method: "POST", cache: "no-store", credentials: "omit",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(payload()) });
    } catch { if (my === seq) $("#ratio").textContent = "Could not reach the server."; return; }
    if (my !== seq) return;
    if (r.status === 401) return lock("Your session ended. Please unlock again.");
    if (!r.ok) { $("#ratio").textContent = "Something went wrong. Try changing a choice."; return; }
    const d = await r.json();
    const myTop = state[mode].me.age;   // my exact age; rivals are 18 up to it, as the server uses

    $("#kpis").innerHTML = [
      [`${mode === "bride" ? "Men" : "Women"} who fit what you want`, d.fit, `of ${d.partners_total}`],
      ["…and would accept you", d.accept, "going by their own ads", "hl"],
      [`${mode === "bride" ? "Women" : "Men"} aged 18–${myTop} after the same ${themOne}`, d.rivals, "your competition"],
    ].map(([l, v, sub, cls]) => `<div class="kpi ${cls || ""}"><div class="label">${esc(l)}</div><div class="value">${v}</div><div class="sub">${esc(sub)}</div></div>`).join("");

    const themWord = mode === "bride" ? "men" : "women", meOne = meCls;
    const a = d.accept, rv = d.rivals;
    if (!a) {
      $("#circle").innerHTML = scene(meCls, themCls, 0, "You");
      $("#ratio").innerHTML = `<span class="warn">No ${themOne} in the ads both fits all of this and would accept you. Try relaxing one choice.</span>`;
    } else if (rv >= a) {                 // more rivals than options: one of them in the middle, my rivals around
      const n = Math.ceil(rv / a);        // whole people, always rounded up
      $("#circle").innerHTML = scene(themCls, meCls, n, `1 ${themOne}`);
      $("#ratio").innerHTML = `<b>${n}</b> ${n === 1 ? meOne : meWord} aged 18–${myTop} competing for every <b>1 ${themOne}</b> who fits and would accept you.`;
    } else {                             // more options than rivals: me in the middle, my options around
      const n = rv ? Math.ceil(a / rv) : a;
      $("#circle").innerHTML = scene(meCls, themCls, n, "You");
      $("#ratio").innerHTML = rv
        ? `<b>${n} ${n === 1 ? themOne : themWord}</b> who fit and would accept you for every <b>1 ${meOne}</b> aged 18–${myTop} after them. <span class="good">Good odds 🎉</span>`
        : `No other ${meOne} aged 18–${myTop} is after the same ${themWord}: all <b>${a}</b> who fit and would accept you are open to you. <span class="good">🎉</span>`;
    }
    stagger();
  }

  // ------------------------------------------------------------------ login (token in memory only)
  function lock(message) {
    token = null; clearTimeout(expiryTimer); seq++;
    state.bride = { me: {}, want: {} }; state.groom = { me: {}, want: {} };
    $("#calc").hidden = true; $("#login").hidden = false;
    $("#login-msg").textContent = message || "";
    $("#password").value = "";
  }

  async function start() {
    const r = await fetch(API + "/api/meta", { headers: { Authorization: "Bearer " + token }, cache: "no-store", credentials: "omit" });
    if (r.status === 401) return lock("Your session ended. Please unlock again.");
    if (!r.ok) throw new Error(String(r.status));
    const m = await r.json();
    $("#about").textContent = `Based on ${m.men} men and ${m.women} women who placed matrimonial ads in the Siasat Daily, Hyderabad, ` +
      `on ${m.papers.length} Sundays (${m.papers[0]} to ${m.papers[m.papers.length - 1]}). Someone who advertised more than once is counted once. ` +
      "These are newspaper advertisers only, not everyone looking to marry, and what each ad says was not verified. " +
      "Your competition is everyone of your sex aged 18 up to your age whose ad wants the same kind of partner and is no pickier than you: " +
      "someone who demands a Gulf groom, a graduate or a never-married partner when you left that open is chasing a narrower group and is not counted. " +
      "“Would accept you” compares you with the age, complexion, education, location and marital status each ad asks for.";
    $("#login").hidden = true; $("#calc").hidden = false;
    setMode(location.hash === "#groom" ? "groom" : "bride");
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#login-btn"), msg = $("#login-msg");
    btn.disabled = true;
    msg.textContent = "Checking… the server may take up to a minute to wake up.";
    try {
      const r = await fetch(API + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: $("#password").value }), cache: "no-store", credentials: "omit" });
      $("#password").value = "";
      const body = await r.json().catch(() => ({}));
      if (!r.ok || typeof body.token !== "string") { msg.textContent = body.error || "Could not unlock."; return; }
      token = body.token;
      expiryTimer = setTimeout(() => lock("Your session ended. Please unlock again."), Math.max(60, (body.expires_in || 3600) - 30) * 1000);
      msg.textContent = "";
      await start();
    } catch {
      msg.textContent = "Could not reach the server. Check your connection and try again.";
    } finally {
      btn.disabled = false;
    }
  });
  $("#logout").addEventListener("click", () => lock("Locked."));

  // ------------------------------------------------------------------ tabs
  function setMode(m) {
    mode = m;
    for (const b of ["bride", "groom"]) $("#tab-" + b).setAttribute("aria-selected", String(b === m));
    drawForm();
  }
  $("#tab-bride").addEventListener("click", () => setMode("bride"));
  $("#tab-groom").addEventListener("click", () => setMode("groom"));
})();
