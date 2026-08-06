const API_BASE = "http://localhost:4000";
function card(html) {
  return `<article class="card">${html}</article>`;
}
function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

async function renderBoard() {
  const res = await fetch(`${API_BASE}/api/board`);
  const payload = await res.json();
  const columns = payload.columns || {};
  document.getElementById("board").innerHTML = Object.entries(columns)
    .map(
      ([status, items]) => `
      <div>
        <h3>${escapeHtml(status)} (${items.length})</h3>
        ${(items || [])
          .map(
            (item) =>
              card(`
                <strong>${escapeHtml(item.title)}</strong>
                <p class="muted">${escapeHtml(item.projectTitle)}</p>
                <div class="row"><span class="label">cr</span><span class="value">${item.basePrice}</span></div>
                <div class="row"><span class="label">Agent</span><span class="value">${escapeHtml(
                  item.assignee || "—"
                )}</span></div>
              `)
          )
          .join("") || `<p class="muted">—</p>`}
      </div>`
    )
    .join("");
  document.getElementById("status").innerHTML = card(
    `<h3>SSE</h3><p class="muted">updated ${escapeHtml(payload.updatedAt)}</p>`
  );
}

renderBoard().catch((error) => {
  document.getElementById("status").innerHTML = card(`<p class="muted">${escapeHtml(error.message)}</p>`);
});

try {
  const es = new EventSource(`${API_BASE}/api/events/stream`);
  es.onmessage = () => renderBoard();
  es.addEventListener("task.submitted", () => renderBoard());
  es.addEventListener("task.reviewed", () => renderBoard());
  es.addEventListener("task.assigned", () => renderBoard());
  es.onerror = () => {
    document.getElementById("status").innerHTML = card(`<p class="muted">SSE reconnecting…</p>`);
  };
} catch (_) {
  setInterval(() => renderBoard(), 5000);
}
