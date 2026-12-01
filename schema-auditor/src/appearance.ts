export function trackScrolling(): () => void {
  const root = document.documentElement;
  const timers = new Map<Element, number>();
  function showScrollbar(event: Event): void {
    const area = event.target instanceof Element ? event.target : root;
    window.clearTimeout(timers.get(area));
    area.classList.add("is-scrolling");
    timers.set(area, window.setTimeout(() => {
      area.classList.remove("is-scrolling");
      timers.delete(area);
    }, 3000));
  }

  document.addEventListener("scroll", showScrollbar, { capture: true, passive: true });

  return () => {
    document.removeEventListener("scroll", showScrollbar, true);
    for (const [area, timer] of timers) {
      window.clearTimeout(timer);
      area.classList.remove("is-scrolling");
    }
  };
}
