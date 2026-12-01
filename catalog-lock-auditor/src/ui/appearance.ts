const backgrounds = [
  ["glass", "通透毛玻璃"],
  ["neutral", "中性平面"],
  ["paper", "暖色纸感"],
  ["blueprint", "蓝晒图纸"],
] as const;

export type Background = typeof backgrounds[number][0];
type Scheme = "light" | "dark";

export function mountAppearance(host: HTMLElement, defaultBackground: Background, schemeKey: string): () => void {
  const root = document.documentElement;
  const system = window.matchMedia?.("(prefers-color-scheme: dark)");
  const backgroundKey = schemeKey + "-background";

  function load(key: string): string | null {
    try { return window.localStorage.getItem(key); }
    catch { return null; }
  }

  function save(key: string, value: string): void {
    try { window.localStorage.setItem(key, value); }
    catch { /* The control still works when browser storage is unavailable. */ }
  }

  const storedBackground = load(backgroundKey);
  const storedScheme = load(schemeKey);
  let background = backgrounds.find(([value]) => value === storedBackground)?.[0] ?? defaultBackground;
  let scheme: Scheme | undefined = storedScheme === "light" || storedScheme === "dark" ? storedScheme : undefined;
  const select = document.createElement("select");
  select.setAttribute("aria-label", "背景主题");
  for (const [value, label] of backgrounds) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
  }

  const toggle = document.createElement("button");
  toggle.type = "button";
  host.append(select, toggle);

  function apply(): void {
    const dark = (scheme ?? (system?.matches ? "dark" : "light")) === "dark";
    root.dataset.background = background;
    root.dataset.theme = dark ? "dark" : "light";
    select.value = background;
    toggle.textContent = dark ? "浅色" : "深色";
    toggle.setAttribute("aria-label", dark ? "切换浅色" : "切换深色");
  }

  select.addEventListener("change", () => {
    background = backgrounds.find(([value]) => value === select.value)?.[0] ?? defaultBackground;
    save(backgroundKey, background);
    apply();
  });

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
    select.remove();
    toggle.remove();
  };
}
