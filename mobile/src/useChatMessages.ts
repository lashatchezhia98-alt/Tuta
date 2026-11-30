import { useCallback, useEffect, useRef, useState } from "react";
import { pruneChatPage } from "./chat-retention.mjs";
export type ChatMessage = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
  delivered_at?: string | null;
  read_at?: string | null;
};
export type ChatResponse = { messages: ChatMessage[]; serverNow: string; typing?: boolean };
export type ConfirmReceipts = (ids: string[], visible: boolean) => Promise<unknown>;
type Page = ChatResponse & { receivedAt: number; scope: string };
// Memory only: no localStorage, AsyncStorage, export, or offline chat archive.
export function useChatMessages(
  scope: string,
  load: (signal: AbortSignal) => Promise<ChatResponse>,
) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const requestPage = useCallback(async (replace = false) => {
    if (!scope || (request.current && !replace)) return;
    const previous = request.current;
    const controller = new AbortController();
    request.current = controller;
    previous?.abort();
    setLoading(true);
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await load(controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setPage(
        pruneChatPage(
          { ...response, receivedAt: performance.now(), scope },
          performance.now(),
        ),
      );
      setError("");
    } catch (e) {
      if (request.current === controller)
        setError(e instanceof Error ? e.message : "Connection unavailable");
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [scope, load]);
  // After sending, fetch again even if an older snapshot is still in flight.
  const refresh = useCallback(() => requestPage(true), [requestPage]);
  useEffect(() => {
    const activeRequest = request;
    const initial = setTimeout(() => {
      setPage(null);
      setError("");
      if (scope) void requestPage();
      else setLoading(false);
    }, 0);
    if (!scope) return () => clearTimeout(initial);
    const expiry = setInterval(
      () => setPage((current) => pruneChatPage(current, performance.now())),
      1000,
    );
    const poll = setInterval(() => void requestPage(), 2500);
    return () => {
      const pending = activeRequest.current;
      activeRequest.current = null;
      pending?.abort();
      clearTimeout(initial);
      clearInterval(expiry);
      clearInterval(poll);
    };
  }, [requestPage, scope]);
  const current: Page | null = page?.scope === scope ? page : null;
  return {
    data: current,
    messages: current?.messages || [],
    error,
    loading,
    refresh,
  };
}

export function useChatReceipts(scope: string, userId: string | undefined, messages: ChatMessage[], visible: boolean, confirm: ConfirmReceipts) {
  const sent = useRef("");
  const pending = useRef("");
  useEffect(() => {
    if (!scope || !userId) return;
    const ids = messages.filter(message => message.sender_id !== userId && !(visible ? message.read_at : message.delivered_at)).map(message => message.id);
    if (!ids.length) { sent.current = ""; return; }
    const key = JSON.stringify([scope, userId, visible, ids]);
    if (key === sent.current || key === pending.current) return;
    pending.current = key;
    void confirm(ids, visible).then(() => {
      if (pending.current === key) sent.current = key;
    }).catch(() => {
      // Retry on the next successful poll; don't invent a receipt on failure.
    }).finally(() => { if (pending.current === key) pending.current = ""; });
  }, [scope, userId, messages, visible, confirm]);
}
