const API_BASE = "http://localhost:4000";

function card(html) {
  return `<article class="card">${html}</article>`;
}
function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
async function api(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || path);
  return payload;
}

async function refresh() {
  const board = await api("/api/wargame/scoreboard");
  const findingsMeta = await api("/api/wargame/findings");
  document.getElementById("class-select").innerHTML = (findingsMeta.classes || [])
    .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
    .join("");
  document.getElementById("summary").innerHTML = card(`
    <div class="label">Findings</div>
    <h3>${board.totalFindings}</h3>
    <p class="muted">${escapeHtml(board.note || "")}</p>
  `);
  document.getElementById("rankings").innerHTML =
    (board.rankings || [])
      .map(
        (row) =>
          card(`
            <h3>${escapeHtml(row.reporter)}</h3>
            <div class="row"><span class="label">Punkte</span><span class="value">${row.points}</span></div>
            <div class="row"><span class="label">Findings</span><span class="value">${row.findings}</span></div>
          `)
      )
      .join("") || card(`<p class="muted">Noch keine Findings.</p>`);
  document.getElementById("recent").innerHTML =
    (board.recent || [])
      .map(
        (item) =>
          card(`
            <div class="section-head"><h3>${escapeHtml(item.title)}</h3><span class="status">${escapeHtml(
              item.severity
            )}</span></div>
            <p class="muted">${escapeHtml(item.reporter)} · ${escapeHtml(item.findingClass)}</p>
            <p>${escapeHtml(item.summary)}</p>
          `)
      )
      .join("") || card(`<p class="muted">Leer.</p>`);
}

document.getElementById("finding-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await api("/api/wargame/findings", { method: "POST", body: JSON.stringify(data) });
    document.getElementById("msg").textContent = "Gespeichert.";
    event.currentTarget.reset();
    await refresh();
  } catch (error) {
    document.getElementById("msg").textContent = error.message;
  }
});

refresh().catch((error) => {
  document.getElementById("msg").textContent = `API offline: ${error.message}`;
});
