"use client";

import { useRef, useState, type FormEvent } from "react";
import type { CommunityTopic } from "@/mobile/src/community-topics.mjs";

type Props = { lang: "ka" | "en"; topics: CommunityTopic[]; onChange: (topics: CommunityTopic[]) => void };
const blank = { id: "", ka: "", en: "" };
export default function AdminCommunityTopics({ lang, topics, onChange }: Props) {
  const t = (ka: string, en: string) => lang === "ka" ? ka : en;
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);

  async function save(method: "POST" | "PATCH", data: Record<string, string | boolean>, success: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/community-topics", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const result = await response.json() as { topics?: CommunityTopic[]; error?: string };
      if (!response.ok || !result.topics) throw Error(result.error);
      onChange(result.topics);
      setMessage(success);
      if (!("active" in data)) setDraft(blank);
    } catch { setError(t("თემის შენახვა ვერ მოხერხდა. გადაამოწმე სია და სცადე ხელახლა.", "Could not save the topic. Check the list and try again.")); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.ka.trim() || !draft.en.trim()) return;
    void save(draft.id ? "PATCH" : "POST", draft, t("თემა შენახულია.", "Topic saved."));
  }

  return <section className="workspace-card ops-stack" aria-labelledby="admin-topic-heading">
    <h2 id="admin-topic-heading">{t("პოსტების თემები", "Post topics")}</h2>
    <p>{t("წაშლილი თემა ახალი პოსტებისთვის გაქრება. უკვე გამოქვეყნებული პოსტები დარჩება.", "Removing a topic hides it from new posts. Existing posts are kept.")}</p>
    <form className="ops-stack" onSubmit={submit}>
      <label>{t("სახელი ქართულად", "Georgian name")}<input ref={input} required maxLength={60} value={draft.ka} disabled={busy} onChange={e => setDraft({ ...draft, ka: e.target.value })}/></label>
      <label>{t("სახელი ინგლისურად", "English name")}<input required maxLength={60} value={draft.en} disabled={busy} onChange={e => setDraft({ ...draft, en: e.target.value })}/></label>
      <div className="workspace-row"><button type="submit" disabled={busy}>{draft.id ? t("ცვლილების შენახვა", "Save changes") : t("თემის დამატება", "Add topic")}</button>
        {draft.id && <button type="button" disabled={busy} onClick={() => setDraft(blank)}>{t("გაუქმება", "Cancel")}</button>}
      </div>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <ul className="ops-stack">
      {topics.map(topic => <li key={topic.id} className="workspace-row">
        <strong>{lang === "ka" ? topic.label_ka : topic.label_en}</strong>
        {!topic.active && <small>{t("წაშლილია", "Removed")}</small>}
        <button type="button" disabled={busy} onClick={() => { setDraft({ id: topic.id, ka: topic.label_ka, en: topic.label_en }); input.current?.focus(); }}>{t("რედაქტირება", "Edit")}</button>
        <button type="button" disabled={busy} onClick={() => {
          if (topic.active && !window.confirm(t("წაიშალოს თემა ახალი პოსტებისთვის? ძველი პოსტები დარჩება.", "Remove this topic from new posts? Existing posts will be kept."))) return;
          void save("PATCH", { id: topic.id, active: !topic.active }, topic.active ? t("თემა წაიშალა.", "Topic removed.") : t("თემა აღდგენილია.", "Topic restored."));
        }}>{topic.active ? t("წაშლა", "Remove") : t("აღდგენა", "Restore")}</button>
      </li>)}
    </ul>
  </section>;
}
