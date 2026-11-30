"use client";
import { SiteCopyText, useSiteCopyText } from "@/components/site-copy-provider";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { loadCommentPage, mergeComments } from "@/mobile/src/comment-pages.mjs";
import { doctorPhotoUrl } from "@/mobile/src/doctor-photo.mjs";
import { canEditCommunityPost, communityAuthorInitials, communityVisibilityCopy, isOfficialCommunityPost } from "@/mobile/src/community.mjs";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import dynamic from "next/dynamic";
import Image from "next/image";
import { ImagePlus, X } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { useSiteFeatures, useSiteFeaturesStatus } from "@/lib/site-features";
import HeaderActions from "@/components/header-actions";
import BrandMark from "@/components/brand-mark";
import { useCommunityTopics } from "@/lib/use-community-topics";
import { selectableTopics, topicLabel } from "@/mobile/src/community-topics.mjs";

type Lang = "ka" | "en";
type Post = {
  id: string;
  public_author_id: string | null;
  is_anonymous: boolean;
  display_name: string;
  author_initials: string;
  topic: string;
  body: string;
  image_public_id: string | null;
  created_at: string;
};
type Comment = {
  id: string;
  post_id: string;
  public_author_id: string | null;
  is_anonymous: boolean;
  parent_comment_id: string | null;
  display_name: string;
  author_initials: string;
  is_post_author: boolean;
  body: string;
  created_at: string;
};
type Doctor = {
  user_id: string;
  first_name: string;
  last_name: string;
  photo_public_id: string | null;
};
const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || "";
const CommunityLibrary = dynamic(() => import("@/components/library"));
const validId = (value: string | null) => value && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value) ? value : null;
const words = (value: string) =>
  value.trim().split(/\s+/u).filter(Boolean).length;
const validPost = (value: string) =>
  value.trim().length > 0 && value.trim().length <= 2000 && words(value) <= 200;
