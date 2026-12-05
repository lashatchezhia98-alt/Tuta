export const MOBILE_AUTH_CALLBACK = "com.tutahealth.app://auth-callback";
export const WEB_PASSWORD_RECOVERY = "https://tutahealth.ge/forgot-password";

/** @typedef {{token_hash: string, type: "recovery"}} RecoveryProof */
/** @typedef {{access_token: string, refresh_token: string}} LegacyRecoverySession */
/** @typedef {{error: "expired" | "invalid"} | RecoveryProof | LegacyRecoverySession} RecoveryCallback */

/** @returns {RecoveryProof | null} */
export function recoveryProof(search = "", hash = "") {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const values = key => [...query.getAll(key), ...fragment.getAll(key)];
  const tokens = values("token_hash");
  const types = values("type");
  if (tokens.length !== 1 || types.length !== 1 || types[0] !== "recovery" ||
      !/^[A-Za-z0-9_-]{16,256}$/.test(tokens[0]) || recoveryLinkError(search, hash) ||
      ["access_token", "refresh_token", "code"].some(key => values(key).length)) return null;
  return { token_hash: tokens[0], type: "recovery" };
}

/** @param {RecoveryProof} proof */
export function recoveryAppUrl(proof) {
  return `${MOBILE_AUTH_CALLBACK}?type=recovery&token_hash=${encodeURIComponent(proof.token_hash)}`;
}

/** @param {import("@supabase/supabase-js").SupabaseClient["auth"]} auth
 * @param {RecoveryProof | LegacyRecoverySession} proof
 */
export async function activateRecovery(auth, proof) {
  const { data, error } = "token_hash" in proof ? await auth.verifyOtp(proof) : await auth.setSession(proof);
  if (error) throw error;
  if (!data.session?.user?.id || data.session.user.is_anonymous) {
    throw Object.assign(new Error("Missing recovery session"), { code: "session_not_found" });
  }
  return data.session;
}

// Supabase returns success even for unregistered addresses. A successful
// request is not proof that the account exists or the inbox received an email.
export const recoveryRequestCopy = {
  ka: {
    title: "აღდგენის მოთხოვნა გაიგზავნა",
    details: "თუ ეს ელფოსტა თუთაზე რეგისტრირებულია, აღდგენის ბმული გამოგზავნილია. თუ წერილი არ ჩანს, შეამოწმე სპამიც.",
    resend: "ბმულის ხელახლა გაგზავნა",
  },
  en: {
    title: "Recovery request sent",
    details: "If this email is registered with Tuta, we’ve sent a recovery link. If you don’t see the email, check spam too.",
    resend: "Resend recovery link",
  },
};

/** @returns {"expired" | "invalid" | null} */
export function recoveryLinkError(search = "", hash = "") {
  const params = [new URLSearchParams(search), new URLSearchParams(hash.replace(/^#/, ""))];
  if (params.some((entry) => entry.get("error_code") === "otp_expired")) return "expired";
  return params.some((entry) => ["error", "error_code", "error_description"].some((key) => entry.has(key)))
    ? "invalid" : null;
}

/** @param {string | null} url
 * @returns {RecoveryCallback | null}
 */
export function authCallback(url) {
  if (!url || ![MOBILE_AUTH_CALLBACK, MOBILE_AUTH_CALLBACK + "/"].some(
    (base) => url === base || url.startsWith(base + "?") || url.startsWith(base + "#"),
  )) return null;
  const [base, hash] = url.split("#");
  const search = base.split("?")[1] ?? "";
  const error = recoveryLinkError(search, hash);
  if (error) return { error };
  const proof = recoveryProof(search, hash);
  if (proof) return proof;
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash ?? "");
  if (query.has("token_hash") || fragment.has("token_hash")) return { error: "invalid" };
  const read = (key) => {
    const values = [...query.getAll(key), ...fragment.getAll(key)];
    return values.length === 1 ? values[0] : null;
  };
  const access_token = read("access_token"), refresh_token = read("refresh_token");
  if (!access_token || !refresh_token || !["recovery", "invite"].includes(read("type"))) {
    return { error: "invalid" };
  }
  return { access_token, refresh_token };
}

export function recoveryError(error) {
  if (error?.status === 429 || ["over_email_send_rate_limit", "over_request_rate_limit"].includes(error?.code)) return "rate";
  if (error?.code === "same_password") return "same";
  if (error?.code === "weak_password") return "weak";
  if (["otp_expired", "session_not_found", "refresh_token_not_found", "refresh_token_already_used"].includes(error?.code)) return "expired";
  if (error?.name === "AuthRetryableFetchError" || error?.name === "TypeError") return "network";
  return "invalid";
}
