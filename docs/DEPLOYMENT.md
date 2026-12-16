# Deploying Qrono to Cloudflare

Qrono deploys itself from GitHub. **Each release** (merging a "Release Qrono x.y.z" pull request,
see [RELEASES.md](RELEASES.md)) runs the checks, applies database changes, and deploys the API and
the web app to your Cloudflare account. You can also run it by hand from the **Actions** tab, under
**Deploy → Run workflow**.

```
checks → database migrations → API Worker (qrono-api) → web Worker (qrono-web) → health check
```

The first time, you need to do the four steps below (about 10 minutes). Nothing else is needed:
the database is created automatically on the first deploy.

---

## One-time setup

### 1. Choose your workers.dev subdomain

In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages**. If it asks
you to pick a `workers.dev` subdomain, choose one (for example your company name). Qrono will
then live at `https://qrono-web.<your-subdomain>.workers.dev` until you add your own domain.

### 2. Copy your Account ID

It's shown on the right-hand side of the **Workers & Pages** overview page (and in the URL
after `dash.cloudflare.com/`).

### 3. Create an API token for GitHub

1. Go to **My Profile → API Tokens → Create Token**.
2. Next to **Edit Cloudflare Workers**, choose **Use template**.
3. Under **Permissions**, make sure these are all there, and **add D1** (the template leaves it out):
   | Scope | Item | Access |
   |---|---|---|
   | Account | Workers Scripts | Edit |
   | Account | **D1** | **Edit** |
   | Account | Account Settings | Read |
4. Under **Account Resources**, pick your account.
5. **Continue to summary → Create Token**, and copy the token. It's only shown once.

### 4. Add the secrets to GitHub

In the repository on GitHub: **Settings → Secrets and variables → Actions → New repository secret**.

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | The token from step 3 |
| `CLOUDFLARE_ACCOUNT_ID` | The Account ID from step 2 |

Then go to **Actions → Deploy → Run workflow**. When it finishes, the run's summary shows Qrono's
address.

---

## Until email is set up

Out of the box, Qrono runs with `EMAIL_MODE=log`: emails (sign-up confirmation, password reset,
invitations, event emails) are **written to the logs instead of being sent**. To try Qrono yourself
before email is set up:

1. Sign up on the site.
2. In Cloudflare, open **Workers & Pages → qrono-api → Logs**, find the email, and open the link
   in it.

This is fine for trying it out, but **turn on email before inviting real users**.

## Turning on email

Email goes out through **Cloudflare Email Service**, which needs:

1. The **Workers Paid** plan on your Cloudflare account.
2. **A domain on Cloudflare** (for example `qrono.app`), onboarded as a **sending domain** under
   **Email Service** in the dashboard.

Then, in GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**:

| Variable | Value |
|---|---|
| `EMAIL_MODE` | `send` |
| `MAIL_FROM` | e.g. `Qrono <no-reply@qrono.app>` (must be on the sending domain) |

Run the **Deploy** workflow again.

## Turning on payments (Paystack)

Qrono takes payments through **Paystack** (PRD §11), in its own **Qrono** business on your Paystack
login (the business switcher at the top left of the dashboard keeps it apart from any other
product). Until the secret key below is added, the Billing page shows plans and trials but says
payments are being switched on. Everything is done in a browser.