const nameOf = (metadata: Record<string, unknown> | undefined) => {
  const value = String(metadata?.nickname || metadata?.first_name || "")
    .trim()
    .slice(0, 30);
  return value.length >= 2 ? value : "Member";
};
function PostPhoto({ id, token, alt }: { id: string; token: string; alt: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    fetch(`/api/community/photo?post=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: abort.signal,
    }).then(response => response.ok ? response.blob() : null).then(blob => {
      if (blob && !abort.signal.aborted) {
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      }
    }).catch(() => {});
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, token]);
  return src ? <Image unoptimized src={src} width={1200} height={900} alt={alt} className="mt-5 h-auto max-h-[520px] w-full rounded-2xl object-cover" /> : null;
}

export default function CommunityPage() {
  const features = useSiteFeatures();
  const featureStatus = useSiteFeaturesStatus();
  const [lang, setLang] = useState<Lang>("ka");
  const [communitySection, setCommunitySection] = useState<"posts" | "articles">("posts");
  const showArticles = features.library && communitySection === "articles";
  const commentPlaceholder = useSiteCopyText("feed.commentPlaceholder", lang);
  const replyPlaceholder = useSiteCopyText("feed.replyPlaceholder", lang);
  const t = useCallback(
    (ka: string, en: string) => (lang === "ka" ? ka : en),
    [lang],
  );
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const isMember = Boolean(session && !session.user.is_anonymous);
  const [posts, setPosts] = useState<Post[]>([]);
  const [focusedPost, setFocusedPost] = useState<string | null>(null);
  const [ownedPostIds, setOwnedPostIds] = useState<string[]>([]);
  const [doctors, setDoctors] = useState<Record<string, Doctor>>({});
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState(false);
  const [notice, setNotice] = useState("");
  const [compose, setCompose] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [selectedTopicFilter, setTopicFilter] = useState("");
  const catalog = useCommunityTopics();
  const filterTopics = selectableTopics(catalog, undefined).map(row => row.id);
  const topicFilter = filterTopics.includes(selectedTopicFilter) ? selectedTopicFilter : "";
  const composerTopics = selectableTopics(catalog, posts.find(post => post.id === editing)?.topic).map(row => row.id);
  const [showTopicFilter, setShowTopicFilter] = useState(false);
  const feedRequest = useRef(0);
  const [body, setBody] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoButton = useRef<HTMLButtonElement>(null);
  const [anonymousPost, setAnonymousPost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reportingPost, setReportingPost] = useState<string | null>(null);
  const [reportBusy, setReportBusy] = useState<string | null>(null);
  const [blockStatus, setBlockStatus] = useState("");
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  const [comments, setComments] = useState<Record<string, Comment[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [replyTo, setReplyTo] = useState<Record<string, string | null>>({});
  const [anonymousComments, setAnonymousComments] = useState<
    Record<string, boolean>
  >({});
  const [commentPages, setCommentPages] = useState<
    Record<
      string,
      {
        hasMore: boolean;
        before: Comment | null;
        parents: Comment[];
        busy: boolean;
      }
    >
  >({});
  const commentRequests = useRef<Record<string, number>>({});
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const commentEpoch = useRef(0);
  useEffect(() => {
    const epoch = commentEpoch;
    epoch.current++;
    return () => {
      epoch.current++;
    };
  }, [session?.user.id]);

  useEffect(() => {
    queueMicrotask(() =>
      setLang(localStorage.getItem("tuta-language") === "en" ? "en" : "ka"),
    );
    try {
      const supabase = getSupabaseBrowserClient();
      let observed = false,
        active = true,
        owner: string | null = null;
      const epoch = commentEpoch;
      const accept = (current: Session | null) => {
        if (!active) return;
        const nextOwner =
          current && !current.user.is_anonymous ? current.user.id : null;
        if (owner !== nextOwner || !nextOwner) {
          epoch.current++;
          owner = nextOwner;
          setPosts([]);
          setOwnedPostIds([]);
          setDoctors({});
          setComments({});
          setCommentPages({});
          setOpenComments({});
          setCompose(false);
          setDrafts({});
          setReplyTo({});
          setBody("");
          setPhoto(null);
          setNotice("");
          setEditing(null);
        }
        setSession(current);
        setAuthReady(true);
      };
      queueMicrotask(() => setClient(supabase));
      void supabase.auth
        .getSession()
        .then(({ data }) => {
          if (!observed) accept(data.session);
        })
        .catch(() => setAuthReady(true));
      const { data } = supabase.auth.onAuthStateChange((_event, current) => {
        observed = true;
        accept(current);
      });
      return () => {
        active = false;
        epoch.current++;
        data.subscription.unsubscribe();
      };
    } catch {
      queueMicrotask(() => {
        setNotice("Supabase is not configured.");
        setLoading(false);
        setAuthReady(true);
      });
    }
  }, []);

  const loadDoctors = useCallback(
    async (ids: (string | null)[]) => {
      if (!client || !isMember || !ids.length) return;
      const epoch = commentEpoch.current;
      const unique = [
        ...new Set(ids.filter((id): id is string => Boolean(id))),
      ];
      if (!unique.length) return;
      const { data, error } = await client
        .from("verified_doctors")
        .select("user_id,first_name,last_name,photo_public_id")
        .in("user_id", unique);
      if (epoch === commentEpoch.current && !error && data)
        setDoctors((current) => {
          const next = { ...current };
          unique.forEach((id) => {
            delete next[id];
          });
          (data as Doctor[]).forEach((doctor) => {
            next[doctor.user_id] = doctor;
          });
          return next;
        });
    },
    [client, isMember],
  );

  const loadPosts = useCallback(async () => {
    if (!client || !isMember) return;
    const epoch = commentEpoch.current;
    const request = ++feedRequest.current;
    const isCurrent = () => epoch === commentEpoch.current && request === feedRequest.current;
    setLoading(true);
    const target = validId(new URLSearchParams(window.location.search).get("post"));
    setFocusedPost(target);
    let query = client
      .from("community_posts")
      .select(
        "id,public_author_id,is_anonymous,display_name,author_initials,topic,body,image_public_id,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(50);
    if (target) query = query.eq("id", target);
    else if (topicFilter) query = query.eq("topic", topicFilter);
    const [{ data, error }, owned] = await Promise.all([
      query,
      client.from("community_post_owners").select("post_id"),
    ]);
    if (!isCurrent()) return;
    setOwnedPostIds(
      owned.error
        ? []
        : ((owned.data || []) as { post_id: string }[]).map(
            (row) => row.post_id,
          ),
    );
    if (error) {
      setFeedError(true);
      setPosts([]);
    } else {
      setFeedError(false);
      const list = data as Post[];
      setPosts(list);
      await loadDoctors(list.map((post) => post.public_author_id));
    }
    if (isCurrent()) setLoading(false);
  }, [client, isMember, loadDoctors, topicFilter]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPosts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPosts]);

  const loadComments = async (postId: string, older = false, focusId: string | null = null) => {
    if (!client || !isMember) return;
    const epoch = commentEpoch.current,
      turn = (commentRequests.current[postId] || 0) + 1;
    commentRequests.current[postId] = turn;
    setCommentPages((current) => ({
      ...current,
      [postId]: { ...current[postId], busy: true },
    }));
    try {
      const [page, focus] = await Promise.all([
        loadCommentPage(client, postId, older ? commentPages[postId]?.before : null),
        focusId ? client.from("community_comments")
          .select("id,post_id,public_author_id,is_anonymous,parent_comment_id,display_name,body,created_at,author_initials,is_post_author")
          .eq("post_id", postId).eq("id", focusId).maybeSingle() : null,
      ]);
      if (focus?.data) page.comments = mergeComments(page.comments, [focus.data]);
      if (
        epoch !== commentEpoch.current ||
        commentRequests.current[postId] !== turn
      )
        return;
      setComments((current) => ({
        ...current,
        [postId]: mergeComments(
          older ? current[postId] || [] : [],
          page.comments,
        ),
      }));
      setCommentPages((current) => ({
        ...current,
        [postId]: {
          ...page,
          parents: mergeComments(
            older ? current[postId]?.parents || [] : [],
            page.parents,
          ),
          busy: false,
        },
      }));
      await loadDoctors(
        [...page.comments, ...page.parents].map(
          (comment) => comment.public_author_id,
        ),
      );
    } catch {
      if (
        epoch === commentEpoch.current &&
        commentRequests.current[postId] === turn
      ) {
        setNotice(t("კომენტარები ვერ ჩაიტვირთა.", "Could not load comments."));
        setCommentPages((current) => ({
          ...current,
          [postId]: { ...current[postId], busy: false },
        }));
      }
    }
  };
  const openedTarget = useRef("");
  const openNotificationThread = useEffectEvent(() => {
    const params = new URLSearchParams(window.location.search);
    const target = validId(params.get("post"));
    const comment = validId(params.get("comment"));
    const key = `${session?.user.id}:${target}:${comment}`;
    if (!isMember || !target || !posts.some(post => post.id === target) || openedTarget.current === key) return;
    openedTarget.current = key;
    setOpenComments(current => ({ ...current, [target]: true }));
    void loadComments(target, false, comment);
  });
  useEffect(() => {
    openNotificationThread();
  }, [posts, session?.user.id]);

  const toggleComments = (id: string) => {
    if (!openComments[id]) void loadComments(id);
    setOpenComments((current) => ({ ...current, [id]: !current[id] }));
  };
  const addComment = async (post: Post) => {
    if (!client || !session) return;
    const postId = post.id;
    const text = (drafts[postId] || "").trim();
    if (!text || text.length > 1000) return;
    const anonymous =
      post.is_anonymous &&
      ownedPostIds.includes(postId) &&
      (anonymousComments[postId] ?? true);
    const { error } = await client.from("community_comments").insert({
      post_id: postId,
      parent_comment_id: replyTo[postId] || null,
      author_id: session.user.id,
      display_name: anonymous
        ? "Anonymous"
        : nameOf(session.user.user_metadata),
      is_anonymous: anonymous,
      body: text,
    });
    if (error)
      setNotice(
        t("კომენტარი ვერ გამოქვეყნდა.", "Could not publish the comment."),
      );
    else {
      setDrafts((current) => ({ ...current, [postId]: "" }));
      setReplyTo((current) => ({ ...current, [postId]: null }));
      await loadComments(postId);
    }
  };
  const blockMember = async (id: string) => {
    if (!session || !window.confirm(t("დაბლოკო ეს მომხმარებელი?", "Block this member?"))) return;
    const response = await fetch("/api/community/block", {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ postId: id }),
    }).catch(() => null);
    setBlockStatus(response?.ok
      ? t("მომხმარებელი დაიბლოკა.", "Member blocked.")
      : t("დაბლოკვა ვერ მოხერხდა.", "Could not block this member."));
    if (response?.ok) {
      setPosts([]);
      await loadPosts();
    }
  };

  const reportPost = async (
    post: Post,
    reason: "spam" | "abuse" | "privacy" | "medical_misinformation",
  ) => {
    if (!client || !session || !isMember) return;
    setReportBusy(post.id);
    const { error } = await client
      .from("community_reports")
      .insert({ post_id: post.id, reporter_id: session.user.id, reason });
    setReportBusy(null);
    setReportingPost(null);
    setNotice(
      error?.code === "23505"
        ? t("ამ პოსტზე საჩივარი უკვე გაგზავნილი გაქვს.", "You have already reported this post.")
        : error
          ? t(
              "საჩივარი ვერ გაიგზავნა. სცადე მოგვიანებით.",
              "Could not submit the report. Please try again.",
            )
          : t(
              "მადლობა — საჩივარი მოდერაციისთვის გაიგზავნა.",
              "Thank you — your report was sent for review.",
            ),
    );
  };
  const openNew = () => {
    setEditing(null);
    setBody("");
    setTopic("");
    setPhoto(null);
    setAnonymousPost(false);
    setCompose(true);
    setNotice("");
  };
  const edit = (post: Post) => {
    if (
      !ownedPostIds.includes(post.id) ||
      !canEditCommunityPost(post.created_at, true, now)
    ) {
      setNotice(t("პოსტის რედაქტირების 30-წუთიანი ვადა ამოიწურა.", "The 30-minute post editing window has expired."));
      return;
    }
    setEditing(post.id);
    setBody(post.body);
    setTopic(post.topic);
    setPhoto(null);
    setAnonymousPost(post.is_anonymous);
    setCompose(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const remove = async (post: Post) => {
    if (
      !client ||
      !session ||
      !ownedPostIds.includes(post.id) ||
      !window.confirm(
        t(
          "წაიშალოს პოსტი და მისი კომენტარები?",
          "Delete this post and its comments?",
        ),
      )
    )
      return;
    const { data, error } = await client
      .from("community_posts")
      .delete()
      .eq("id", post.id)
      .select("id")
      .maybeSingle();
    setNotice(
      error || !data
        ? t("პოსტი ვერ წაიშალა.", "Could not delete the post.")
        : t("პოსტი წაიშალა.", "Post deleted."),
    );
    if (data && !error) void loadPosts();
  };
  const save = async () => {
    if (
      !client ||
      !session ||
      !validPost(body) ||
      !composerTopics.includes(topic)
    )
      return;
    if (editing) {
      const original = posts.find((post) => post.id === editing);
      if (
        !original ||
        !ownedPostIds.includes(editing) ||
        !canEditCommunityPost(original.created_at, true, now)
      ) {
        setEditing(null);
        setCompose(false);
        setNotice(t("პოსტის რედაქტირების 30-წუთიანი ვადა ამოიწურა.", "The 30-minute post editing window has expired."));
        return;
      }
    }
    setBusy(true);
    setNotice("");
    try {
      if (editing) {
        const { data, error } = await client
          .from("community_posts")
          .update({ body: body.trim(), topic })
          .eq("id", editing)
          .select("id")
          .maybeSingle();
        if (error || !data) throw new Error("edit");
      } else {
        let image_public_id: string | null = null;
        if (photo) {
          if (
            !cloudName ||
            photo.size > 4 * 1024 * 1024 ||
            !["image/jpeg", "image/png", "image/webp"].includes(photo.type)
          )
            throw new Error("photo");
          const signed = await fetch("/api/community/cloudinary-signature", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ anonymous: anonymousPost, delivery: "authenticated" }),
          });
          if (!signed.ok) throw new Error("signature");
          const details = (await signed.json()) as {
            cloudName: string;
            apiKey: string;
            publicId: string;
            timestamp: number;
            signature: string;
            type: string;
          };
          if (
            details.cloudName !== cloudName || details.type !== "authenticated" ||
            !details.publicId.startsWith(
              `tuta-community/${anonymousPost ? "anon" : session.user.id}/`,
            )
          )
            throw new Error("signature");
          const upload = new FormData();
          upload.append("file", photo);
          upload.append("api_key", details.apiKey);
          upload.append("timestamp", String(details.timestamp));
          upload.append("public_id", details.publicId);
          upload.append("signature", details.signature);
          upload.append("type", "authenticated");
          const response = await fetch(
            `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
            { method: "POST", body: upload },
          );
          if (!response.ok) throw new Error("upload");
          const image = (await response.json()) as { public_id?: string };
          if (image.public_id !== details.publicId) throw new Error("upload");
          image_public_id = details.publicId;
        }
        const { error } = await client.from("community_posts").insert({
          author_id: session.user.id,
          display_name: anonymousPost
            ? "Anonymous"
            : nameOf(session.user.user_metadata),
          is_anonymous: anonymousPost,
          topic,
          body: body.trim(),
          image_public_id,
        });
        if (error) throw error;
      }
      setCompose(false);
      setEditing(null);
      setBody("");
      setTopic("");
      setPhoto(null);
      setNotice(t("პოსტი შენახულია.", "Post saved."));
      await loadPosts();
    } catch {
      setNotice(
        t(
          "პოსტი ვერ შეინახა. შეამოწმე მონაცემთა ბაზა ან ფოტოს სერვისი.",
          "Could not save the post. Check the database or photo service.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const date = (value: string) =>
    new Intl.DateTimeFormat(lang === "ka" ? "ka-GE" : "en-US", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(value));
  const author = (
    id: string | null,
    display: string,
    anonymous: boolean,
    initials = "?",
  ) =>
    anonymous
      ? t("ანონიმური", "Anonymous")
      : id && doctors[id]
        ? `${t("ექიმი", "Dr.")} ${doctors[id].first_name} ${doctors[id].last_name}`
        : communityAuthorInitials(initials, display);

  if (!features.community)
    return (
      <main className="community-page min-h-screen bg-[#F9F8FC] px-5 py-24 text-center text-[#1E1B2E]">
        <p>TUTA COMMUNITY</p>
        <h1 className="text-3xl font-semibold">
          {featureStatus === "loading"
            ? t("საზოგადოება იტვირთება…", "Loading community…")
            : featureStatus === "error"
              ? t("პარამეტრები ვერ ჩაიტვირთა", "Could not load settings")
              : t(
                  "საზოგადოება დროებით გამორთულია",
                  "Community is temporarily unavailable",
                )}
        </h1>
        <p className="mt-4">
          {lang === "ka" ? "სცადე მოგვიანებით." : "Please try again later."}
        </p>
        <Link
          className="mt-7 inline-flex min-h-11 items-center rounded-full bg-[#1E1B2E] px-6 text-white"
          href="/"
        >
          {lang === "ka" ? "მთავარზე დაბრუნება" : "Back to home"}
        </Link>
      </main>
    );
  return (
    <main className="community-page min-h-screen bg-[#F9F8FC] text-[#1E1B2E]">
      <header className="inner-header">
        <div className="inner-container inner-nav">
          <Link href="/" className="inner-logo">
            <BrandMark />
            <strong>{lang === "ka" ? "თუთა" : "TUTA"}</strong>
          </Link>
          <HeaderActions
            lang={lang}
            setLang={(next) => {
              setLang(next);
              localStorage.setItem("tuta-language", next);
              document.documentElement.lang = next;
            }}
          />
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-10 lg:grid-cols-[240px_minmax(0,1fr)]">
        <section className="community-mobile-heading" aria-labelledby="community-title">
          <p className="community-mobile-kicker">TUTA · COMMUNITY</p>
          <h1 id="community-title">{<SiteCopyText id="feed.title" lang={lang}/>}</h1>
          {!showArticles && <p className="community-mobile-intro"><SiteCopyText id="feed.intro" lang={lang}/></p>}
        </section>
        <aside className="h-fit rounded-3xl bg-[#E3D8F1] p-6">
          <p className="text-xs font-bold uppercase tracking-widest">TUTA COMMUNITY</p>
          <h1 className="mt-4 text-3xl font-semibold leading-tight"><SiteCopyText id="feed.title" lang={lang}/></h1>
          {!showArticles && <p className="mt-4 text-sm leading-6 text-[#625B6D]"><SiteCopyText id="feed.intro" lang={lang}/></p>}
          {isMember && !showArticles ? (
            <button type="button" onClick={openNew} className="mt-6 min-h-11 w-full rounded-full bg-[#1E1B2E] px-5 text-white">
              <SiteCopyText id="feed.write" lang={lang}/>
            </button>
          ) : null}
        </aside>
        <div className="min-w-0">
        {features.library && (
          <div role="group" aria-label={t("საზოგადოების სექციები", "Community sections")} className="mb-4 flex flex-wrap gap-2">
            {([['posts', 'პოსტები', 'Posts'], ['articles', 'სტატიები', 'Articles']] as const).map(([section, ka, en]) => (
              <button key={section} type="button" aria-pressed={section === (showArticles ? 'articles' : 'posts')}
                onClick={() => setCommunitySection(section)} className="min-h-11 rounded-full border border-[#E6E2EC] bg-white px-5 font-semibold aria-pressed:border-[#806D9F] aria-pressed:bg-[#E3D8F1]">
                {t(ka, en)}
              </button>
            ))}
          </div>
        )}
        {showArticles ? <CommunityLibrary lang={lang} embedded/> : null}
        <div hidden={showArticles}>
        <div className="community-mobile-heading mb-4">
          {isMember ? (
            <button type="button" onClick={openNew} className="community-mobile-composer">
              <span className="community-mobile-avatar" aria-hidden="true">{nameOf(session?.user.user_metadata || {})[0]?.toUpperCase() || "T"}</span>
              <span className="community-mobile-composer-copy">
                <strong>{t("რას გაუზიარებ სხვებს?", "What would you like to share?")}</strong>
                <small>{t("მაქს. 200 სიტყვა · 1 ფოტო · აირჩიე თემა", "Up to 200 words · 1 photo · choose a topic")}</small>
              </span>
            </button>
          ) : (
            <Link href="/login" className="community-mobile-composer">
              <span className="community-mobile-avatar" aria-hidden="true">↗</span>
              <span className="community-mobile-composer-copy">
                <strong>{t("შედი, რომ საზოგადოება ნახო", "Sign in to join the community")}</strong>
                <small>{t("პოსტები მხოლოდ წევრებისთვისაა", "Posts are available to members only")}</small>
              </span>
            </Link>
          )}
        </div>
        {!authReady ? (
          <section className="py-12 text-center">
            {t("იტვირთება…", "Loading…")}
          </section>
        ) : !isMember ? (
          <section className="min-w-0 rounded-3xl border border-[#E6E2EC] bg-white p-8 sm:p-12">
            <h2 className="text-2xl font-semibold">
              {<SiteCopyText id="feed.guestTitle" lang={lang}/>}
            </h2>
            <p className="mt-3 text-[#625B6D]">
              {<SiteCopyText id="feed.guestIntro" lang={lang}/>}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center rounded-full bg-[#1E1B2E] px-6 text-white"
              >
                {t("შესვლა", "Sign in")}
              </Link>
              <Link
                href="/register"
                className="inline-flex min-h-11 items-center rounded-full border border-[#1E1B2E] px-6"
              >
                {t("რეგისტრაცია", "Register")}
              </Link>
            </div>
          </section>
        ) : (
          <section className="min-w-0">
            {compose ? (
              <div className="mb-6 rounded-3xl border border-[#D8CBE8] bg-white p-5 shadow-sm">
                <h2 className="text-xl font-semibold">
                  {editing
                    ? <SiteCopyText id="feed.editPost" lang={lang}/>
                    : <SiteCopyText id="feed.newPost" lang={lang}/>}
                </h2>
                <p className="mt-2 text-sm text-[#6F687D]">
                  {<SiteCopyText id="feed.composerNote" lang={lang}/>}
                </p>
                {!editing ? (
                  <label className="mt-5 flex min-h-11 items-center gap-3 font-medium">
                    <input
                      type="checkbox"
                      checked={anonymousPost}
                      onChange={(event) =>
                        setAnonymousPost(event.target.checked)
                      }
                      className="h-5 w-5"
                    />
                    {<SiteCopyText id="feed.anonymous" lang={lang}/>}
                  </label>
                ) : (
                  <p className="mt-5 text-sm text-[#6F687D]">
                    {anonymousPost
                      ? t("ეს პოსტი ანონიმურია.", "This post is anonymous.")
                      : t(
                          "ეს პოსტი შენი სახელით გამოქვეყნდა.",
                          "This post uses your name.",
                        )}
                  </p>
                )}
                <p className="mt-3 text-sm text-[#6F687D]">
                  {communityVisibilityCopy.members[lang === "ka" ? 0 : 1]} {communityVisibilityCopy[anonymousPost ? "anonymous" : "named"][lang === "ka" ? 0 : 1]}
                </p>
                <fieldset className="mt-5">
                  <legend className="mb-2 font-semibold">
                    {<SiteCopyText id="feed.topic" lang={lang}/>}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {composerTopics.map((key) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={topic === key}
                        onClick={() => setTopic(key)}
                        className={`min-h-11 rounded-full border px-4 text-sm ${topic === key ? "bg-[#E3D8F1]" : "bg-white"}`}
                      >
                        {topicLabel(catalog, key, lang)}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label
                  className="mt-5 block font-semibold"
                  htmlFor="community-body"
                >
                  {<SiteCopyText id="feed.body" lang={lang}/>}
                </label>
                <textarea
                  id="community-body"
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  maxLength={2000}
                  rows={5}
                  className="mt-2 w-full rounded-2xl border border-[#DCD7E5] p-4 outline-none focus:border-[#806D9F]"
                />
                <p
                  className={`text-right text-sm ${words(body) > 200 ? "text-red-700" : "text-[#6F687D]"}`}
                >
                  {words(body)}/200 {t("სიტყვა", "words")}
                </p>
                {!editing ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-[#AD9BC8] bg-[#F6F1FB] p-3 sm:p-4">
                    <input
                      ref={photoInput}
                      type="file"
                      hidden
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(event) => {
                        const selected = event.currentTarget.files?.[0];
                        if (selected) setPhoto(selected);
                        // Allow selecting the same file again after removal.
                        event.currentTarget.value = "";
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        ref={photoButton}
                        disabled={busy}
                        aria-describedby="community-photo-help"
                        onClick={() => photoInput.current?.click()}
                        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#B9A6D1] bg-[#E9DFF5] px-4 font-semibold text-[#1E1B2E] hover:bg-[#DDCFEE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#74618F] disabled:opacity-50"
                      >
                        <ImagePlus size={20} aria-hidden="true"/>
                        {photo ? t("ფოტოს შეცვლა", "Replace photo") : t("ფოტოს დამატება", "Add photo")}
                      </button>
                      <p id="community-photo-help" className="text-sm text-[#62596F]">
                        <SiteCopyText id="feed.photo" lang={lang}/>
                      </p>
                    </div>
                    {photo && (
                      <div className="mt-3 flex items-center gap-2">
                        <p role="status" className="min-w-0 flex-1 break-all text-sm font-medium">
                          {t("არჩეული ფოტო:", "Selected photo:")} {photo.name}
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPhoto(null);
                            photoButton.current?.focus();
                          }}
                          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-[#CBBBD9] bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#74618F] disabled:opacity-50"
                        >
                          <X size={16} aria-hidden="true"/>
                          {t("ფოტოს მოხსნა", "Remove photo")}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-[#6F687D]">
                    {t(
                      "არსებული ფოტო უცვლელი დარჩება.",
                      "The existing photo stays unchanged.",
                    )}
                  </p>
                )}
                <div className="mt-5 flex gap-3">
                  <button
                    type="button"
                    disabled={busy || !composerTopics.includes(topic) || !validPost(body)}
                    onClick={() => void save()}
                    className="min-h-11 rounded-full bg-[#1E1B2E] px-6 text-white disabled:opacity-50"
                  >
                    {busy ? t("ინახება…", "Saving…") : <SiteCopyText id="feed.save" lang={lang}/>}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompose(false)}
                    className="min-h-11 rounded-full border px-5"
                  >
                    {<SiteCopyText id="feed.cancel" lang={lang}/>}
                  </button>
                </div>
              </div>
            ) : null}
            {notice ? (
              <p
                role="status"
                className="mb-5 rounded-2xl bg-[#FDF0CC] p-4 text-sm"
              >
                {notice}
              </p>
            ) : null}
            <div className="mb-3 flex flex-wrap justify-between gap-2">
              {!focusedPost && <button type="button"
                className="min-h-11 rounded-full border border-[#D8CBE7] bg-white px-4 font-semibold"
                aria-expanded={showTopicFilter}
                aria-controls="community-topic-filters"
                onClick={() => setShowTopicFilter(open => !open)}>
                {t("პოსტების თემები", "Post topics")}{topicFilter ? ` · ${topicLabel(catalog, topicFilter, lang)}` : ""} {showTopicFilter ? "▴" : "▾"}
              </button>}
              {focusedPost && <button type="button" className="min-h-11 px-2" onClick={() => {
                window.history.replaceState(null, "", "/community");
                void loadPosts();
              }}>{t("საზოგადოებაში დაბრუნება", "Back to community")}</button>}
              <button type="button" className="ml-auto min-h-11 px-2 font-semibold" disabled={loading} onClick={() => void loadPosts()}>
                {t("განახლება", "Refresh")}
              </button>
            </div>
            {!focusedPost && <div id="community-topic-filters" hidden={!showTopicFilter}>
              <div role="group" aria-label={t("პოსტების გაფილტვრა", "Filter posts")} className="mb-4 flex flex-wrap gap-2">
                {["", ...filterTopics].map(key => <button key={key} type="button"
                  aria-pressed={topicFilter === key}
                  onClick={() => {
                    if (key !== topicFilter) {
                      ++feedRequest.current;
                      setLoading(true);
                      setTopicFilter(key);
                    }
                  }}
                  className={`min-h-11 rounded-full border border-[#D8CBE7] px-4 text-sm ${topicFilter === key ? "bg-[#E3D8F1] font-bold" : "bg-white"}`}>
                  {key ? topicLabel(catalog, key, lang) : t("ყველა პოსტი", "All posts")}
                </button>)}
              </div>
            </div>}
            {loading ? (
              <p className="py-12 text-center">{t("იტვირთება…", "Loading…")}</p>
            ) : feedError ? (
              <div
                role="status"
                className="rounded-3xl border border-[#E9DDBB] bg-[#FDF0CC] p-8"
              >
                {t(
                  "ლენტი ახლა მიუწვდომელია. გთხოვ, მოგვიანებით სცადე.",
                  "The feed is unavailable right now. Please try again later.",
                )}
                <button
                  type="button"
                  onClick={() => void loadPosts()}
                  className="mt-4 block min-h-11 rounded-full bg-[#1E1B2E] px-5 text-white"
                >
                  {t("ხელახლა ცდა", "Try again")}
                </button>
              </div>
            ) : posts.length === 0 ? (
              <div className="rounded-3xl border bg-white p-8">
                {topicFilter && !focusedPost
                  ? t("ამ თემაზე პოსტები ჯერ არ არის.", "No posts in this topic yet.")
                  : <SiteCopyText id="feed.empty" lang={lang}/>}
              </div>
            ) : (
              <div className="space-y-5">
                {posts.map((post) => (
                  <article
                    key={post.id}
                    className="rounded-3xl border border-[#E6E2EC] bg-white p-5 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="mb-2 flex items-center gap-2">
                        {isOfficialCommunityPost(post) ? (
                          <span className="shrink-0"><BrandMark /></span>
                        ) : doctorPhotoUrl(
                          cloudName,
                          doctors[post.public_author_id || ""],
                          post.is_anonymous,
                        ) ? (
                          <img
                            src={
                              doctorPhotoUrl(
                                cloudName,
                                doctors[post.public_author_id || ""],
                                post.is_anonymous,
                              )!
                            }
                            alt=""
                            width={40}
                            height={40}
                            className="doctor-avatar"
                          />
                        ) : (
                          <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E3D8F1] text-sm font-bold text-[#1E1B2E]">
                            {post.is_anonymous ? "?" : post.author_initials || "?"}
                          </span>
                        )}
                        <div className="font-semibold">
                          {isOfficialCommunityPost(post) ? t("თუთა", "Tuta") : author(
                            post.public_author_id,
                            post.display_name,
                            post.is_anonymous,
                            post.author_initials,
                          )}
                          {isOfficialCommunityPost(post) ? (
                            <span className="community-page-verified-badge" role="img" aria-label={t("დადასტურებული გვერდი", "Verified page")}>
                              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                                <circle cx="8" cy="8" r="8" fill="#1877F2" />
                                <path d="m4.1 8.2 2.5 2.4 5.3-5.1" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
                              </svg>
                            </span>
                          ) : !post.is_anonymous &&
                          post.public_author_id &&
                          doctors[post.public_author_id] ? (
                            <span className="community-doctor-badge">
                              <span aria-hidden="true">✓</span> {communityVisibilityCopy.verified[lang === "ka" ? 0 : 1]}
                            </span>
                          ) : null}
                        </div>
                        </div>
                        <div className="mt-1 text-xs text-[#6F687D]">
                          {date(post.created_at)} ·{" "}
                          {topicLabel(catalog, post.topic, lang)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
                        {ownedPostIds.includes(post.id) ? (
                          <>
                            {canEditCommunityPost(post.created_at, true, now) ? <button
                              type="button"
                              onClick={() => edit(post)}
                              className="min-h-11 px-2"
                            >
                              {<SiteCopyText id="feed.edit" lang={lang}/>}
                            </button> : null}
                            <button
                              type="button"
                              onClick={() => void remove(post)}
                              className="min-h-11 px-2 text-red-700"
                            >
                              {<SiteCopyText id="feed.delete" lang={lang}/>}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setReportingPost((current) =>
                                current === post.id ? null : post.id,
                              )
                            }
                            className="min-h-11 px-2 text-[#5E4780]"
                          >
                            {<SiteCopyText id="feed.report" lang={lang}/>}
                          </button>
                        )}
                      </div>
                    </div>
                    {!post.is_anonymous && post.public_author_id && post.public_author_id !== session?.user.id ? (
                      <button type="button" className="min-h-11 text-sm text-[#5E4780]" onClick={() => void blockMember(post.id)}>
                        {t("ავტორის დაბლოკვა", "Block author")}
                      </button>
                    ) : null}
                    {blockStatus && posts[0]?.id === post.id ? <p role="status">{blockStatus}</p> : null}
                    {reportingPost === post.id ? (
                      <div className="mt-3 rounded-2xl bg-[#F9F8FC] p-3">
                        <p className="mb-2 text-sm font-semibold">
                          {t("მიზეზი აირჩიე", "Choose a reason")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {(
                            [
                              ["spam", "სპამი", "Spam"],
                              ["abuse", "შეურაცხმყოფელი შინაარსი", "Abuse"],
                              [
                                "privacy",
                                "პირადი ინფორმაციის გამჟღავნება",
                                "Privacy violation",
                              ],
                              [
                                "medical_misinformation",
                                "ჯანმრთელობის მცდარი ინფორმაცია",
                                "Medical misinformation",
                              ],
                            ] as const
                          ).map(([reason, ka, en]) => (
                            <button
                              key={reason}
                              type="button"
                              disabled={reportBusy === post.id}
                              onClick={() => void reportPost(post, reason)}
                              className="min-h-11 rounded-full border border-[#DCD7E5] bg-white px-3 text-xs disabled:opacity-50"
                            >
                              {t(ka, en)}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setReportingPost(null)}
                            className="min-h-11 px-3 text-xs underline"
                          >
                            {<SiteCopyText id="feed.cancel" lang={lang}/>}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <p className="mt-5 whitespace-pre-wrap break-words leading-7">
                      {post.body}
                    </p>
                    {post.image_public_id && session ? (
                      <PostPhoto id={post.id} token={session.access_token} alt={t("პოსტს დართული ფოტო", "Post attachment")} />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => toggleComments(post.id)}
                      className="mt-5 min-h-11 rounded-full bg-[#F9F8FC] px-4 text-sm font-semibold"
                    >
                      {openComments[post.id]
                        ? <SiteCopyText id="feed.hideComments" lang={lang}/>
                        : <SiteCopyText id="feed.comments" lang={lang}/>}
                    </button>
                    {openComments[post.id] ? (
                      <div className="mt-4 border-t pt-4">
                        {commentPages[post.id]?.busy && (
                          <p role="status">{t("იტვირთება…", "Loading…")}</p>
                        )}
                        {commentPages[post.id]?.hasMore && (
                          <button
                            type="button"
                            className="min-h-11 underline"
                            disabled={commentPages[post.id]?.busy}
                            onClick={() => void loadComments(post.id, true)}
                          >
                            {t(
                              "წინა კომენტარების ნახვა",
                              "Load older comments",
                            )}
                          </button>
                        )}
                        {(comments[post.id] || []).map((comment) => (
                          <div
                            key={comment.id}
                            className={`mb-4 rounded-2xl bg-[#F9F8FC] p-4 ${comment.parent_comment_id ? "ml-5 border-l-2 border-[#D8CBE8]" : ""}`}
                          >
                            <div className="mb-2 flex items-center gap-2">
                            {doctorPhotoUrl(
                              cloudName,
                              doctors[comment.public_author_id || ""],
                              comment.is_anonymous,
                            ) ? (
                              <img
                                src={
                                  doctorPhotoUrl(
                                    cloudName,
                                    doctors[comment.public_author_id || ""],
                                    comment.is_anonymous,
                                  )!
                                }
                                alt=""
                                width={40}
                                height={40}
                                className="doctor-avatar"
                              />
                            ) : (
                              <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E3D8F1] text-sm font-bold text-[#1E1B2E]">
                                {comment.is_anonymous ? "?" : comment.author_initials || "?"}
                              </span>
                            )}
                            {comment.parent_comment_id ? (
                              <p className="mb-1 text-xs text-[#6F687D]">
                                {t("პასუხი კომენტარზე", "Reply to")}{" "}
                                {author(
                                  [
                                    ...(comments[post.id] || []),
                                    ...(commentPages[post.id]?.parents || []),
                                  ].find(
                                    (item) =>
                                      item.id === comment.parent_comment_id,
                                  )?.public_author_id || null,
                                  [
                                    ...(comments[post.id] || []),
                                    ...(commentPages[post.id]?.parents || []),
                                  ].find(
                                    (item) =>
                                      item.id === comment.parent_comment_id,
                                  )?.display_name || "",
                                  Boolean(
                                    [
                                      ...(comments[post.id] || []),
                                      ...(commentPages[post.id]?.parents || []),
                                    ].find(
                                      (item) =>
                                        item.id === comment.parent_comment_id,
                                    )?.is_anonymous,
                                  ),
                                  [
                                    ...(comments[post.id] || []),
                                    ...(commentPages[post.id]?.parents || []),
                                  ].find(
                                    (item) =>
                                      item.id === comment.parent_comment_id,
                                  )?.author_initials || "?",
                                )}
                              </p>
                            ) : null}
                            <div className="font-semibold">
                              {author(
                                comment.public_author_id,
                                comment.display_name,
                                comment.is_anonymous,
                                comment.author_initials,
                              )}
                              {!comment.is_anonymous &&
                              comment.public_author_id &&
                              doctors[comment.public_author_id] ? (
                                <span className="community-doctor-badge">
                                  <span aria-hidden="true">✓</span> {communityVisibilityCopy.verified[lang === "ka" ? 0 : 1]}
                                </span>
                              ) : null}
                            </div>
                            </div>
                            {comment.is_post_author ? (
                              <span className="inline-flex rounded-full bg-[#FDF0CC] px-2.5 py-1 text-xs font-semibold text-[#1E1B2E]">
                                {t("პოსტის ავტორი", "Post author")}
                              </span>
                            ) : null}
                            <p className="mt-1 whitespace-pre-wrap break-words">
                              {comment.body}
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                setReplyTo((current) => ({
                                  ...current,
                                  [post.id]: comment.id,
                                }))
                              }
                              className="mt-2 min-h-11 text-sm font-semibold text-[#5E4780]"
                            >
                              {<SiteCopyText id="feed.reply" lang={lang}/>}
                            </button>
                          </div>
                        ))}
                        {replyTo[post.id] ? (
                          <div className="mb-2 flex items-center gap-3 text-sm">
                            <span>
                              {t("პასუხობ კომენტარს:", "Replying to:")}{" "}
                              {author(
                                (comments[post.id] || []).find(
                                  (item) => item.id === replyTo[post.id],
                                )?.public_author_id || null,
                                (comments[post.id] || []).find(
                                  (item) => item.id === replyTo[post.id],
                                )?.display_name || "",
                                Boolean(
                                  (comments[post.id] || []).find(
                                    (item) => item.id === replyTo[post.id],
                                  )?.is_anonymous,
                                ),
                                (comments[post.id] || []).find(
                                  (item) => item.id === replyTo[post.id],
                                )?.author_initials || "?",
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setReplyTo((current) => ({
                                  ...current,
                                  [post.id]: null,
                                }))
                              }
                              className="min-h-11 underline"
                            >
                              {<SiteCopyText id="feed.cancel" lang={lang}/>}
                            </button>
                          </div>
                        ) : null}
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            void addComment(post);
                          }}
                        >
                          <label
                            className="sr-only"
                            htmlFor={`comment-${post.id}`}
                          >
                            {<SiteCopyText id="feed.comment" lang={lang}/>}
                          </label>
                          <textarea
                            id={`comment-${post.id}`}
                            value={drafts[post.id] || ""}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [post.id]: event.target.value,
                              }))
                            }
                            maxLength={1000}
                            rows={2}
                            placeholder={
                              replyTo[post.id]
                                ? replyPlaceholder
                                : commentPlaceholder
                            }
                            className="w-full rounded-2xl border p-3"
                          />
                          {post.is_anonymous &&
                          ownedPostIds.includes(post.id) ? (
                            <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={anonymousComments[post.id] ?? true}
                                onChange={(event) =>
                                  setAnonymousComments((current) => ({
                                    ...current,
                                    [post.id]: event.target.checked,
                                  }))
                                }
                                className="h-5 w-5"
                              />
                              {<SiteCopyText id="feed.anonymousReply" lang={lang}/>}
                            </label>
                          ) : null}
                          <button
                            type="submit"
                            disabled={!drafts[post.id]?.trim()}
                            className="mt-2 min-h-11 rounded-full bg-[#1E1B2E] px-5 text-white disabled:opacity-50"
                          >
                            {replyTo[post.id]
                              ? <SiteCopyText id="feed.postReply" lang={lang}/>
                              : <SiteCopyText id="feed.postComment" lang={lang}/>}
                          </button>
                        </form>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
        </div>
        </div>
      </div>
    </main>
  );
}
