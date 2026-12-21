# Phase 2: parents sign in with an email code

**Before:** a parent typed their email and was in. Anyone who knew or guessed a
parent's email could see that family's children.

**After:** the parent types their email, gets a 6-digit code by email, and types the
code. Only someone who can open that inbox gets in. Parents need no password.

Nothing changes for parents until you flip the switch in step 5. The app update
can go live first.

---

## Step 1: Set up an email sender (about 20 minutes)

Supabase's built-in email only sends to the members of your Supabase team, a few
emails per hour. Parents would never get their codes, so Supabase needs a real
email service. **Resend** is free for up to 3,000 emails a month.

1. Create an account at **resend.com**.
2. **Domains → Add domain →** `iemsms.com`.
3. Resend shows a few DNS records (TXT and MX). Add them where `iemsms.com` is
   managed: at the company you bought the domain from, or **Netlify → Domains →
   iemsms.com → DNS records** if Netlify manages it. Wait until Resend shows
   **Verified**. This can take from a few minutes up to a few hours.
4. **API Keys → Create API key** with "Sending access". Copy it. You will paste it
   into Supabase in the next step. Don't share it with anyone, including in chat.

## Step 2: Connect it to Supabase

**Supabase → Authentication → Emails → SMTP Settings →** turn on
**Enable custom SMTP** and fill in:

| Field | Value |
|---|---|
| Sender email | `no-reply@iemsms.com` |
| Sender name | `IEM` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | the API key from step 1 |

Click **Save**.

## Step 3: Make the emails contain the code

**Supabase → Authentication → Emails → Templates.** Change **two** templates.
A parent's first sign-in uses "Confirm signup"; later sign-ins use "Magic Link".

**Magic Link**, subject `Your IEM sign-in code`, body:

```html
<h2>Your IEM sign-in code</h2>
<p>Enter this code on the IEM parent sign-in page:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
<p>The code works once and expires soon. If you did not ask for it, ignore this email.</p>
```

**Confirm signup**, subject `Your IEM sign-in code`: use the same body.

`{{ .Token }}` must be typed exactly like that. Supabase swaps it for the code.

## Step 4: Limits

- **Authentication → Rate Limits →** "Rate limit for sending emails": set it to
  about **100 per hour** (more than the number of parents likely to sign in within
  one hour).
- **Authentication → Sign In / Providers → Email:** leave "Email OTP Expiration"
  at 3600 seconds or lower. The app accepts codes of 6 to 10 digits, so any
  "Email OTP Length" works.

## Step 5: Turn it on (preview first, then the live site)

1. **Supabase → SQL Editor:** run `docs/security/phase2_parent_code.sql`.
   The result `should_be_false` must be `false`.
2. **Netlify → Site configuration → Environment variables → Add a variable**
   - Key: `VITE_PARENT_EMAIL_CODE`
   - Choose **"Different value for each deploy context"**:
     **Deploy Previews = `true`**, **Production = `false`** (for now).
3. Netlify only reads the variable when it builds the site. Open the pull request
   and push any change, or in Netlify use **Deploys → Trigger deploy** for the
   preview, so a fresh preview is built.
4. On the deploy preview, sign in as a parent with an inbox you can open:
   - leave the password empty and press **Login**;
   - an email with a code arrives within a minute (check spam);
   - type the code and press **Verify code**. The parent dashboard opens.
   - Try a wrong code. It should say the code is wrong.
5. When that works, change **Production** to `true` and redeploy the live site
   (**Deploys → Trigger deploy → Deploy site**).

Parents who were already signed in will be asked to sign in once more, with a code.

## Turning it off again

Set `VITE_PARENT_EMAIL_CODE` to `false` (or delete it) and redeploy. Parents go
back to signing in with their email only. No database change is needed.

## What this does not do yet (Phase 3)

The code proves who the parent is. The children's data itself is still readable
by anyone who knows how to ask the database directly. Phase 3 locks the tables, so
a parent can read only their own children's records.
