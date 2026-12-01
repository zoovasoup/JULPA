const root = document.getElementById("root");
const userbar = document.getElementById("userbar");

const state = {
  me: null,
  receiverId: null,
  watch: null,
  sharer: null,
  poll: null,
};

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);

const when = (ts) => new Date(ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const wsUrl = (path) =>
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`;

async function api(path, options = {}) {
  const init = { credentials: "same-origin", method: options.method ?? "GET", headers: {} };
  if (options.body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function stopPolling() {
  if (state.poll) clearInterval(state.poll);
  state.poll = null;
}

function clearSession() {
  stopPolling();
  closeWatch();
  stopSharing(false);
  state.me = null;
  state.receiverId = null;
}

function userbarRender() {
  if (!state.me) {
    userbar.innerHTML = "";
    return;
  }
  userbar.innerHTML = `<span class="muted">${esc(state.me.user.name)} · ${esc(state.me.user.role)}</span> <button id="logout" class="link">Sign out</button>`;
  document.getElementById("logout").onclick = async () => {
    await api("/api/logout", { method: "POST" }).catch(() => {});
    clearSession();
    location.reload();
  };
}

async function boot() {
  try {
    state.me = await api("/api/me");
    userbarRender();
    render();
  } catch {
    renderAuth("login");
  }
}

/* ---------------------------------------------------------------- auth */

function renderAuth(mode) {
  clearSession();
  const signup = mode === "signup";
  root.innerHTML = `
    <section class="card">
      <h2>${signup ? "Create account" : "Sign in"}</h2>
      <form id="auth" class="form">
        ${
          signup
            ? `<label>I am the
                 <select name="role">
                   <option value="receiver">Care Receiver (my camera is watched)</option>
                   <option value="caregiver">Caregiver (I watch and respond)</option>
                 </select>
               </label>
               <label>Name <input name="name" autocomplete="name" required /></label>`
            : ""
        }
        <label>Email <input name="email" type="email" autocomplete="email" required /></label>
        <label>Password <input name="password" type="password" minlength="8" autocomplete="${signup ? "new-password" : "current-password"}" required /></label>
        <p id="auth-error" class="error" hidden></p>
        <div class="row">
          <button class="primary" type="submit">${signup ? "Create account" : "Sign in"}</button>
          <button type="button" class="link" id="switch">${signup ? "I already have an account" : "Create an account"}</button>
        </div>
      </form>
    </section>`;

  document.getElementById("switch").onclick = () => renderAuth(signup ? "login" : "signup");
  document.getElementById("auth").onsubmit = async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api(signup ? "/api/signup" : "/api/login", {
        method: "POST",
        body: data,
      });
      state.me = await api("/api/me");
      userbarRender();
      render();
    } catch (err) {
      const box = document.getElementById("auth-error");
      box.textContent = err.message;
      box.hidden = false;
      button.disabled = false;
    }
  };
}

/* ------------------------------------------------------------ receiver */

async function renderReceiver() {
  const me = state.me;
  root.innerHTML = `
    <section class="card">
      <div class="spread">
        <h2>Share your camera</h2>
        <span id="cam-state" class="muted">Camera off</span>
      </div>
      <p class="muted">Video is processed only while you share. Nothing is recorded; one snapshot is saved when a fall is detected.</p>
      <video id="preview" class="preview" autoplay playsinline muted hidden></video>
      <div class="row" style="margin-top:12px">
        <button id="share" class="primary">Start sharing</button>
      </div>
    </section>

    <section class="card">
      <h2>Caregivers</h2>
      <div id="invite-panel" class="list"><p class="muted">Loading…</p></div>
    </section>

    <section class="card">
      <h2>Incidents</h2>
      <div id="incidents" class="list"><p class="muted">Loading…</p></div>
    </section>`;

  document.getElementById("share").onclick = toggleSharing;
  await Promise.all([loadInvites(), refreshIncidents()]);
  stopPolling();
  state.poll = setInterval(() => refreshIncidents(true), 5000);
}

async function loadInvites() {
  const panel = document.getElementById("invite-panel");
  if (!panel) return;
  try {
    const { invites, caregivers } = await api("/api/invites");
    panel.innerHTML = `
      <div>
        <p class="muted">Linked caregivers:</p>
        ${
          caregivers.length
            ? caregivers.map((c) => `<div>${esc(c.name)} <span class="muted">${esc(c.email)}</span></div>`).join("")
            : `<p class="muted">None yet. Share an invite code.</p>`
        }
      </div>
      <div class="row" style="margin-top:10px">
        <button id="new-invite">Generate invite code</button>
      </div>
      <div id="invite-codes" class="list"></div>`;
    document.getElementById("new-invite").onclick = async () => {
      const invite = await api("/api/invites", { method: "POST" });
      await loadInvites();
      const box = document.getElementById("invite-codes");
      if (box) {
        box.insertAdjacentHTML(
          "afterbegin",
          `<div class="card" style="padding:12px"><span class="code">${esc(invite.code)}</span><p class="muted">Valid until ${esc(when(invite.expiresAt))}</p></div>`,
        );
      }
    };
    if (invites.length) {
      document.getElementById("invite-codes").innerHTML = invites
        .map(
          (invite) =>
            `<div class="row"><span class="code">${esc(invite.code)}</span><span class="muted">until ${esc(when(invite.expiresAt))}</span></div>`,
        )
        .join("");
    }
  } catch (err) {
    panel.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

async function toggleSharing() {
  if (state.sharer) {
    stopSharing();
    return;
  }
  const button = document.getElementById("share");
  const status = document.getElementById("cam-state");
  button.disabled = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } },
      audio: false,
    });
    const preview = document.getElementById("preview");
    preview.srcObject = stream;
    preview.hidden = false;
    await preview.play();

    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");

    const ws = new WebSocket(wsUrl("/ws/camera"));
    ws.binaryType = "arraybuffer";
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error("Cannot reach the server"));
    });

    state.sharer = { stream, canvas, ctx, ws, video: preview, timer: null, busy: false, closing: false };
    state.sharer.timer = setInterval(sendFrame, 100);

    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        const message = JSON.parse(event.data);
        if (message.type === "status") {
          status.textContent = message.online ? "Sharing · live" : "Sharing · waiting for video";
        }
      } catch {
        /* ignore malformed status */
      }
    };

    ws.onclose = () => {
      if (!state.sharer || state.sharer.ws !== ws) return;
      stopSharing(false);
      status.textContent = "Sharing stopped";
    };

    setSharingUi(true);
    sendFrame();
  } catch (err) {
    stream?.getTracks().forEach((track) => track.stop());
    alert(err.message || "Camera permission denied");
    button.disabled = false;
  }
}

async function sendFrame() {
  const sharer = state.sharer;
  if (!sharer || sharer.busy || sharer.ws.readyState !== WebSocket.OPEN) return;
  sharer.busy = true;
  try {
    sharer.ctx.drawImage(sharer.video, 0, 0, 640, 480);
    const blob = await new Promise((resolve) => sharer.canvas.toBlob(resolve, "image/jpeg", 0.62));
    if (blob) sharer.ws.send(await blob.arrayBuffer());
  } catch {
    /* skip a broken frame */
  } finally {
    sharer.busy = false;
  }
}

function stopSharing(closeSocket = true) {
  const sharer = state.sharer;
  if (!sharer) return;
  clearInterval(sharer.timer);
  sharer.stream.getTracks().forEach((track) => track.stop());
  if (closeSocket && sharer.ws.readyState <= WebSocket.OPEN) sharer.ws.close();
  sharer.closing = true;
  state.sharer = null;

  const preview = document.getElementById("preview");
  if (preview) {
    preview.srcObject = null;
    preview.hidden = true;
  }
  setSharingUi(false);
}

function setSharingUi(on) {
  const button = document.getElementById("share");
  const status = document.getElementById("cam-state");
  if (button) {
    button.textContent = on ? "Stop sharing" : "Start sharing";
    button.classList.toggle("danger", on);
    button.classList.toggle("primary", !on);
    button.disabled = false;
  }
  if (status) status.textContent = on ? "Sharing camera" : "Camera off";
}

/* ------------------------------------------------------------ caregiver */

async function renderCaregiver() {
  const me = state.me;
  root.innerHTML = `
    <section class="card">
      <h2>Care receivers</h2>
      <div id="receivers" class="receiver-list"></div>
    </section>

    <section class="card">
      <div class="spread">
        <h2 id="live-title">Live view</h2>
        <span id="live-state" class="muted">No camera selected</span>
      </div>
      <div id="fall-banner" class="banner">Fall detected — acknowledge below</div>
      <p id="live-hint" class="muted">Select a care receiver.</p>
      <img id="live" class="live" alt="Live camera feed" hidden />
    </section>

    <section class="card">
      <h2>Incidents</h2>
      <div id="incidents" class="list"><p class="muted">Loading…</p></div>
    </section>

    <section class="card">
      <h2>Telegram alerts</h2>
      <div id="telegram"><p class="muted">Loading…</p></div>
    </section>

    <section class="card">
      <h2>Link a care receiver</h2>
      <p class="muted">Ask the Care Receiver for a one-time invite code.</p>
      <div class="row">
        <input id="invite-code" placeholder="Invite code" maxlength="8" style="max-width:220px; text-transform:uppercase" />
        <button id="accept-invite">Link</button>
      </div>
      <p id="link-error" class="error" hidden></p>
    </section>`;

  document.getElementById("accept-invite").onclick = acceptInvite;
  if (!me.receivers.length) {
    document.getElementById("live-hint").textContent = "No care receiver linked yet.";
  }

  renderReceivers();
  renderTelegram();
  if (me.receivers.length) selectReceiver(me.receivers[0].id);
  else refreshIncidents();

  stopPolling();
  state.poll = setInterval(() => {
    const active = document.activeElement;
    if (active?.closest?.("#incidents") && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    refreshReceivers();
    refreshIncidents(true);
  }, 5000);
}

async function acceptInvite() {
  const input = document.getElementById("invite-code");
  const box = document.getElementById("link-error");
  box.hidden = true;
  try {
    await api("/api/invites/accept", { method: "POST", body: { code: input.value } });
    state.me = await api("/api/me");
    renderCaregiver();
  } catch (err) {
    box.textContent = err.message;
    box.hidden = false;
  }
}

function renderReceivers() {
  const list = state.me.receivers;
  const box = document.getElementById("receivers");
  if (!box) return;
  if (!list.length) {
    box.innerHTML = `<p class="muted">No care receiver linked yet.</p>`;
    return;
  }
  box.innerHTML = list
    .map(
      (receiver) => `
      <button data-receiver="${esc(receiver.id)}" class="${receiver.id === state.receiverId ? "active" : ""}">
        <span><span class="dot ${receiver.fallActive ? "fall" : receiver.online ? "on" : ""}"></span> ${esc(receiver.name)}</span>
        <span class="muted">${receiver.fallActive ? "FALL" : receiver.online ? "Live" : receiver.sharing ? "No frames" : "Offline"}</span>
      </button>`,
    )
    .join("");
  box.querySelectorAll("[data-receiver]").forEach((button) => {
    button.onclick = () => selectReceiver(button.dataset.receiver);
  });
}

async function refreshReceivers() {
  try {
    state.me = await api("/api/me");
    renderReceivers();
    renderTelegram();
  } catch {
    /* ignore transient errors */
  }
}

async function selectReceiver(receiverId) {
  state.receiverId = receiverId;
  const receiver = state.me.receivers.find((r) => r.id === receiverId);
  const title = document.getElementById("live-title");
  if (title && receiver) title.textContent = `Live view — ${receiver.name}`;
  renderReceivers();
  watchReceiver(receiverId);
  await refreshIncidents();
}

function watchReceiver(receiverId) {
  closeWatch();
  const img = document.getElementById("live");
  const status = document.getElementById("live-state");
  const hint = document.getElementById("live-hint");
  const banner = document.getElementById("fall-banner");
  if (!img || !status || !hint || !banner) return;

  img.hidden = true;
  hint.hidden = false;
  hint.textContent = "Connecting…";
  banner.classList.remove("show");

  const ws = new WebSocket(wsUrl(`/ws/watch?receiver=${encodeURIComponent(receiverId)}`));
  ws.binaryType = "arraybuffer";
  state.watch = { ws, url: null, receiverId };

  ws.onmessage = (event) => {
    if (typeof event.data === "string") {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "status") {
        status.textContent = message.sharing
          ? message.online
            ? "Live"
            : "Camera on, no frames"
          : "Camera off";
        banner.classList.toggle("show", !!message.fallActive);
        if (!message.sharing) {
          img.hidden = true;
          hint.hidden = false;
          hint.textContent = "The care receiver is not sharing the camera.";
        }
      }
      if (message.type === "fall") {
        banner.classList.toggle("show", !!message.active);
        if (message.active) refreshIncidents();
      }
      return;
    }

    const blob = new Blob([event.data], { type: "image/jpeg" });
    if (state.watch?.url) URL.revokeObjectURL(state.watch.url);
    if (state.watch) state.watch.url = URL.createObjectURL(blob);
    img.src = state.watch.url;
    img.hidden = false;
    hint.hidden = true;
  };

  ws.onclose = () => {
    if (!state.watch || state.watch.ws !== ws) return;
    setTimeout(() => {
      if (state.me?.user.role === "caregiver" && state.receiverId === receiverId) {
        watchReceiver(receiverId);
      }
    }, 2000);
  };
}

function closeWatch() {
  const watch = state.watch;
  if (!watch) return;
  state.watch = null;
  if (watch.url) URL.revokeObjectURL(watch.url);
  if (watch.ws.readyState <= WebSocket.OPEN) watch.ws.close();
}

function incidentHtml(incident, role) {
  const open = incident.status === "open";
  return `
    <div class="incident">
      <div class="spread">
        <span class="time">${esc(when(incident.startedAt))}</span>
        <span class="badge ${esc(incident.status)}">${open ? "Open" : "Acknowledged"}</span>
      </div>
      ${
        incident.acknowledgedByName
          ? `<div class="muted">Acknowledged by ${esc(incident.acknowledgedByName)} · ${esc(when(incident.acknowledgedAt))}</div>`
          : ""
      }
      ${incident.note ? `<div class="muted">Note: ${esc(incident.note)}</div>` : ""}
      <div class="row">
        ${incident.hasSnapshot ? `<a href="/api/incidents/${esc(incident.id)}/snapshot" target="_blank" rel="noopener">Snapshot</a>` : ""}
        ${
          role === "caregiver" && open
            ? `<input data-note="${esc(incident.id)}" placeholder="Note (optional)" style="max-width:260px" />
               <button class="primary" data-ack="${esc(incident.id)}">Acknowledge</button>`
            : ""
        }
      </div>
    </div>`;
}

async function refreshIncidents(quiet = false) {
  const box = document.getElementById("incidents");
  if (!box || !state.me) return;
  const target = state.me.user.role === "receiver" ? state.me.user.id : state.receiverId;
  if (!target) {
    box.innerHTML = `<p class="muted">Select a care receiver.</p>`;
    return;
  }

  const drafts = {};
  box.querySelectorAll("[data-note]").forEach((input) => {
    if (input.value) drafts[input.dataset.note] = input.value;
  });

  try {
    const { incidents } = await api(`/api/incidents?receiverId=${encodeURIComponent(target)}`);
    if (!document.getElementById("incidents")) return;
    box.innerHTML = incidents.length
      ? incidents.map((incident) => incidentHtml(incident, state.me.user.role)).join("")
      : `<p class="muted">No incidents yet.</p>`;

    for (const [id, value] of Object.entries(drafts)) {
      const input = box.querySelector(`[data-note="${id}"]`);
      if (input) input.value = value;
    }

    box.querySelectorAll("[data-ack]").forEach((button) => {
      button.onclick = async () => {
        const id = button.dataset.ack;
        const note = box.querySelector(`[data-note="${id}"]`)?.value ?? "";
        button.disabled = true;
        try {
          await api(`/api/incidents/${encodeURIComponent(id)}/ack`, {
            method: "POST",
            body: { note },
          });
          await refreshIncidents();
          await refreshReceivers();
        } catch (err) {
          alert(err.message);
          button.disabled = false;
        }
      };
    });
  } catch (err) {
    if (!quiet) box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

async function renderTelegram() {
  const box = document.getElementById("telegram");
  if (!box || !state.me) return;
  const telegram = state.me.telegram;
  const key = `${telegram?.linked}|${telegram?.botUsername ?? ""}`;
  if (box.dataset.key === key && box.innerHTML.trim()) return;
  box.dataset.key = key;
  if (telegram?.linked) {
    box.innerHTML = `<p>Connected. Fall alerts arrive in Telegram.</p>`;
    return;
  }
  if (!telegram?.botUsername) {
    box.innerHTML = `<p class="muted">Telegram is not configured on this server.</p>`;
    return;
  }
  box.innerHTML = `
    <p class="muted">Connect the bot to receive fall alerts on your phone.</p>
    <button id="telegram-connect">Connect Telegram</button>
    <div id="telegram-link" class="list"></div>`;
  document.getElementById("telegram-connect").onclick = async () => {
    const data = await api("/api/telegram/token", { method: "POST" });
    document.getElementById("telegram-link").innerHTML = data.deepLink
      ? `<p>Open <a href="${esc(data.deepLink)}" target="_blank" rel="noopener">Telegram</a> and press Start. Code: <span class="code">${esc(data.token)}</span></p>`
      : `<p>Send <span class="code">/start ${esc(data.token)}</span> to the bot.</p>`;
  };
}

/* --------------------------------------------------------------- shell */

function render() {
  userbarRender();
  if (!state.me) {
    renderAuth("login");
    return;
  }
  if (state.me.user.role === "receiver") renderReceiver();
  else renderCaregiver();
}

boot();
