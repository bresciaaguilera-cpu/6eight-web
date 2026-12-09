(() => {
  const key = "68inspired_visit_activity";
  const timeout = 30 * 60 * 1000;
  const page = location.pathname.replace(/\.html$/, "");
  if (!/^\/[a-z0-9/-]*$/.test(page) || !crypto.randomUUID) return;
  let visit;
  try {
    visit = JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return;
  }
  const now = Date.now();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(now);
  const entry = !visit || visit.day !== day || now - visit.updated >= timeout;
  if (entry) visit = { id: crypto.randomUUID(), day, page, shop: false, cart: [], elapsed: 0 };
  visit.shop ||= page === "/tienda";
  visit.pages ??= [visit.page];
  const newPage = visit.pages.at(-1) !== page;
  if (newPage) visit.pages = [...visit.pages.slice(-19), page];
  visit.homeGame ||= page === "/cuanto-me-conoces" &&
    new URLSearchParams(location.search).get("desde") === "portada";
  let visibleSince = document.visibilityState === "visible" ? now : null;

  function save(isEntry = false, send = true, summary = false) {
    const timestamp = Date.now();
    if (visibleSince !== null) {
      visit.elapsed += timestamp - visibleSince;
      visibleSince = timestamp;
    }
    visit.updated = timestamp;
    try { sessionStorage.setItem(key, JSON.stringify(visit)); } catch {}
    if (!send) return;
    const { id, page, shop, cart, elapsed, pages, homeGame, escapeSample } = visit;
    fetch("/api/visit-notification", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, page, shop, cart, pages, homeGame, escapeSample, seconds: Math.floor(elapsed / 1000), entry: isEntry, summary }),
      keepalive: true,
    }).catch(() => {});
  }
  document.addEventListener("68inspired:cart-add", event => {
    if (!visit.cart.includes(event.detail)) visit.cart.push(event.detail);
    save();
  });
  const sample = document.querySelector("[data-escape-sample]");
  sample?.addEventListener("toggle", () => {
    if (!sample.open || visit.escapeSample) return;
    visit.escapeSample = true;
    save();
  });
  function pause() {
    if (visibleSince === null) return;
    save(false, true, true);
    visibleSince = null;
  }

  window.addEventListener("pagehide", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      pause();
    } else {
      visibleSince = Date.now();
    }
  });
  setInterval(() => { if (visibleSince !== null) save(); }, 30000);
  save(entry, entry || visit.shop || newPage || visit.homeGame);
})();