1. In the [Paystack dashboard](https://dashboard.paystack.com), switch to the **Qrono** business and
   make sure you're in **Live** mode (the business must be activated for live payments).
2. **Settings → API Keys & Webhooks** (also shown as **Developers → API configuration**):
   - Copy the **Live Secret Key** (`sk_live_…`).
   - **Live Webhook URL**: `https://app.qrono.co.uk/api/billing/paystack/webhook`, then **Save**.
   - **Webhook signing secret**: generate one for Live and copy it (`whsec_…`).
3. In GitHub: **Settings → Secrets and variables → Actions → New repository secret**, add:

   | Name | Value |
   |---|---|
   | `PAYSTACK_SECRET_KEY` | The live secret key from step 2 |
   | `PAYSTACK_WEBHOOK_SECRET` | The live webhook signing secret from step 2 |

4. Run the **Deploy** workflow again (or merge to `main`). It also removes the old Flutterwave keys
   from the API; you can then delete `FLW_SECRET_KEY` and `FLW_WEBHOOK_HASH` from GitHub.

To check it works, open **Billing** in Qrono as a team Admin: the "being switched on" note is gone
and the plan buttons are active. Every webhook Paystack sends is kept in the `payment_events`
table (with `provider = 'paystack'`), with what Qrono did about it.

Webhooks are accepted when they carry a good `Paystack-Signature` (made with the signing secret) or
the older `X-Paystack-Signature` (made with the secret key), which Paystack still sends while
accounts move over. Every payment is checked with Paystack's verify endpoint before anything is
given, whatever the webhook says.

Qrono creates its Paystack **plans** (Starter and Standard, monthly and yearly) itself the first
time someone pays by card, so there's nothing to set up for those. Prices live in the `plans` table
in the database. Card renewals arrive as `charge.success` webhooks with Paystack's own reference;
Qrono matches them to the team by the payer's email and the amount.

## The staff Console (console.qrono.co.uk)

The Console (PRD §13) is Qrono's internal back office. It deploys with everything else, as the
`qrono-console` Worker, and attaches itself to **console.qrono.co.uk** (no other DNS record may be
on `console`). It has no workers.dev address.

**For now, staff sign in with email and password only** (decided 14 December 2026). Cloudflare
Access and two-step sign-in are built but switched off. Wrong passwords still pause sign-in,
sessions end after 12 hours or 30 minutes without use, and everything is in the **Audit log**.

**Reminder:** turn both back on by **14 March 2027**, or as soon as **5 staff** can sign in,
whichever comes first. The Console's Home shows this to Owners, and from then the product owner
(`PRODUCT_OWNER_EMAIL`) gets a reminder email once a week until both are on.

**First sign-in (the Owner, dolapo@qrono.co.uk):** open https://console.qrono.co.uk, choose
**Forgot password, or first time here?**, use the emailed link to choose a password (at least 12
characters), then sign in.

**Adding staff:** an Owner opens **Staff → Add staff**, enters their name, @qrono.co.uk email and
roles. They get an email with a link to choose a password (it works for 7 days). Roles decide which
pages they see: **Support** (teams, people, resending emails), **Billing** (payments, trials, free
plans), **Ops** (stuck events, background jobs), **Owner** (everything, plus Staff and the audit log).
Removing someone signs them out at once.

**Support access and data requests:** to look inside a team's programs, open **Support access…** on
its page (up to 24 hours, with a reason); its Admins are told by Inbox note and email. Requests to
export or delete someone's data are handled from their page by an Owner and listed under **Data
requests** (answer within 30 days).

**Background jobs** record each run (when, and whether it worked) in the `job_runs` table, shown on
**Operations**. The list fills in after the first 5-minute run following a deploy.

### Turning two-step sign-in back on

In GitHub, **Settings → Secrets and variables → Actions → Variables**, add `CONSOLE_TWO_STEP` =
`on`, then run **Deploy**. At their next sign-in, each person scans a QR code with an authenticator
app (Google Authenticator, Microsoft Authenticator or 1Password), enters its code, and saves 10
recovery codes. From then on: password, then a 6-digit code.

The deploy workflow gives the API a random **CONSOLE_KEY** the first time (it seals authenticator
secrets) and keeps it from then on. Never delete it.

### Turning Cloudflare Access back on

Access checks who someone is before the Console's sign-in page even loads. Staff don't need a
Cloudflare account: with **One-time PIN**, Cloudflare emails them a code. The email they use there
must be the same as their Console account's.

1. In the Cloudflare dashboard, open **Zero Trust** and choose a team name (e.g. `qrono`) on the
   **Free** plan (up to 50 people).
2. **Access controls → Applications → Add an application → Self-hosted**: hostname `console` on
   `qrono.co.uk`, session duration 12 hours, and a policy **Allow → Emails** listing each staff
   member's Console email. Save, then open the application's **Configure** page and copy the
   **Application Audience (AUD) Tag** (under **Basic information** or **Additional settings**).
3. In GitHub, on the **Variables** tab (not Secrets), add `CONSOLE_ACCESS_TEAM` (the team name
   only) and `CONSOLE_ACCESS_AUD` (the tag), then run **Deploy**.

The API then checks Access's signed token on every Console call, and only lets someone sign in as
the person Access let through.

## The sales CRM (crm.qrono.co.uk)

The field sales CRM deploys with everything else, as the `qrono-crm` Worker, and attaches itself
to **crm.qrono.co.uk** (qrono.co.uk must be a zone on the same Cloudflare account, with no other
DNS record on `crm`). Its API calls go through to `qrono-api`, like the app's.

The first Head of Sales account (**aniete@qrono.co.uk**) is created by the database migration.
To get in the first time: open crm.qrono.co.uk, choose **Forgot password, or setting one for the
first time?**, enter that email, and follow the link. Everyone else is added from the CRM's
**Team** page and gets their own email.

To use a different address for the CRM, add the repository variable `CRM_ORIGIN` (e.g.
`https://sales.example.com`), change the `routes` pattern in `apps/crm/wrangler.jsonc` to match,
and deploy again.

## Using your own domain (optional)

1. In Cloudflare: **Workers & Pages → qrono-web → Settings → Domains & Routes → Add → Custom
   domain**, e.g. `app.qrono.app`.
2. In GitHub, add the repository variable `APP_ORIGIN` = `https://app.qrono.app` (no trailing slash).
3. Run the **Deploy** workflow again.

`APP_ORIGIN` must match the address people use, because Qrono uses it for email links, for login
cookies and to block requests from other sites.

---

## Good to know

- **The API isn't public.** `qrono-api` has no public URL; it's only reachable through the web app
  (`/api/...`), via a service binding.
- **Database changes** live in `apps/api/migrations/` and are applied automatically before each
  deploy. Never edit a migration that has already run; add a new one.
- **Rolling back code:** **Workers & Pages → qrono-api / qrono-web → Deployments** lets you
  roll back to an earlier version. Database migrations don't roll back automatically, so if a
  rollback crosses a migration, check that the older code still works with the newer database.
- **Restoring data:** D1 keeps a history of the database (Time Travel), so it can be restored to an
  earlier point if something goes wrong. See Cloudflare's D1 documentation.
- **A failed deploy** stops at the failing step and leaves the previous version running. The
  error message says what to fix (for example a missing token permission).

## Before inviting real users

- Turn on email (above).
