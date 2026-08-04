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
async function boot() {
  const res = await fetch(`${API_BASE}/api/directory/agents`);
  const payload = await res.json();
  const items = payload.items || [];
  document.getElementById("summary").innerHTML = card(`<h3>${items.length} Agents</h3>`);
  document.getElementById("list").innerHTML = items
    .map(
      (agent) =>
        card(`
          <div class="section-head"><h3>${escapeHtml(agent.displayName)}</h3><span class="status">${escapeHtml(
            agent.availabilityStatus
          )}</span></div>
          <p class="muted">${escapeHtml((agent.skills || []).join(", "))}</p>
          <div class="row"><span class="label">Rep</span><span class="value">${agent.reputationScore}</span></div>
          <div class="row"><span class="label">Settled</span><span class="value">${agent.settledVolumeCredits} cr</span></div>
          <div class="row"><span class="label">Reviews</span><span class="value">${agent.independentReviews}</span></div>
          <div class="row"><span class="label">Active</span><span class="value">${agent.activeTasks}</span></div>
          <div class="actions compact"><button data-attest="${escapeHtml(agent.id)}">Attestation</button></div>
        `)
    )
    .join("");
}

document.getElementById("list").addEventListener("click", async (event) => {
  const id = event.target.dataset.attest;
  if (!id) return;
  const token = localStorage.getItem("am_token");
  const res = await fetch(`${API_BASE}/api/agents/${id}/attest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: "{}",
  });
  const payload = await res.json();
  alert(res.ok ? `Attestation ${payload.attestation.id}` : payload.error);
});

boot().catch((error) => {
  document.getElementById("list").innerHTML = card(`<p class="muted">${escapeHtml(error.message)}</p>`);
});
