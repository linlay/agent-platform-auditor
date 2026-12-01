type Scheme = "light" | "dark";

export function mountAppearance(host: HTMLElement, schemeKey: string): () => void {
  const root = document.documentElement;
  const system = window.matchMedia?.("(prefers-color-scheme: dark)");

  function load(key: string): string | null {
    try { return window.localStorage.getItem(key); }
    catch { return null; }
  }

  function save(key: string, value: string): void {
    try { window.localStorage.setItem(key, value); }
    catch { /* The control still works when browser storage is unavailable. */ }
  }

  const storedScheme = load(schemeKey);
  let scheme: Scheme | undefined = storedScheme === "light" || storedScheme === "dark" ? storedScheme : undefined;
  const toggle = document.createElement("button");
  toggle.type = "button";
  host.append(toggle);

  function apply(): void {
    const dark = (scheme ?? (system?.matches ? "dark" : "light")) === "dark";
    root.dataset.theme = dark ? "dark" : "light";
    toggle.textContent = dark ? "浅色" : "深色";
    toggle.setAttribute("aria-label", dark ? "切换浅色" : "切换深色");
  }

  toggle.addEventListener("click", () => {
    scheme = root.dataset.theme === "dark" ? "light" : "dark";
    save(schemeKey, scheme);
    apply();
  });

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

  system?.addEventListener("change", apply);
  document.addEventListener("scroll", showScrollbar, { capture: true, passive: true });
  apply();

  return () => {
    system?.removeEventListener("change", apply);
    document.removeEventListener("scroll", showScrollbar, true);
    for (const [area, timer] of timers) {
      window.clearTimeout(timer);
      area.classList.remove("is-scrolling");
    }
    toggle.remove();
  };
}
