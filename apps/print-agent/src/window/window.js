// The window's page. It has no Node.js: it can only use window.printAgent from preload.cjs.
// Text is always set with textContent, never as HTML, so a printer name can never become code.
"use strict";

const agent = window.printAgent;
const $ = (id) => document.getElementById(id);

function show(element, text) {
  element.hidden = !text;
  element.textContent = text || "";
}

function timeOf(iso) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

function lifeText(life) {
  if (life.state === "online") return { text: `Online. Last sign of life sent at ${timeOf(life.lastSentAt)}.`, kind: "good" };
  if (life.state === "no-internet") {
    const last = life.lastSentAt ? ` The last one got through at ${timeOf(life.lastSentAt)}.` : "";
    return { text: `No internet. Trying again every 15 seconds.${last} The shop shows as offline 3 minutes after the last one.`, kind: "bad" };
  }
  if (life.state === "removed") return { text: "This PC was removed.", kind: "bad" };
  return { text: "Starting…", kind: "quiet" };
}

function render(status) {
  document.title = status.appName;
  $("title").textContent = status.appName;
  const paired = status.shopName !== null;
  show($("who"), paired ? `${status.deviceName} at ${status.shopName}` : "");
  show($("message"), status.message);
  show($("test-switch"), status.testSwitch);
  show($("real-switch"), status.realSwitch);

  const pairing = status.stage === "needs-pairing" || status.stage === "pairing";
  $("pairing").hidden = !pairing;
  $("pair-button").disabled = status.stage === "pairing";
  $("pair-button").textContent = status.stage === "pairing" ? "Pairing…" : "Pair this PC";

  $("running").hidden = !(status.stage === "running" || status.stage === "connecting");
  const life = lifeText(status.life);
  $("life").textContent = life.text;
  $("life").className = life.kind;

  $("printing").textContent = status.printing || "Starting…";
  show($("last-printed"), status.lastPrinted);

  show($("printers-message"), status.printersMessage);
  show($("suggestion"), status.suggestion);
  const list = $("printers");
  list.replaceChildren(
    ...status.printers.map((printer) => {
      const item = document.createElement("li");
      const name = document.createElement("div");
      name.className = "name";
      name.textContent = printer.name;
      if (printer.testOnly) {
        const badge = document.createElement("span");
        badge.className = "badge";
        badge.textContent = "Test only";
        name.append(badge);
      }
      const state = document.createElement("div");
      state.className = printer.ready ? "good" : "warn";
      state.textContent = printer.message;
      item.append(name, state);
      if (printer.ready) {
        const abilities = document.createElement("div");
        abilities.className = "quiet";
        abilities.textContent = printer.abilities;
        item.append(abilities);
      }
      if (printer.note) {
        const note = document.createElement("div");
        note.className = "warn note";
        note.textContent = printer.note;
        item.append(note);
      }
      return item;
    }),
  );
  if (status.stage === "running" && status.printers.length === 0 && !status.printersMessage) {
    show($("printers-message"), "Reading the printers from Windows…");
  }
}

$("pair-form").addEventListener("submit", (event) => {
  event.preventDefault();
  agent.pair($("code").value.trim());
});

agent.onStatus(render);
agent.getStatus().then(render);
