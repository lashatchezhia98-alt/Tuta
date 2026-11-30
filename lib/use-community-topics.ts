"use client";

import { useEffect, useState } from "react";
import { communityTopicsPath, defaultCommunityTopics, type CommunityTopic } from "@/mobile/src/community-topics.mjs";

export function useCommunityTopics() {
  const [catalog, setCatalog] = useState(defaultCommunityTopics);
  useEffect(() => {
    const control = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch(communityTopicsPath, { cache: "no-store", signal: control.signal });
        const data = response.ok ? await response.json() as { topics: CommunityTopic[] } : null;
        if (data && !control.signal.aborted) setCatalog(data.topics);
      } catch { /* Keep the last known topic labels when offline. */ }
      finally { pending = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { control.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  return catalog;
}
