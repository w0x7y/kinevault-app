import { useMemo } from "react";
import { View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useTheme } from "../theme/provider";
import { turnstileOrigin, turnstileSiteKey } from "./turnstile-config";

export type TurnstileAction = "signup" | "login" | "reset-lookup" | "reset-password";

export type TurnstileProps = {
  action: TurnstileAction;
  resetKey: number;
  onToken: (token: string | null) => void;
};

/** Renders Cloudflare Turnstile inside a compact WebView on iOS and Android. */
export function TurnstileWidget({ action, resetKey, onToken }: TurnstileProps) {
  const siteKey = turnstileSiteKey();
  const { appearance } = useTheme();
  const origin = turnstileOrigin();

  const html = useMemo(() => {
    if (!siteKey) return "";
    const theme = appearance === "dark" ? "dark" : "light";
    const safeKey = JSON.stringify(siteKey);
    const safeAction = JSON.stringify(action);
    return `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;padding:0;background:transparent;display:flex;justify-content:center;align-items:center;min-height:70px;overflow:hidden;}</style>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>
</head>
<body>
<div id="ts"></div>
<script>
function send(payload){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify(payload));}
function mount(){
  if(!window.turnstile){setTimeout(mount,100);return;}
  window.turnstile.render("#ts",{
    sitekey:${safeKey},
    action:${safeAction},
    theme:"${theme}",
    callback:function(token){send({type:"token",token:token});},
    "expired-callback":function(){send({type:"token",token:null});},
    "error-callback":function(){send({type:"token",token:null});}
  });
}
mount();
</script>
</body>
</html>`;
  }, [siteKey, action, appearance]);

  if (!siteKey) return null;

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const data = JSON.parse(event.nativeEvent.data) as { type?: string; token?: unknown };
      if (data.type === "token") onToken(typeof data.token === "string" ? data.token : null);
    } catch {
      onToken(null);
    }
  }

  return (
    <View testID="turnstile-widget" style={{ height: 74, width: "100%", overflow: "hidden" }}>
      <WebView
        key={`${action}-${appearance}-${resetKey}`}
        originWhitelist={["https://*"]}
        source={{ html, baseUrl: origin }}
        onMessage={handleMessage}
        javaScriptEnabled
        scrollEnabled={false}
        style={{ backgroundColor: "transparent" }}
      />
    </View>
  );
}
