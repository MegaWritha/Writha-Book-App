import type { Href } from "expo-router";

type BackRouter = {
  canGoBack: () => boolean;
  back: () => void;
  replace: (href: Href) => void;
};

/** Go back when a history entry exists; otherwise return to a useful screen. */
export function safeBack(router: BackRouter, fallback: Href = "/(tabs)") {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace(fallback);
}
