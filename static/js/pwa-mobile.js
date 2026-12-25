(() => {
  "use strict";

  let deferredPrompt = null;
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function getButtons() {
    return Array.from(document.querySelectorAll("[data-pwa-install]"));
  }

  function syncButtons() {
    const buttons = getButtons();
    buttons.forEach((btn) => {
      if (isStandalone) {
        btn.hidden = true;
        return;
      }
      btn.hidden = false;
      btn.dataset.installMode = deferredPrompt ? "native" : isIOS ? "ios" : "guide";
    });
  }

  function closeModal() {
    const modal = document.getElementById("pwa-install-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
  }

  function openModal(mode) {
    let modal = document.getElementById("pwa-install-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "pwa-install-modal";
      modal.className = "pwa-install-modal";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-labelledby", "pwa-install-modal-title");
      modal.hidden = true;
      modal.innerHTML = `
        <div class="pwa-install-sheet">
          <div class="pwa-install-sheet__grip" aria-hidden="true"><span></span></div>
          <div class="pwa-install-sheet__head">
            <img src="/images/pwa-192x192.png" alt="SEA app icon" width="48" height="48">
            <div>
              <span class="pwa-install-sheet__eyebrow">MOBILE APP</span>
              <h2 id="pwa-install-modal-title">Install SEA on your phone</h2>
            </div>
            <button type="button" class="pwa-install-sheet__close" aria-label="Close install guide">×</button>
          </div>
          <p class="pwa-install-sheet__desc">Launch SEA full-screen from your home screen with offline marine charts and quick access to weather and vessel traffic.</p>
          <div class="pwa-install-steps" id="pwa-install-steps"></div>
          <div class="pwa-install-sheet__actions">
            <button type="button" class="pwa-install-sheet__dismiss">Got it</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeModal();
      });
      modal.querySelector(".pwa-install-sheet__close")?.addEventListener("click", closeModal);
      modal.querySelector(".pwa-install-sheet__dismiss")?.addEventListener("click", closeModal);
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !modal.hidden) closeModal();
      });
    }

    const steps = modal.querySelector("#pwa-install-steps");
    if (steps) {
      if (mode === "ios") {
        steps.innerHTML = `
          <div class="pwa-step"><span>1</span><p>Tap the <strong>Share</strong> icon in Safari's toolbar.</p></div>
          <div class="pwa-step"><span>2</span><p>Scroll down and tap <strong>Add to Home Screen</strong>.</p></div>
          <div class="pwa-step"><span>3</span><p>Tap <strong>Add</strong> to launch SEA as a standalone mobile app.</p></div>
        `;
      } else {
        steps.innerHTML = `
          <div class="pwa-step"><span>1</span><p>Open your browser menu (<strong>⋮</strong> in Chrome or Edge).</p></div>
          <div class="pwa-step"><span>2</span><p>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p></div>
          <div class="pwa-step"><span>3</span><p>Confirm to pin SEA to your phone's home screen.</p></div>
        `;
      }
    }

    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
  }

  async function handleInstallClick() {
    if (isStandalone) return;
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === "accepted") {
          deferredPrompt = null;
          getButtons().forEach((b) => { b.hidden = true; });
        }
      } catch (err) {
        console.warn("PWA install prompt failed:", err);
        openModal(isIOS ? "ios" : "guide");
      }
      return;
    }
    openModal(isIOS ? "ios" : "guide");
  }

  function setupOfflineIndicator() {
    let banner = document.getElementById("pwa-offline-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "pwa-offline-banner";
      banner.className = "pwa-offline-banner";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      banner.hidden = true;
      banner.innerHTML = '<i aria-hidden="true"></i><span>Offline Mode — Cached app data active</span>';
      document.body.appendChild(banner);
    }

    const update = () => {
      banner.hidden = navigator.onLine !== false;
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
  }

  function setupMobileDrawerSwipe() {
    const drawer = document.getElementById("detail-drawer");
    const closeBtn = document.getElementById("drawer-close");
    if (!drawer || !closeBtn) return;

    let startY = 0;
    let deltaY = 0;
    let dragging = false;

    const handle = drawer.querySelector(".drawer-grip") || drawer.querySelector(".drawer-header");
    if (!handle) return;

    handle.addEventListener("touchstart", (e) => {
      if (!drawer.classList.contains("is-open") || e.touches.length !== 1) return;
      startY = e.touches[0].clientY;
      deltaY = 0;
      dragging = true;
      drawer.style.transition = "none";
    }, { passive: true });

    handle.addEventListener("touchmove", (e) => {
      if (!dragging || e.touches.length !== 1) return;
      deltaY = Math.max(0, e.touches[0].clientY - startY);
      if (deltaY > 0) {
        drawer.style.transform = `translateY(${deltaY}px)`;
      }
    }, { passive: true });

    const finishSwipe = () => {
      if (!dragging) return;
      dragging = false;
      drawer.style.transition = "";
      drawer.style.transform = "";
      if (deltaY > 75) {
        closeBtn.click();
      }
      deltaY = 0;
    };

    handle.addEventListener("touchend", finishSwipe, { passive: true });
    handle.addEventListener("touchcancel", finishSwipe, { passive: true });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    syncButtons();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    getButtons().forEach((b) => { b.hidden = true; });
    closeModal();
  });

  function init() {
    getButtons().forEach((btn) => {
      if (btn.dataset.pwaBound === "true") return;
      btn.dataset.pwaBound = "true";
      btn.addEventListener("click", handleInstallClick);
    });
    syncButtons();
    setupOfflineIndicator();
    setupMobileDrawerSwipe();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  window.SEA_PWA = {
    get isStandalone() { return isStandalone; },
    get isIOS() { return isIOS; },
    get isInstallable() { return Boolean(deferredPrompt); },
    install: handleInstallClick
  };
})();
