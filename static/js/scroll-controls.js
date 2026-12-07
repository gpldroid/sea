(() => {
  "use strict";

  const controls = document.querySelector(".scroll-controls");
  if (!controls) return;

  const topButton = controls.querySelector('[data-scroll="top"]');
  const bottomButton = controls.querySelector('[data-scroll="bottom"]');
  if (!topButton || !bottomButton) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;

  function updateControls() {
    frame = 0;
    const root = document.documentElement;
    const scrollTop = window.scrollY || root.scrollTop || 0;
    const maxScroll = Math.max(0, root.scrollHeight - window.innerHeight);
    const hasOverflow = maxScroll > 160;
    const nearBottom = maxScroll - scrollTop < 120;

    topButton.hidden = !hasOverflow || scrollTop < 240;
    bottomButton.hidden = !hasOverflow || nearBottom;
  }

  function scheduleUpdate() {
    if (frame) return;
    frame = window.requestAnimationFrame(updateControls);
  }

  function scrollToPosition(position) {
    window.scrollTo({
      top: position,
      behavior: reducedMotion.matches ? "auto" : "smooth"
    });
  }

  topButton.addEventListener("click", () => scrollToPosition(0));
  bottomButton.addEventListener("click", () => {
    scrollToPosition(Math.max(0, document.documentElement.scrollHeight - window.innerHeight));
  });

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate, { passive: true });
  window.addEventListener("load", scheduleUpdate, { once: true });
  scheduleUpdate();
})();
