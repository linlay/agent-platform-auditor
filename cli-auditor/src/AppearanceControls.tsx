import { useLayoutEffect, useRef } from "react";
import { mountAppearance } from "./appearance";
import "./appearance.css";

export function AppearanceControls() {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (host.current) return mountAppearance(host.current, "cli-auditor-theme");
  }, []);
  return <span className="appearance-controls" ref={host} />;
}
