import { useLayoutEffect, useRef } from "react";
import { mountAppearance } from "./appearance";
import "./appearance.css";

export function AppearanceControls() {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (host.current) return mountAppearance(host.current, "glass", "compaction-theme");
  }, []);
  return <span className="appearance-controls" ref={host} />;
}
