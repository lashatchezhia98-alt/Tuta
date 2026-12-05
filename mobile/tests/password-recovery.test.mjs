import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { activateRecovery, authCallback, MOBILE_AUTH_CALLBACK, recoveryAppUrl, recoveryError, recoveryLinkError, recoveryProof, recoveryRequestCopy } from "../src/password-recovery.mjs";

test("expired links are recognized in a browser query or fragment without a session", () => {
  assert.equal(recoveryLinkError("?error_code=otp_expired"), "expired");
  assert.equal(recoveryLinkError("", "#type=recovery&error_code=otp_expired"), "expired");
  assert.equal(recoveryLinkError("?error=access_denied", "#type=recovery"), "invalid");
  assert.equal(recoveryLinkError("?next=/app/dashboard", "#type=recovery&access_token=fixture"), null);
});

test("only a Tuta recovery callback with a full session is accepted", () => {
  const tokens = { access_token: "test-access", refresh_token: "test-refresh" };
  const params = new URLSearchParams({ ...tokens, type: "recovery" });
  assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}#${params}`), tokens);
  assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}/?${params}`), tokens);
  assert.equal(authCallback(`${MOBILE_AUTH_CALLBACK}-other#${params}`), null);
  assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}#access_token=a&refresh_token=b&type=signup`), { error: "invalid" });
  assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}#type=recovery&access_token=a`), { error: "invalid" });
  assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}?error_code=otp_expired#${params}`), { error: "expired" });
});

test("password recovery distinguishes network, expired link, weak password and rate limit", () => {
  assert.equal(recoveryError({ name: "AuthRetryableFetchError" }), "network");
  assert.equal(recoveryError({ code: "otp_expired" }), "expired");
  assert.equal(recoveryError({ code: "weak_password" }), "weak");
  assert.equal(recoveryError({ code: "same_password" }), "same");
  assert.equal(recoveryError({ status: 429 }), "rate");
});

test("the email landing page hands off only an unambiguous recovery proof to Tuta", () => {
  const token = "sha224-local-test-token-hash";
  const proof = { token_hash: token, type: "recovery" };
  assert.deepEqual(recoveryProof("", `#type=recovery&token_hash=${token}&app=1`), proof);
  assert.deepEqual(authCallback(recoveryAppUrl(proof)), proof);
  assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}/#type=recovery&token_hash=${token}`), proof);
  assert.equal(authCallback(`othertuta://auth-callback?type=recovery&token_hash=${token}`), null);
  for (const params of [
    `?type=invite&token_hash=${token}`, `?type=recovery&token_hash=${token}&access_token=extra`,
    `?type=recovery&token_hash=${token}#token_hash=different`, `?type=recovery&token_hash=${token}#type=signup`,
  ]) assert.deepEqual(authCallback(`${MOBILE_AUTH_CALLBACK}${params}`), { error: "invalid" });
});

test("reset requires a verified session and an expired proof must never reuse a previous login", async () => {
  const session = { user: { id: "fixture-user" }, access_token: "fixture" };
  const proof = { token_hash: "sha224-local-test-token-hash", type: "recovery" };
  assert.equal(await activateRecovery({ verifyOtp: async request => {
    assert.deepEqual(request, proof);
    return { data: { session }, error: null };
  } }, proof), session);
  await assert.rejects(activateRecovery({ verifyOtp: async () => ({ data: { session: null }, error: { code: "otp_expired" } }),
    getSession: () => assert.fail("must not reuse an ordinary session") }, proof), { code: "otp_expired" });
  await assert.rejects(activateRecovery({ setSession: async () => ({ data: { session: null }, error: null }) },
    { access_token: "fixture", refresh_token: "fixture" }), { code: "session_not_found" });
});

test("web and app continue the recovery session instead of signing out", () => {
  const web = readFileSync(new URL("../../app/inner-page.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const webReset = web.split("}else if(reset){")[1].split("}else{")[0];
  const appReset = app.split("} else if (isReset) {")[1].split('} else if (kind === "register")')[0];
  assert.match(webReset, /session\?\.user\.id!==recoveryUser/);
  assert.match(webReset, /updateUser\(\{password\}\)[\s\S]+finish\(\)/);
  assert.match(appReset, /updateUser\(\{ password \}\)[\s\S]+onRecovered\(\)/);
  assert.match(appReset, /session\?\.user\.id !== recoveryUserId/);
  assert.doesNotMatch(webReset + appReset, /signOut|signInWithPassword/);
  assert.match(app, /automaticallyAdjustKeyboardInsets/);
  assert.match(app, /marginBottom: keyboard.overlap/);
});

test("invalid native callbacks do not return silently to the send-link form", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const receive = app.split("const receive = (url: string | null)")[1].split("const save = async")[0];
  assert.match(receive, /Linking\.addEventListener[\s\S]+Linking\.getInitialURL/);
  assert.match(receive, /activateRecovery\(auth, callback\)[\s\S]+setAuthMode\("reset"\)/);
  assert.match(receive, /setAuthMode\("recovery-problem"\)/);
  assert.doesNotMatch(receive, /setAuthMode\("forgot"\)/);
  const template = readFileSync(new URL("../../supabase/templates/recovery.html", import.meta.url), "utf8");
  assert.match(template, /\.SiteURL.*\/reset-password#type=recovery&amp;token_hash=\{\{ \.TokenHash \}\}/);
  assert.doesNotMatch(template, /ConfirmationURL|access_token|refresh_token/);
});

test("native recovery confirms an accepted request without disclosing account existence", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const request = app.split("const { error } = await supabase.auth.resetPasswordForEmail(")[1].split("} else if (isReset)")[0];
  assert.match(request, /if \(error\) throw error;\s*Keyboard\.dismiss\(\);\s*setRecoveryRequested\(true\);/);
  assert.match(app, /isForgot && recoveryRequested \? \(/);
  assert.match(app, /setEmail\(value\); if \(isForgot\) \{ setRecoveryRequested\(false\)/);
  assert.match(recoveryRequestCopy.ka.details, /^თუ .* რეგისტრირებულია/);
  assert.match(recoveryRequestCopy.en.details, /^If this email is registered/);
  assert.match(recoveryRequestCopy.ka.title, /მოთხოვნა გაიგზავნა/);
});
