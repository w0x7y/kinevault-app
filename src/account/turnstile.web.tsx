import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useTheme } from "../theme/provider";
import { turnstileSiteKey } from "./turnstile-config";
import type { TurnstileProps } from "./turnstile";

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      theme: "light" | "dark";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi | null> | null = null;

function loadTurnstile(): Promise<TurnstileApi | null> {
  if (typeof window === "undefined" || typeof document === "undefined")
    return Promise.resolve(null);
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.turnstile ?? null);
    script.onerror = () => {
      scriptPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/** Renders Cloudflare Turnstile directly in the DOM on web and resets after each submit. */
export function TurnstileWidget({ action, resetKey, onToken }: TurnstileProps) {
  const siteKey = turnstileSiteKey();
  const { appearance } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    if (!siteKey) return;
    let active = true;
    onTokenRef.current(null);
    void loadTurnstile().then((api) => {
      if (!active || !api || !containerRef.current) return;
      if (widgetIdRef.current) {
        api.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
      widgetIdRef.current = api.render(containerRef.current, {
        sitekey: siteKey,
        action,
        theme: appearance === "dark" ? "dark" : "light",
        callback: (token) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(null),
        "error-callback": () => onTokenRef.current(null),
      });
    });
    return () => {
      active = false;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action, appearance]);

  useEffect(() => {
    if (!siteKey || resetKey === 0) return;
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
  }, [siteKey, resetKey]);

  if (!siteKey) return null;

  return (
    <View testID="turnstile-widget" style={{ alignItems: "center", minHeight: 68 }}>
      <div ref={containerRef} />
    </View>
  );
}
