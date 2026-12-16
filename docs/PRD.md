# Qrono — Product Requirements Document

*Cleaned-up version of the original Qrono PRD spreadsheet, updated with the decisions made since: platforms, tech stack, permissions matrix, QR031–QR058, broadcast rules, data model, single-stage v1, React Native for mobile, and (December 2026) **pricing and billing** (section 11) and the **field sales CRM** (section 12), and the **internal Console** for Qrono staff (section 13, planned 14 December 2026). Open questions are tracked in section 14, and post-v1 items in section 15.*

---

## 1. Overview

**What Qrono is:** a collaborative program manager for live events that involve many people.

**Mission:** make running live multi-actor events as smooth as possible, with as little dead air as possible.

### 1.1 Platforms (v1)

Qrono ships on these surfaces in the first version:

| Surface | Technology | Primary users | Purpose |
|---|---|---|---|
| **Mobile app** | React Native (Expo), released on the **Apple App Store** and **Google Play Store** at the same time | Participants (any role) during a live event | A simple, native way to follow the event on a phone: the program, my tasks, the countdown, task comments, broadcasts (push notifications with Acknowledge, Snooze and Done), and accepting or declining a role in an event. **Approvers can also review and approve events on mobile** (view tasks, comment, approve). The app includes **log in** and **password reset**. New users are sent to the **web sign-up page** with a link. |
| **Web app (command centre)** | Runs in a desktop browser. No separate Windows or Mac app. | Approvers and Admins | **Web only:** creating and editing events, signing up, team management (invites, roles, vetting new joiners) and **billing** (choosing a plan, paying, invoices; section 11). The command centre runs from a desktop or laptop connected to a screen by **HDMI** and controls the live flow of the event. |
| **Mobile web (guest view)** | The web app in a phone browser, opened from a link | Unregistered participants, e.g. guest speakers | Guests don't have to download the app. They're told about the event by **email**, and the link opens their program and tasks in the phone browser, where they can acknowledge or decline. Each link is personal and expires after the event. No live broadcasts. |
| **CRM web** | React + Vite, at **crm.qrono.co.uk**. Mobile-first, works on phones and laptops. | Field Sales Agents, City Leads, Head of Sales (Qrono's own sales team) | The field sales CRM (section 12): leads, visits, follow-ups, starting trials, claims, dashboards and sales-team management. |
| **CRM Android app ("Qrono Sales")** | React Native (Expo), Android only. Installed from a download link for now; later through the existing Google Play Console to the sales team only (closed testing track) | Field Sales Agents | The same CRM as the web, built for agents in the field. Logging leads, visits and notes works offline and syncs when back online. |
| **Console** *(planned)* | React + Vite, at **console.qrono.co.uk**. Desktop browser. | Qrono's own staff (the product owner at launch) | The internal back office (section 13): find any team, user, event or payment, see a team's account at a glance, and take support, billing and operations actions, every one recorded. |

**Why:** during a live event most people have their phones on them, so the participant experience has to be native on mobile. The command centre needs a big screen and a stable setup, and running it in a browser avoids building separate desktop apps. Most Field Sales Agents work from Android phones, often with patchy signal, so they get a dedicated offline-capable app as well as the mobile web.

**Command centre screen audience:** the HDMI screen is angled so that people on stage and backstage can see it. It is not meant for the audience, though audience members may catch a glimpse of it.

*Design note (proposed):* treat the screen as semi-public. Show the run of show, timings and "up next", and keep private comments and sensitive notes off the big screen.

### 1.2 Tech stack (v1)

| Layer | Choice | Used for |
|---|---|---|
| **Mobile apps** | **React Native + Expo** (TypeScript, iOS and Android) | The participant app on the App Store and Play Store, and the separate Android CRM app ("Qrono Sales"). Built in the cloud with EAS Build, so iOS builds don't need a Mac. Small JavaScript fixes can go out the same day with EAS Update, without waiting for store review. |
| **Web frontend** | **React + Vite** | Web apps in the same repo: (1) the Qrono app: command centre, Admin screens (events, team, sign-up, billing) and the guest mobile web view; (2) the CRM at crm.qrono.co.uk; (3) the internal Console at console.qrono.co.uk (planned, section 13). |
| **Web hosting** | Cloudflare Workers (static assets) | Serves both React apps |
| **API** | Cloudflare Workers (TypeScript) | One API for the mobile apps, the web app and the CRM. Qrono customers and sales staff use separate logins and separate permissions. |
| **Database** | Cloudflare D1 | The main data store (sections 10, 11.7 and 12.11). One database, so a payment in Qrono shows up in the CRM straight away. |
| **Live events** | Cloudflare Durable Objects (WebSockets + alarms) | One live "room" per event: current task, auto-progression timers, broadcast delivery, 3-minute snooze re-alerts. Keeps every phone and the command centre in sync. |
| **Background jobs** | Cloudflare Queues + Cron Triggers | Sending notifications without slowing down the app; daily trial-expiry checks; nightly CRM metric snapshots |
| **Payments** | **Paystack** (Qrono's own business on the Paystack login; moved from Flutterwave in December 2026) | Hosted checkout in naira (card, bank transfer, USSD, bank), plans for card subscriptions that renew automatically, payment links for Enterprise invoices and for renewals by transfer or USSD, and signed webhooks that tell Qrono when a payment succeeds or a card subscription stops. Every payment is checked with Paystack's verify-transaction endpoint before Qrono acts on it. |
| **Email** | Cloudflare Email Service | Invites, review requests, guest links, approval emails, trial reminders, receipts, and CRM emails. *Currently in public beta, and needs the Workers paid plan.* |
| **Push notifications** | Expo push notifications (`expo-notifications` in the app, the Expo Push API called from Workers) | One API for both Android and iPhone; Expo passes messages on to Apple and Google. Not a Cloudflare service; Cloudflare has no push offering. Also used for CRM follow-up reminders. |
| **Logins** | Built in the Workers API (with an auth library) | Email and password, email verification, password reset and sessions. Cloudflare has no user-login service for customer apps. |
| **File storage** | Cloudflare R2 | Not needed in v1. Ready for later items such as countdown videos. |

**Why React Native (decided):** the web app and the API are already written in TypeScript and React, so the mobile app shares the same language, data types and API code. The Flutter version was only a starter screen, so switching cost almost nothing. Expo also brings cloud builds and same-day fixes (EAS Update), which matter for an app used during live events.

## 2. Problem

Running a live event with many people involved, and keeping it free of dead air, is hard:

- An event agenda usually needs input from several people before it is final.
- Agendas often change at short notice, even after they have been finalised.
- Every change has to reach everyone concerned in real time.
- In a multi-stage event, every participant needs to know exactly where they should be.

## 3. Current alternatives

- Paper and pen
- Microsoft Word
- Google Docs and Google Sheets
- Email

## 4. Target users

- Executive assistants who run corporate meetings
- Concert planning teams
- **Churches in Nigeria**, the first go-to-market focus, reached mainly through field sales (section 12). Large denominations with many parishes are sold the Enterprise plan.

**Why they care:** they care about doing the event well. Paying attendees need to have a good time so that they come back next time.

**Guiding question for customers:** *What do you want people to say after they attend your event?*

**Primary persona: the event coordinator.** Qrono is built from the product owner's own experience as an event coordinator, so that role is the reference user for v1 decisions. Detailed persona write-ups are set aside for now.

---

## 5. Glossary

| Term | Definition | Notes |
|---|---|---|
| **Event** | Something with a set start time, end time, tasks and assigned participants. | An event can recur, but each instance must have its own unique ID. |
| **Task** | A time-bound item within an event. | |
| **Agenda** | The approved sequence of tasks in an event: their order, durations and assignees. | |
| **Team** | A group of people who can hold events together, such as a company, a department or a church. | People can join a team only by invitation. Each team has one subscription (section 11). |
| **Approve** | To move an event from Review to Approved. | |
| **Task duration** | How long a task is meant to last. | Measured in minutes. |
| **Participant** | A team member responsible for running a task. | A task can have several participants, listed in roll-call order. |
| **Start time / End time** | The date and time the event is scheduled to begin and end. | |
| **Broadcast** | A message sent while an event is live. | Recipients can respond with **Acknowledge**, **Snooze** (re-alerts after 3 minutes) or **Done**. Sent as a push notification. |
| **Day** | An event can be single-day or span several days. | An event that runs past midnight without a break (e.g. 10pm–2am) still counts as single-day. |
| **Stage** | The area where the audience's attention is focused. An event is single-stage or multi-stage. | Stages are named after the hall they are in, with one stage per hall. |
| **Mandate** | The approval rule the organisation uses. | Default: **Any to sign**, meaning any one designated approver can approve. Possible later options: "At least 2 to sign" or a fixed signing order. |
| **Plan** | What a team pays for: Trial, Starter, Standard or Enterprise. | Section 11.1 |
| **User limit** | The most registered users a team's plan allows. | Guests don't count (section 11.4). |
| **Trial** | 7 days of free use given to every new team. | Standard limits, no card needed (section 11.2). |
| **Read-only** | The state of a team whose trial or subscription has ended unpaid. | Data is kept, but events can't be created, edited or run. |
| **Campus** | One parish or branch of an Enterprise customer. | Each campus is its own Qrono team with 20 users. |
| **FSA (Field Sales Agent)** | A Qrono sales agent who visits prospects (mainly churches) and converts them. | Reports to one City Lead. |
| **City Lead** | Manages a group of FSAs across one or more cities. | Reports to the Head of Sales. Can also sell as an FSA. |
| **Head of Sales** | Runs the national sales team. | Creates all sales accounts. Can also sell as an FSA. |
| **Prospect** | A church or organisation in the sales pipeline. | Starts as a Lead. |
| **Agent code** | A 6-character code that identifies an FSA, e.g. `K7M9TX`. | Entered at sign-up to credit the FSA. Case-insensitive (section 12.2). |
| **Attribution** | The link between a paying team and the FSA credited for it. | At most one FSA per team. |
| **Claim** | An FSA's request to be credited for a team that signed up without their code. | Needs City Lead approval (section 12.5). |

---

## 6. User roles

| Role | Capabilities | Notes |
|---|---|---|
| **Approver** | Everything an Admin can do, plus moving an event from Review to Approved, and managing the team's billing. | There can be several Approvers. Approval follows the team's mandate. |
| **Admin** | Create and edit events, and add new users. | There can be several Admins. |
| **Member** | Basic access. Can be made a participant but cannot create, edit or approve events. | |
| **Participant** | Any user assigned to a task in an event. Can be an Approver, Admin or Member. | One participant can handle several tasks, and one task can have several participants. |
| **Unregistered participant** | Someone assigned to a task who has not yet joined the team. | |

The sales team (FSA, City Lead, Head of Sales) are **not** Qrono team roles. They have separate CRM accounts (section 12.1).

### 6.1 Permissions matrix

| Action | Approver | Admin | Member |
|---|---|---|---|
| Participate in an event | ✅ | ✅ | ✅ |
| View the command centre (live control view) | ✅ | ✅ | ❌ |
| Add a user to the team | ✅ | ✅ | ❌ |
| Approve a user joining via invite link* | ✅ | ✅ | ❌ |
| End an event | ✅ | ✅ | ❌ |
| Comment on a task in a pre-approval event (Draft/Review) | ✅ | ✅ | ✅ only if a participant on that event |
| Comment on a task in a post-approval event | ✅ | ✅ | ✅ only if a participant on that event |
| Send a broadcast in a Live event | ✅ | ✅ | ❌ |
| Create / edit events | ✅ | ✅ | ❌ |
| Approve an event (Review → Approved) | ✅ | ❌ | ❌ |
| View the team's plan and usage | ✅ | ✅ | ❌ |
| Choose a plan, pay, cancel, view invoices | ✅ | ❌ | ❌ |

\*People who join with an invite link must be vetted and approved before they get access. Invite links join users as Members only.

**Decision:** there is no separate "super admin". The Approver role already fills that place: it has every Admin right plus event approval and billing. Qrono keeps three roles: Approver, Admin and Member.

---

## 7. Event lifecycle

| Phase | Status | Description | What happens |
|---|---|---|---|
| Pre-approval | **Draft** | Planning stage: participants are being suggested and the order worked out. Every event starts as a Draft, and only Admins can create one. | |
| Pre-approval | **Review** | The draft has been submitted for approval. | At least one Approver must be chosen. The chosen Approvers are notified. |
| Post-approval | **Approved** | At least one Approver has checked the event and clicked **Approve**. | All Admins and all participants are notified. A countdown to the start time appears. |
| Post-approval | **Live** | The current time is between the event's start and end times. | |
| Post-approval | **Past** | The end time has passed, or an Admin clicked **End Event** in the Live view. | |

```
Draft → Review → Approved → Live → Past
```

**Changing an approved or live event (decided):** Admins and Approvers can change an approved event, and a live one, without sending it back for review. Everyone affected is notified automatically:
- Everyone's screens update straight away.
- Emails are batched. **2 minutes after the last change**, each person whose part changed gets one email with their new and old tasks. People newly added get the usual welcome (guests get their personal link), and people removed are told. Anyone whose part didn't change gets nothing.
- Guests get a fresh personal link with each change email, and older links point them to the newest email.
- Once an event is **live**, its start time and time zone are fixed. Tasks that have finished can't be changed, and tasks that have started can't be moved or deleted. The current task can still be lengthened.
- While an event is **in review**, the plan stays locked. To change it, move it back to draft.

**Billing and events:** when a team is read-only (section 11.2), its events can still be viewed but not created, edited, sent for review, approved, started early or delayed. An event that was already approved still starts on schedule, and an event that is **live** runs to its end.

---

## 8. Event formats

**v1 supports single-stage events only.** Multi-stage events (mixed and parallel, below) are moved to Later (section 15).

**Single-stage:** one stage (e.g. Radisson Blu, Adire Hall) with a linear agenda.
> Opening (5m) → Introductions (15m) → Presentation (7m) → Keynote (35m) → Q&A (10m) → Award (7m) → Close (3m)

**Multi-stage, mixed** *(Later)*: shared sessions that split into parallel breakouts on several stages, then come back together.
> Opening → Introductions → Keynote → *[Break-out I + Q&A on Stage 1 ‖ Break-out II + Q&A on Stage 2]* → Conclusions → Close

**Multi-stage, parallel** *(Later)*: separate agendas running side by side on different stages for the whole event.
> Stage 1: Opening → Introductions → Welcome → Plenary → Q&A → Wrap-up → Departure
> Stage 2: Welcome → Guest arrival → Anthem → Session 1 → Lunch → Session 2 → Ending

---

## 9. User stories

### 9.1 Registration & onboarding
| Code | As a… | I want to… | So that… |
|---|---|---|---|
| QR001 | New user | join a team using an invite link | *(Invite links join users as Members only. Role upgrades happen after joining.)* |
| QR002 | New user | create an account | I can be identified uniquely |
| QR003 | New user | verify my email address | spam accounts are prevented |
| QR004 | New user | log in | I can use the platform |
| QR005 | Returning user | reset my password | |
| QR043 | New user on the mobile app | follow a link from the app to the web sign-up page | I can create my account (sign-up is web only) and then log in on the app |
| QR044 | Unregistered participant (e.g. guest speaker) | get an email with a link when I'm added to an approved event | I know my role without signing up |
| QR045 | Unregistered participant | open the event program and my tasks in my phone's browser from that link | I can follow the event without downloading the app |
| QR046 | Unregistered participant | acknowledge or decline my role (with a reason) from my link | the organisers know whether I'm confirmed |
| QR047 | New user creating a team | answer "How did you hear about us?" and, if a field agent told me, enter their agent code | the agent who helped me gets the credit |

**Guest rules (v1):**
- Each guest gets a **personal link**, and it **expires when the event ends**.
- Guests do **not** receive live broadcasts.
- Guests can acknowledge or decline from their link (QR046).

### 9.2 User & team management
| Code | As a… | I want to… |
|---|---|---|
| QR006 | Admin | create a team |
| QR007 | Admin | invite team members by email |
| ~~QR008~~ | Admin | invite team members by text message *(Later: v1 invites are by email and shareable link only)* |
| QR009 | Admin | assign roles on my team |
| QR010 | User | belong to several teams at the same time |

### 9.3 Creating events
| Code | As a… | I want to… |
|---|---|---|
| QR019 | Admin | create a draft event |
| QR020 | Admin | edit a draft event |
| QR021 | Admin | pick participants from team members |
| QR022 | Admin | set start and end times for every event |

### 9.4 Approving events
| Code | As a… | I want to… |
|---|---|---|
| QR011 | Approver | get email and in-app notifications when an event is ready for review |
| QR012 | Approver | view all tasks in an event under review |
| QR013 | Approver | view and add comments on each task in an event under review |
| QR014 | Admin | view and add comments on each task in an event under review |
| QR015 | Admin | see the comment history on a task in an event under review |
| QR031 | Member | view and comment on tasks in Draft or Review events I'm assigned to as a participant |
| QR016 | Approver | approve an event that is in review |
| QR017 | Admin | be notified when an event moves from Review to Approved |
| QR018 | Participant | be notified when an approved event includes me |
| QR032 | Participant | get an email when an approved event includes me |
| QR033 | Participant | acknowledge receiving that email |
| QR034 | Participant | decline to take part in the event |
| QR035 | Participant | give a written reason for declining |
| QR036 | Admin | see which participants have acknowledged or declined an event |

### 9.5 Live events
| Code | As a… | I want to… | So that… |
|---|---|---|---|
| QR023 | Participant | see a summary program of all tasks in an event | |
| QR024 | Participant | filter the program to only my tasks | |
| QR025 | Participant | see a countdown to the start of the event | |
| QR026 | Participant | comment on a task | |
| QR027 | Admin | set the event to move on automatically by the agenda | I don't have to switch tasks by hand |
| QR028 | Admin | set the event to move on only when someone does it manually | I can control the flow of the event |
| QR029 | Admin | end an event at any time | |
| QR030 | Admin | see a warning before ending an event | |
| QR037 | Admin | produce a report of the whole event | |

### 9.6 Broadcasts (Live events)
| Code | As a… | I want to… | So that… |
|---|---|---|---|
| QR038 | Admin | send a broadcast to everyone in a Live event | every participant hears about a change at the same moment |
| QR039 | Admin | send a broadcast to selected participants | I can reach just the people concerned without distracting everyone else |
| QR040 | Participant | get a broadcast as a push notification and an in-app alert during a Live event | I see urgent updates immediately, even when the app is closed |
| QR041 | Participant | respond to a broadcast with Acknowledge, Snooze or Done | the organisers know I've seen it and whether I've acted on it |
| QR042 | Admin | see each participant's response to a broadcast | I can follow up with anyone who hasn't responded |

**Broadcast rules (v1):**
- Broadcasts go out as an in-app alert on the web app now; push notifications come with the mobile app.
- **Snooze** brings the broadcast back after **3 minutes**.
- Targeting selected participants (QR039) is in scope for v1. Targeting by stage comes with multi-stage events (Later).

### 9.7 Billing
| Code | As a… | I want to… | So that… |
|---|---|---|---|
| QR048 | New team | get a 7-day free trial without entering a card | I can try Qrono before paying |
| QR049 | Approver | be reminded by email and in the app before my trial ends (day 5 and day 7) | I'm not caught out |
| QR050 | Approver | compare plans and choose Starter or Standard, monthly or yearly | I pay for what my team needs |
| QR051 | Approver | pay with card, bank transfer or USSD | I can pay the way that works for me |
| QR052 | Approver | see my plan, my renewal date, how many users I'm using, and my invoices | I know where we stand |
| QR053 | Approver | upgrade straight away, or downgrade from my next renewal | the plan fits as the team changes |
| QR054 | Approver | cancel, and keep access until the end of the period I've paid for | I'm not charged again |
| QR055 | Approver of a read-only team | pay and get full access back straight away, with all my data | nothing is lost while we decide |
| QR056 | Admin | see a clear message when an invite would go over our user limit | I know to ask the Approver to upgrade |
| QR057 | Approver | get an email when a renewal payment fails, with a link to pay | we don't lose access by accident |
| QR058 | Enterprise campus Approver | see that my campus is covered by our organisation's Enterprise plan | I know I don't need to pay separately |

---

## 10. Data model (v1)

*A proposed design that covers every decision in this PRD. Developers can adjust names and types to suit the stack. Billing tables are in section 11.7 and CRM tables in section 12.11.*

**Conventions**
- Every record has a unique, random, non-sequential ID (e.g. UUID or nanoid). Each instance of a recurring event gets its own ID.
- All timestamps are stored in UTC. Each event stores its own time zone for display.
- Records get `created_at` and `updated_at` unless noted otherwise.
- Money is stored as whole **kobo** (integer), with a `currency` of `NGN`, so amounts never suffer rounding errors.

### 10.1 People & teams

**User**: a registered account (sign-up happens on the web only).
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `first_name`, `last_name` | text | |
| `email` | text, unique | Used to log in |
| `email_verified_at` | timestamp, nullable | QR003 |
| `phone` | text, nullable | Optional in v1. Will be used for text-message invites (QR008, Later). |
| `password_hash` | text | |

**Team**: a company, department or church.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `name` | text | Only Approvers and Admins can set it |
| `mandate` | enum: `any_to_sign` | Default and only v1 value. More rules come later. |
| `created_by` | → User | |
| `organisation_type` | enum: `church`, `company`, `other`, nullable | Asked at sign-up; used for sales reporting |
| `city`, `state` | text, nullable | Asked at sign-up; used to route CRM reporting by city |
| `primary_email` | text | The email of the person who created the team (or the contact an FSA entered). Used for claims (section 12.5). |
| `heard_about_us` | enum: `field_agent`, `facebook`, `instagram`, `whatsapp`, `friend_or_church`, `event`, `other` | QR047 |
| `heard_about_us_detail` | text, nullable | Free text for `other` |
| `created_via` | enum: `self_signup`, `fsa`, `enterprise` | How the team came to exist |
| `enterprise_account_id` | → EnterpriseAccount, nullable | Set for Enterprise campuses |

**TeamMembership**: a user's role on a team. One user can be on several teams (QR010).
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team | |
| `user_id` | → User | Unique together with `team_id` |
| `role` | enum: `approver`, `admin`, `member` | |
| `status` | enum: `pending_vetting`, `active`, `removed` | People who join by invite link start as `pending_vetting` |
| `approved_by` | → User, nullable | The Admin or Approver who vetted them |

**TeamInvite**: an invitation by email or shareable link (QR001, QR007). Text-message invites (QR008) come later.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team | |
| `channel` | enum: `email`, `link` | `sms` is added when text invites arrive (Later) |
| `recipient` | text, nullable | Email or phone. Empty for a shareable link. |
| `role` | enum | Always `member` for `link` invites |
| `token_hash` | text | Only a hash of the token is stored |
| `expires_at` | timestamp | |
| `status` | enum: `pending`, `accepted`, `revoked`, `expired` | |
| `created_by` | → User | |

**DeviceToken**: where to send push notifications to the mobile app.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `user_id` | → User | A user can have several devices |
| `platform` | enum: `ios`, `android` | |
| `token` | text | Expo push token for the device |
| `last_seen_at` | timestamp | Lets old tokens be cleaned up |

### 10.2 Events & agenda

**Event**: one instance of an event.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team | |
| `series_id` | → EventSeries, nullable | Set for recurring events |
| `name` | text | |
| `description` | text, nullable | |
| `start_at`, `end_at` | timestamp | QR022. An event can cross midnight and still count as single-day. |
| `timezone` | text | e.g. `Africa/Lagos` |
| `status` | enum: `draft`, `review`, `approved`, `live`, `past` | See section 7 |
| `progression_mode` | enum: `auto`, `manual` | QR027 / QR028 |
| `current_task_id` | → Task, nullable | The task that is on now, shown in the command centre |
| `created_by` | → User | |
| `ended_early_by`, `ended_early_at` | → User, timestamp, nullable | An Admin pressed **End Event** (QR029) |

**EventSeries**: the rule behind a recurring event.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team | |
| `recurrence_rule` | text | e.g. an iCal RRULE such as "every Sunday" |

**Stage**: a hall or stage within an event.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `event_id` | → Event | |
| `name` | text | Usually the hall name, e.g. "Adire Hall" |
| `venue` | text, nullable | e.g. "Radisson Blu" |
| `sort_order` | int | |

**Task**: one timed item in the agenda.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `event_id` | → Event | |
| `stage_id` | → Stage, nullable | Empty means the task runs on all stages (e.g. a joint opening before breakouts) |
| `title` | text | |
| `description` | text, nullable | |
| `sort_order` | int | Order within its stage |
| `planned_start_at` | timestamp | |
| `duration_minutes` | int | |
| `status` | enum: `upcoming`, `in_progress`, `done`, `skipped` | |
| `actual_start_at`, `actual_end_at` | timestamp, nullable | Recorded live. Used for overrun warnings and the event report (QR037). |

In v1 every event is single-stage: tasks have no stage and run one after another. The Stage table and `stage_id` stay in the schema so multi-stage events (Later) need no migration. The three event formats in section 8 all fit this model. A single-stage event has one Stage. A mixed event has some tasks with no stage (shared by all) and some tied to a stage (breakouts). A parallel event gives each stage its own sequence of tasks.

### 10.3 Participants & guests

**EventParticipant**: anyone assigned to work in an event, either a team member or a guest.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `event_id` | → Event | |
| `user_id` | → User, nullable | Set for registered team members |
| `guest_name`, `guest_email` | text, nullable | Set for guests (unregistered participants) |
| `response` | enum: `pending`, `acknowledged`, `declined` | QR033–QR036, QR046 |
| `decline_reason` | text, nullable | QR035 |
| `notified_at`, `responded_at` | timestamp, nullable | |

Each row has exactly one of `user_id` or the guest fields set. If a guest later signs up, the row can be linked to their new User.

**TaskAssignment**: who is responsible for each task.
| Field | Type | Notes |
|---|---|---|
| `task_id` | → Task | |
| `participant_id` | → EventParticipant | |
| `roll_call_order` | int | Order when a task has several participants |

**GuestAccessLink**: the guest's personal link to the mobile web view.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `participant_id` | → EventParticipant | One active link per guest |
| `token_hash` | text | Only a hash of the token is stored |
| `expires_at` | timestamp | Set to the event's `end_at`, or earlier if the event is ended early |
| `revoked_at` | timestamp, nullable | Lets an Admin cancel the link |
| `last_opened_at` | timestamp, nullable | |

### 10.4 Review & approval

**EventApprover**: the Approvers chosen when an event is sent for review.
| Field | Type | Notes |
|---|---|---|
| `event_id` | → Event | |
| `user_id` | → User | Must have the Approver role on the team |
| `approved_at` | timestamp, nullable | With **any to sign**, the first approval moves the event to Approved. Keeping one row per Approver lets stricter rules be added later. |

**EventStatusChange**: a log of every status change, for history and the event report.
| Field | Type | Notes |
|---|---|---|
| `event_id` | → Event | |
| `from_status`, `to_status` | enum | |
| `changed_by` | → User, nullable | Empty when the system changes it (e.g. going Live at the start time) |
| `changed_at` | timestamp | |

### 10.5 Comments

**Comment**: a comment on a task, at any stage of the event.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `task_id` | → Task | |
| `author_id` | → User | Only registered users. Guests don't comment in v1. |
| `body` | text | |
| `event_status_at_post` | enum | Records whether it was posted before or after approval |
| `edited_at`, `deleted_at` | timestamp, nullable | Comments are never hard-deleted, so the history stays complete (QR015) |

Comments are private. They show in the app and the web app, but never on the HDMI command-centre screen.

### 10.6 Broadcasts

**Broadcast**: a message sent during a Live event.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `event_id` | → Event | Only allowed while the event is `live` |
| `sent_by` | → User | Approver or Admin |
| `body` | text | |
| `audience` | enum: `everyone`, `stages`, `participants` | QR038 / QR039 |
| `sent_at` | timestamp | |

**BroadcastTarget**: who a targeted broadcast goes to (used only when `audience` isn't `everyone`).
| Field | Type | Notes |
|---|---|---|
| `broadcast_id` | → Broadcast | |
| `stage_id` | → Stage, nullable | Everyone assigned to tasks on this stage |
| `participant_id` | → EventParticipant, nullable | One person |

**BroadcastReceipt**: one row per person who receives the broadcast.
| Field | Type | Notes |
|---|---|---|
| `broadcast_id` | → Broadcast | |
| `user_id` | → User | Registered users only, since guests don't get broadcasts |
| `delivered_at` | timestamp, nullable | |
| `response` | enum: `none`, `acknowledged`, `snoozed`, `done` | QR041 |
| `responded_at` | timestamp, nullable | |
| `snooze_until` | timestamp, nullable | The response time plus 3 minutes, when the alert comes back |
| `snooze_count` | int | |

The Admin's view of replies (QR042) comes from these receipts.

### 10.7 Notifications

**Notification**: every message sent to a person, on any channel.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `user_id` | → User, nullable | |
| `participant_id` | → EventParticipant, nullable | For guests, who have no user account |
| `type` | enum | e.g. `review_requested`, `event_approved`, `assigned_to_event`, `broadcast`, `team_invite`, `trial_ending`, `payment_failed`, `receipt` |
| `channel` | enum: `push`, `email`, `sms`, `in_app` | |
| `related_event_id` | → Event, nullable | |
| `sent_at`, `read_at` | timestamp, nullable | |
| `status` | enum: `queued`, `sent`, `failed` | |

**Inbox notes go out of date** *(built 16 December 2026)*. Each note about an event shows until when it matters, and moves to Archived as "Passed" once that time comes, so it stops counting towards the Inbox number:
- "Due to start": until the event goes live, or its end time.
- "You're on the program", part changed or removed, "Program approved", "Tomorrow is ready": until the event starts.
- "Sent back to you": until the program is sent again, or the event starts.
- An approval waiting for you: until the event starts.
- Notes not about an event (a reported message, support access), join requests and invitations don't go out of date.

### 10.8 How the records connect

```
Team ─┬─< TeamMembership >── User ──< DeviceToken
      ├─< TeamInvite
      ├── Subscription >── Plan            (section 11.7)
      ├─< Payment                          (section 11.7)
      ├── Attribution >── SalesUser        (section 12.11)
      ├─< EventSeries ──< Event
      └─< Event ─┬─< Stage ──< Task (stage optional)
                 ├─< Task ──< TaskAssignment >── EventParticipant
                 ├─< EventParticipant ──< GuestAccessLink (guests only)
                 ├─< EventApprover >── User
                 ├─< EventStatusChange
                 ├─< Broadcast ─┬─< BroadcastTarget
                 │              └─< BroadcastReceipt >── User
                 └─ Task ──< Comment >── User
```
`─<` means "has many".

---

## 11. Pricing & billing

### 11.1 Plans

| Plan | Price | Users | Billing | Notes |
|---|---|---|---|---|
| **Trial** | Free for 7 days | Up to 12 (Standard limits) | None | Every new team starts here. No card needed. |
| **Starter** | ₦4,500 / month or ₦49,850 / year | Up to 4 | Monthly or yearly | Yearly saves about 8% |
| **Standard** | ₦10,000 / month or ₦110,400 / year | Up to 12 | Monthly or yearly | Yearly saves 8% |
| **Enterprise** | ₦101,400 / year **per campus** | 20 per campus | Yearly only | At least **20 campuses** (so at least ₦2,028,000 a year). Sales-assisted only (11.6). |

Prices are set in the database, not in code, so they can change without a release. A price change applies to new subscriptions and to existing ones from their next renewal, with 30 days' notice by email.

### 11.2 Trial and read-only

- A new team (self sign-up or started by an FSA) gets a **7-day trial** with Standard limits. No card is needed.
- Reminders go to the team's Approvers by email **2 days before** the trial ends and on its **last day**, with a third email when it has ended (QR049). Admins and Approvers also see a banner in the web app in the last 3 days.
- When the trial ends unpaid, the team becomes **read-only**: everyone can still log in and see past and upcoming events, but nobody can create, edit, send for review, approve or start events, or invite people. Events already approved still start on schedule, and a live event runs to its end.
- Paying during the trial doesn't cut it short: the first paid period starts when the trial ends.
- Paying at any time restores full access straight away, with all data intact (QR055).
- **Launch (decided 7 December 2026):** teams that already existed when billing went live each got a fresh 7-day trial starting on launch day.
- A team gets one trial only. Staff can extend a trial from the CRM (Head of Sales or City Lead only) by **up to 7 days at a time**, and each extension is logged.

### 11.3 Paying, renewals and changes

- Payment is through **Paystack** hosted checkout (QR051). The Approver chooses how to pay:
  - **Card, renewing automatically:** the team is put on a Paystack plan, which charges the card on each renewal date. Only cards can renew by themselves. Card details are held by Paystack, never by Qrono.
  - **Bank transfer, USSD or card, each time:** a payment link is emailed 7 days before each renewal.
- Qrono never trusts the browser coming back from checkout, or a webhook, on its own: every payment is checked with Paystack's verify endpoint (status, amount and currency) before anything is given, and each transaction is only ever counted once.
- **Renewing early** (pay-by-link): the new period carries on from the end of the current one.
- **Failed renewal:** the team has a **3-day grace period** with full access (`past_due`). The Approvers get an email with a pay link (QR057): straight away for pay-by-link teams, or 6 hours after the renewal date for card teams (to give the card charge time to come through). After 3 days without payment the team becomes read-only. Paying late carries on from the missed renewal date.
- **Upgrade** (Starter → Standard, or monthly → yearly): takes effect straight away. The new plan is paid in full now, and the value of the unused time on the old plan is added to the new period as extra time.
- **Downgrade** (Standard → Starter, or yearly → monthly): takes effect at the next renewal, and can be undone until then. A card subscription is stopped straight away (so the old price isn't charged again), and the renewal is paid by emailed link.
- **Cancel:** the team keeps access until the end of the paid period, then becomes read-only (QR054). A card subscription is stopped straight away. A cancellation can be undone until the period ends.
- If Paystack stops a card subscription itself (for example after the card keeps failing), the team is switched to renewing by emailed link.
- Every successful payment creates a **Payment** record and an emailed receipt. These records drive FSA revenue attribution (section 12.3).

### 11.4 User limits

- The limit counts **active members plus email invites still waiting**. Guests (unregistered participants) and people waiting to be let in through the invite link don't count until they're let in.
- An invite, or letting someone in, that would go over the limit is blocked with a message to upgrade (QR056). A team can't pay for a plan smaller than it already is.
- If a team is over the limit after a downgrade, nobody is removed. The team just can't invite or approve new members until it is back under the limit.

### 11.5 Billing page (web, Approvers)

At **/admin/billing**: current plan, renewal or trial end date, people used out of the limit, the plans with monthly and yearly prices, the choice of how to pay, cancel or undo, and past payments (QR050–QR054). *Since 15 December 2026 the plans are laid out like a pricing page: a headline, a "How many people plan and run your events?" counter (starting at the team's own count) that highlights the plan that fits, a Monthly/Yearly switch (yearly shown as a monthly figure), and Starter, Standard and Enterprise cards with what each includes. Enterprise's card says "Talk to us". Past 12 people the page says a single church that size needs to talk to us, as no plan fits between 12 people and 20 campuses. A row of customers' logos is planned once there are logos to show (reminder set for February 2027). The headline ("Run every service on time.") and the line under it are only on the public pricing page, qrono.co.uk/pricing, which has the same counter, switch and cards; its buttons go to sign-up.* Receipts are emailed to the Approvers. Admins (shown in the app as Planners) can see the plan and usage but not change them; Members don't see billing.

### 11.6 Enterprise (sales-assisted)

- Enterprise is not offered at self sign-up. The **Head of Sales** sets it up in the CRM: organisation name, contact, number of campuses (at least 20) and the campus names.
- Qrono creates an **EnterpriseAccount**, one Qrono team per campus (each on the Enterprise plan with 20 users), and invites each campus's named contact as its Approver.
- One yearly invoice for all campuses is sent as a Paystack payment link. Campuses get access once it is paid. Before then they are on a 7-day trial like any new team.
- Campuses added mid-year are billed pro rata to the renewal date.
- An Enterprise deal is credited to the FSA chosen by the Head of Sales, if any.
- **Reminder trigger:** the first time any EnterpriseAccount becomes `active`, Qrono emails the product owner (dolapo@qrono.co.uk) a reminder to plan the Enterprise head-office overview (section 15). The recipient address is a setting (`PRODUCT_OWNER_EMAIL`), not hard-coded.

### 11.7 Billing data model

**Plan**
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `code` | enum: `trial`, `starter`, `standard`, `enterprise` | |
| `name` | text | |
| `user_limit` | int | 12 for trial, 4, 12, 20 (per campus) |
| `monthly_price_kobo`, `annual_price_kobo` | int, nullable | Monthly is empty for Enterprise |
| `provider_plan_monthly`, `provider_plan_annual` | text, nullable | The matching Paystack plan codes |
| `active` | boolean | |

**Subscription**: one per team.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team, unique | |
| `plan_id` | → Plan | |
| `billing_cycle` | enum: `monthly`, `annual`, nullable | Empty during the trial |
| `status` | enum: `trialing`, `active`, `read_only` | What was last saved. "Past due" (in the grace period) and "read-only" are always worked out from the dates, so a team never keeps or loses access because a background job ran late. |
| `cancel_at_period_end` | boolean | Cancelled: access continues until `current_period_end` |
| `trial_ends_at` | timestamp | |
| `trial_extended_by`, `trial_extended_at` | → SalesUser, timestamp, nullable | |
| `current_period_start`, `current_period_end` | timestamp, nullable | |
| `pending_plan_id`, `pending_billing_cycle` | nullable | A downgrade waiting for the next renewal |
| `payment_method` | enum: `card_auto`, `pay_link`, nullable | Card on a payment plan, or a link emailed before each renewal |
| `payer_email`, `provider_subscription_id` | text, nullable | The payer's email, used to match card renewals |
| `first_paid_at` | timestamp, nullable | Starts the 12-month attribution window (12.3) |

**Payment**
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team, nullable | Set for single-team payments |
| `enterprise_account_id` | → EnterpriseAccount, nullable | Set for Enterprise invoices |
| `plan_id`, `billing_cycle` | | What was paid for |
| `amount_kobo` | int | |
| `currency` | text | `NGN` |
| `tx_ref` | text, unique | Qrono's own reference, sent to Paystack at checkout |
| `provider_transaction_id` | text, unique | The provider's ID (`paystack:<id>`; older payments have Flutterwave's); stops a payment being counted twice |
| `credited_to` | → SalesUser, nullable | The sales agent this payment counts for, if it fell inside their 12-month window (12.3) |
| `status` | enum: `succeeded`, `failed`, `refunded` | |
| `paid_at` | timestamp | |

**EnterpriseAccount**
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `name` | text | e.g. the denomination |
| `contact_name`, `contact_email`, `contact_phone` | text | |
| `campus_count` | int | At least 20 |
| `annual_amount_kobo` | int | `campus_count` × the per-campus price |
| `status` | enum: `awaiting_payment`, `active`, `lapsed` | |
| `renews_at` | timestamp, nullable | |
| `created_by` | → SalesUser | Head of Sales |

**BillingCheckout**: a checkout started on the Billing page: `tx_ref` (Qrono's reference, sent to Paystack), team, plan, cycle, payment method, kind (`new`, `renewal`, `upgrade`), amount and status (`pending`, `paid`, `failed`).

**BillingNotice**: each billing email already sent (trial reminders, renewal and overdue notices), so none goes twice.

**PaymentEvent** (`payment_events`): every webhook received (checked against Paystack's signature), kept for audit, with the provider and what Qrono did about it.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `event_type` | text | e.g. `charge.completed`, `subscription.cancelled` |
| `reference` | text | |
| `payload` | JSON | |
| `processed_at` | timestamp, nullable | |

---

## 12. Field sales CRM

The CRM is the tool Qrono's own sales team uses to find, convert and keep customers, mainly physical churches across Nigeria. It runs at **crm.qrono.co.uk** (mobile web and desktop) and in the **Qrono Sales** Android app.

### 12.1 Sales team and access

| Role | Reports to | Can |
|---|---|---|
| **FSA (Field Sales Agent)** | One City Lead | Log and work their own leads, start trials, claim sign-ups, see their own dashboard |
| **City Lead** | Head of Sales | Everything an FSA can do, plus see all their FSAs' pipelines, approve or reject claims, assign leads from the unassigned pool, extend trials |
| **Head of Sales** | — | Everything, across the country: manage cities, create and deactivate **all** sales accounts, reassign leads, set up Enterprise deals, see all dashboards |

- Sales staff have **CRM accounts** (SalesUser), separate from Qrono customer accounts, and log in with email and password at crm.qrono.co.uk or in the app.
- Only the **Head of Sales** creates accounts (FSAs and City Leads). Each FSA is placed under a City Lead.
- **Cities:** a City Lead can cover **several cities**, but each city has **exactly one** City Lead (or none, in which case the Head of Sales covers it).
- **Leaders sell too.** City Leads are usually promoted FSAs, and both City Leads and the Head of Sales can keep selling. Everyone in the sales team therefore has an **agent code** and **their own pipeline**, and is credited for their own sales exactly like an FSA. Their dashboard shows two views: *My sales* and *My team* (or *National* for the Head of Sales).
- **Promotion** (FSA → City Lead, or City Lead → Head of Sales) keeps the person's agent code, leads, credited revenue and history. Their FSAs and cities are then assigned to them.
- **Who approves claims:** an FSA's claims go to their City Lead. A City Lead's own claims go to the Head of Sales. The Head of Sales's own claims are approved automatically, with an entry in the audit log, because nobody is above them.
- Deactivating an account ends its sessions straight away. The person's leads, and the churches credited to them, move to whoever the Head of Sales chooses (the unassigned pool if no one). Revenue and commission already credited stay with them in reports.
- FSAs can work **anywhere in the country**. Credit follows the FSA, and the church's city is recorded for reporting.

### 12.2 Agent codes

- Everyone in the sales team (FSAs, City Leads and the Head of Sales) gets a **6-character code** when their account is created, e.g. `K7M9TX`.
- Codes use a 20-character alphabet that leaves out letters and digits that are easy to confuse when read aloud, handwritten or typed: 0/O/Q, 1/I/L, 2/Z, 3/E, 5/S, 8/B, and C/G. The alphabet is **`ADFHJKMNPRTUVWXY4679`**, which allows 20⁶ = 64,000,000 codes. Qrono expects at most 1,000 FSAs, so there are plenty to go round and codes are hard to guess.
- Codes are generated at random, are unique, and are never reused.
- **Codes are case-insensitive.** They are stored and shown in capitals, and anything typed is converted to capitals before it is checked, so `k7m9tx` and `K7M9TX` are the same code. Spaces and dashes are ignored, so `K7M-9TX` also works.
- The Head of Sales can issue a new code (for example if one is being misused). The old code then stops working.
- At sign-up, a church that picks **"A Qrono field agent"** under "How did you hear about us?" sees a code box. The code is checked as they type and shows the agent's first name and initial ("Tunde A. ✓") so they can confirm it's the right person (QR047).

### 12.3 Attribution rules

- Each team is credited to **at most one FSA**, enforced in the database.
- There are three ways a team gets credited, from strongest to weakest:
  1. **FSA started the trial** from the CRM (12.4). The team is credited to that FSA the moment it is created.
  2. **Agent code entered at sign-up.** Credited to that FSA straight away.
  3. **Approved claim** (12.5), for teams that signed up without a code.
- Once credited, a team can only be moved to another FSA by the **Head of Sales**, with a reason, and the change is logged.
- **Revenue credited to the FSA:** every successful payment made by the team in the **12 months after its first payment**, including renewals and upgrades. Refunds are subtracted.
- Enterprise deals are credited to the FSA chosen by the Head of Sales when setting up the deal.
- The CRM works out **commission** from credited payments (below). Paying it out happens outside Qrono.

#### Commission, January to December 2027

*Decided 10 December 2026.* This structure covers payments made from **1 January 2027 to 31 December 2027** (Lagos time). Nothing is paid under it for payments after that; a new structure takes over from January 2028.

**Splits** (percent of the payment's net amount):

| Payment | Agent (FSA) | City Lead | Head of Sales | Qrono keeps |
|---|---|---|---|---|
| Monthly plan, 1st month | 85% | 5% | 10% | 0% |
| Monthly plan, 2nd month | 50% | 5% | 10% | 35% |
| Monthly plan, 3rd month onwards | 10% | 5% | 10% | 75% |
| Yearly plan, first year | 30% | 10% | 15% | 45% |
| Enterprise | Set per deal by the Head of Sales | | | |

**Rules**
- **Net amount:** what the church paid, less the payment provider's fee, less VAT (7.5%, treated as included in the price).
- **Counting months:** a monthly church's first payment in 2027 is its 1st month, even if it first paid in 2026. Each later monthly payment is the next month. Commission on monthly churches continues for as long as they pay, until 31 December 2027.
- **Yearly plans:** the 30/10/15 split is paid on the first year only. A yearly renewal earns no commission.
- **Switching plans:** the new plan's rates apply, with no fresh 1st month. Monthly → yearly: the yearly payment gets the yearly split. Yearly → monthly: monthly payments are paid at the 3rd-month rates.
- **Upgrades** (Starter → Standard, charged as a part payment): paid at the same split as that month's payment.
- **Who earns:** the **agent** credited with the church (12.3), that agent's **City Lead**, and the **Head of Sales**.
  - When a City Lead or the Head of Sales makes the sale themselves, they earn both the agent share and their own leader share. A City Lead's own sale earns 85% + 5% in the 1st month, for example.
  - When the Head of Sales sells, no City Lead is involved, so the City Lead share stays with Qrono.
  - An agent with no City Lead: the City Lead share stays with Qrono.
- **Churches with no agent** (self sign-ups with no code and no approved claim): the agent share stays with Qrono. The City Lead covering the church's city earns 5%, and the Head of Sales earns 10%. If no City Lead covers the city, that 5% stays with Qrono.
- **Enterprise:** the Head of Sales sets the agent, City Lead and Head of Sales percentages when setting up the deal. A deal with none set pays no commission.
- **Refunds:** commission on a refunded payment is taken back on the next monthly statement. A church that simply stops paying doesn't trigger a clawback: the commission already earned stays.
- **Leavers:** when someone leaves, the churches credited to them move to whoever takes over their leads, and commission on later payments goes to that person. Commission already earned stays with the leaver. A City Lead's share follows the agent's current City Lead.
- **Late credit:** when a claim is approved or the Head of Sales moves a church's credit, commission on its payments is worked out again, except in months already marked paid.
- **Statements and payout:** commission is worked out as each payment arrives. Each person sees a monthly statement in the CRM, and City Leads also see their agents' statements. The Head of Sales sees everyone's statements, exports them to CSV and marks each person's month as paid. Payouts are made once a month, for the month before, outside Qrono.

### 12.4 Pipeline

```
Lead ──► Trial ──► Paid
  │         │         │
  ▼         ▼         ▼
 Lost   Cancelled  Churned
```

| Stage | Meaning | How it gets there |
|---|---|---|
| **Lead** | A church the FSA has visited or contacted. No Qrono team yet. | FSA logs it |
| **Trial** | A Qrono team exists and is in its 7-day trial | FSA starts the trial, or the church signs up itself |
| **Paid** | The team has an active paid subscription | Automatically, on the first successful payment |
| **Lost** | The lead said no, or went quiet | FSA marks it, with a reason |
| **Cancelled** | The trial ended without payment, or they cancelled during the trial | Automatically |
| **Churned** | The team had paid, then stopped (cancelled at period end, or renewal unpaid) | Automatically |

A Cancelled or Churned team that later pays moves back to **Paid**, and keeps its original FSA credit. Lost leads can be reopened.

**Starting a trial for a prospect (FSA):** from a lead, the FSA taps **Start trial**, checks the church name, city, contact name, contact email and phone, and confirms the contact has agreed. Qrono then:
1. checks no team already uses that email (if one does, the FSA is offered a claim instead);
2. creates the team (`created_via = fsa`), its trial subscription and the attribution to that FSA;
3. emails the contact a link to set their password and take over the team as its **Approver**;
4. moves the lead to **Trial**.

If the contact hasn't set a password within 48 hours, they get a reminder, and the FSA sees it in their follow-ups. The FSA can resend the link.

**Leads and activities:** FSAs log each church as a lead with name, denomination, address, city, contact details and notes. They record **visits, calls and notes** as activities, and set **follow-up reminders** (sent as push notifications in the app). When an FSA logs a lead whose name and city, email or phone matches an existing lead, they see a "possible duplicate" warning naming the owning FSA.

### 12.5 Claims

For teams that signed up **without** an agent code:
- The FSA enters the team's **exact primary email** (the email used to create it). Nothing about the team is shown until the email matches, so FSAs can't browse sign-ups.
- A claim is only possible within **30 days of the team's sign-up**, and only if the team has no FSA credited and no pending claim.
- The claim goes to the FSA's **City Lead** to approve or reject. The City Lead sees the FSA's lead history and activities for that church to help decide.
- While a claim is pending, nobody else can claim the team. If it's rejected, the team can be claimed again (within the 30 days).
- Pending claims older than 7 days are flagged to the Head of Sales.
- Approved claims are credited with all qualifying payments, including any made before approval.

### 12.6 Unassigned pool

- Teams that sign up without a code (social media, word of mouth, etc.) appear in an **unassigned pool**, with the "How did you hear about us?" answer and city.
- City Leads see the pool for their cities; the Head of Sales sees all of it.
- They can **assign** a team to an FSA for follow-up (e.g. helping during the trial). Assignment alone gives **no revenue credit**: the FSA only gets credit through an approved claim within the 30-day window.

### 12.7 Dashboards

Dashboards update as things happen (a payment in Qrono changes the CRM straight away). A nightly job saves a snapshot of each person's figures, so trends over time load quickly.

| Dashboard | Shows |
|---|---|
| **FSA** | Count of prospects in each stage (Lead, Trial, Paid, Lost, Cancelled, Churned); trials ending in the next 3 days; follow-ups due today; credited revenue this month and to date; trial-to-paid conversion rate; their agent code (easy to copy or share) |
| **City Lead** | The same figures for each of their FSAs and in total; a leaderboard; claims waiting for approval; unassigned sign-ups in their cities; FSAs with no activity logged in the last 7 days |
| **Head of Sales** | National totals and the same figures broken down by city and by City Lead; credited revenue by month; conversion and churn rates; the unassigned pool; ageing claims; Enterprise deals; sales-team management |

Every dashboard can be filtered by date range, and lists can be exported to CSV (City Lead and Head of Sales only).

### 12.8 The apps

- **CRM web** (crm.qrono.co.uk): mobile-first React app; every role uses it.
- **Qrono Sales** (Android, Expo, `apps/sales`): built for FSAs. Logging leads, activities, notes and follow-ups works **offline** and syncs when the phone is back online; each change carries an ID made on the phone, so sending it twice never adds it twice. Screens show the last copy the phone saw, so the app reads fine offline. **Starting a trial, making a claim, marking a lead lost or reopening it, and marking a follow-up done need a connection**, because Qrono has to check something first (for a trial or claim, that the church isn't already taken).
- **Distribution:** to start, the sales team installs an APK from an expo.dev download link (GitHub Actions → *Sales app build* → *preview*). Later it moves to the existing Google Play Console on a closed testing track (*production* build). See `apps/sales/README.md`.
- **Not yet built:** push notifications for follow-ups due (CRM006). For now follow-ups due show on the app's Home screen and the CRM dashboard.
- City Leads and the Head of Sales can use either.

### 12.9 Privacy

- Prospects' contact details are personal data under the **Nigeria Data Protection Act (NDPA)**. When logging a lead, the FSA ticks a box confirming the contact agreed to be contacted by Qrono.
- FSAs see only their own leads. City Leads see their FSAs' leads. Only the Head of Sales sees everything.
- Sales staff never see inside a church's Qrono team (events, members, comments). They see only what the CRM needs: name, contact, city, plan, subscription status, sign-up date and payments.
- Every attribution change, claim decision, trial extension and account change is logged.

### 12.10 User stories (CRM)

| Code | As a… | I want to… | So that… |
|---|---|---|---|
| CRM001 | Head of Sales | create City Lead and FSA accounts and place each FSA under a City Lead | the team structure is right from day one |
| CRM002 | Head of Sales | deactivate an account and reassign its leads | leavers lose access and no prospect is dropped |
| CRM003 | FSA | see and share my agent code | prospects can credit me when they sign up |
| CRM004 | FSA | log a church as a lead, even offline | I can record visits where there's no signal |
| CRM005 | FSA | record visits, calls and notes on a lead | I and my City Lead can see the history |
| CRM006 | FSA | set follow-up reminders and get a push notification when they're due | I don't forget to go back |
| CRM007 | FSA | start a 7-day trial for a church from its lead | I take the first step for them and I'm credited automatically |
| CRM008 | FSA | resend the set-password link to a church's contact | they can get started if they lost the email |
| CRM009 | FSA | claim a church that signed up without my code by entering its primary email | I'm credited for the work I did |
| CRM010 | FSA | mark a lead as lost, with a reason | my pipeline stays accurate |
| CRM011 | FSA | see my pipeline by stage, trials ending soon, follow-ups due and my credited revenue | I know what to work on today |
| CRM012 | City Lead | see each of my FSAs' pipelines and activity without asking them | I can coach the team without chasing updates in chat |
| CRM013 | City Lead | approve or reject claims from my FSAs | credit only goes to the agent who earned it |
| CRM014 | City Lead | assign an unassigned sign-up in my city to an FSA | trials get help from someone local |
| CRM015 | City Lead or Head of Sales | extend a church's trial | a promising prospect gets more time |
| CRM016 | Head of Sales | see national figures by city and City Lead | I know where sales are strong or weak |
| CRM017 | Head of Sales | move a team's credit from one FSA to another, with a reason | mistakes and disputes can be fixed, with a record |
| CRM018 | Head of Sales | set up an Enterprise deal with its campuses and send the invoice | large denominations can be onboarded |
| CRM019 | Head of Sales | issue a new agent code to an FSA | a misused code can be stopped |
| CRM020 | City Lead or Head of Sales | export lists to CSV | I can do my own analysis |
| CRM021 | Anyone in the sales team | see my commission statement for each month, payment by payment | I know what I've earned and why |
| CRM022 | City Lead | see my agents' commission statements | I can answer their questions |
| CRM023 | Head of Sales | see everyone's monthly commission, export it and mark each person's month as paid | payouts are easy and recorded |
| CRM024 | Head of Sales | record a refund made in Paystack | the commission on it is taken back on the next statement |
| CRM025 | Head of Sales | set commission percentages on an Enterprise deal | each deal is paid as agreed |

### 12.11 CRM data model

**SalesUser**: a member of Qrono's sales team.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `first_name`, `last_name` | text | |
| `email` | text, unique | Login |
| `phone` | text | |
| `password_hash` | text | |
| `role` | enum: `fsa`, `city_lead`, `head_of_sales` | |
| `reports_to_id` | → SalesUser, nullable | An FSA's City Lead, or a City Lead's Head of Sales. Empty for the Head of Sales. |
| `agent_code` | text, unique | Everyone in the sales team has one, since leaders sell too (12.2) |
| `status` | enum: `active`, `deactivated` | |
| `created_by` | → SalesUser | Head of Sales |

**City**
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `name`, `state` | text | e.g. Ibadan, Oyo |
| `city_lead_id` | → SalesUser, nullable | The one City Lead covering it. A City Lead can cover several cities. |

**Prospect**: a church or organisation in the pipeline.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `name` | text | |
| `denomination` | text, nullable | |
| `address` | text, nullable | |
| `city_id` | → City | |
| `contact_name`, `contact_email`, `contact_phone` | text, nullable | |
| `consent_confirmed_at` | timestamp, nullable | 12.9 |
| `owner_id` | → SalesUser, nullable | The FSA working it. Empty in the unassigned pool. |
| `stage` | enum: `lead`, `trial`, `paid`, `lost`, `cancelled`, `churned` | 12.4. Kept in step with the team's subscription automatically. |
| `lost_reason` | text, nullable | |
| `team_id` | → Team, nullable, unique | Set once a Qrono team exists |
| `source` | enum: `fsa`, `self_signup`, `enterprise` | |
| `client_id` | text, nullable | ID made on the phone when logged offline, so syncing never creates duplicates |
| `created_by` | → SalesUser, nullable | Empty for self sign-ups |

**Activity**: a visit, call, note or follow-up on a prospect.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `prospect_id` | → Prospect | |
| `author_id` | → SalesUser | |
| `type` | enum: `visit`, `call`, `note`, `follow_up` | |
| `body` | text, nullable | |
| `occurred_at` | timestamp | When it happened (may be earlier than sync time if logged offline) |
| `due_at`, `completed_at` | timestamp, nullable | For follow-ups |
| `client_id` | text, nullable | For offline sync |

**Attribution**: which FSA is credited for a team.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team, **unique** | One FSA per team |
| `fsa_id` | → SalesUser | |
| `method` | enum: `fsa_started`, `code`, `claim`, `enterprise` | 12.3 |
| `agent_code_used` | text, nullable | |
| `attributed_at` | timestamp | |
| `window_ends_at` | timestamp, nullable | `first_paid_at` + 12 months; set on first payment |

**AttributionChange**: log of every credit change by the Head of Sales (from FSA, to FSA, reason, who, when).

**Claim**
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `team_id` | → Team | At most one `pending` or `approved` claim per team |
| `fsa_id` | → SalesUser | |
| `status` | enum: `pending`, `approved`, `rejected`, `expired` | |
| `decided_by` | → SalesUser, nullable | City Lead (or Head of Sales) |
| `decided_at` | timestamp, nullable | |
| `decision_note` | text, nullable | |

**MetricSnapshot**: nightly figures per SalesUser (and per city and national), so dashboards can show trends quickly.
| Field | Type | Notes |
|---|---|---|
| `date` | date | |
| `scope` | enum: `fsa`, `city_lead`, `city`, `national` | |
| `scope_id` | ID, nullable | |
| `counts_by_stage` | JSON | |
| `credited_revenue_kobo` | int | |
| `trials_started`, `trials_converted` | int | |

**CommissionLine**: one person's commission on one payment (12.3, Commission).
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `payment_id` | → Payment | |
| `sales_user_id` | → SalesUser | |
| `share` | enum: `agent`, `city_lead`, `head_of_sales` | Someone who holds two shares on one payment gets two lines |
| `kind` | enum: `earned`, `clawback` | A clawback is negative and falls in the month the refund was recorded |
| `basis` | enum: `month_1`, `month_2`, `month_3_plus`, `annual`, `enterprise` | Which row of the table was used |
| `net_kobo` | int | The payment's net amount (after the payment fee and VAT) |
| `rate_bp` | int | Percentage in basis points (85% = 8500) |
| `amount_kobo` | int | |
| `month` | text | Statement month, `YYYY-MM`, Lagos time |

**CommissionPayout**: a person's month marked as paid by the Head of Sales (`month`, `sales_user_id`, `amount_kobo`, `marked_by`, `marked_at`).

Payment also records `kind` (`new`, `renewal`, `upgrade`), `fee_kobo` (the payment provider's fee), and `refunded_at` / `refunded_by`. EnterpriseAccount records the deal's three commission percentages.

**RetiredAgentCode**: codes that were replaced, so they're never issued again (12.2).

**AuditLog**: every sensitive CRM action (account changes, code reissues, claim decisions, trial extensions, attribution changes).

**How the CRM records connect**
```
SalesUser (Head of Sales)
  └─< SalesUser (City Lead) ──< City
        └─< SalesUser (FSA) ─┬─< Prospect ──< Activity
                             ├─< Attribution >── Team ──── Subscription
                             └─< Claim >── Team         └─< Payment
```

### 12.12 Build order

1. **Pricing and billing:** *(Built 7 December 2026.)* plans, payments (Flutterwave, moved to Paystack on 11 December 2026), trials, read-only, user limits, billing page, and the "How did you hear about us?" question with code entry. Lets Qrono charge whether or not the sales team is ready.
2. **CRM web, part 1:** sales accounts, agent codes, leads and activities, FSA-started trials, attribution, and the FSA dashboard. *Built 7 December 2026. The first Head of Sales (aniete@qrono.co.uk) is created by the database migration and sets a password with “Forgot password?”. Self sign-ups already appear in the CRM: in the agent's pipeline when they used a code, otherwise unassigned.*
3. **CRM web, part 2:** claims, the unassigned pool, City Lead and Head of Sales dashboards, Enterprise set-up, nightly snapshots, CSV export. *Built 7 December 2026, with trial extensions (up to 7 days at a time, decided 7 Dec 2026), credit changes by the Head of Sales, and the first-Enterprise reminder going to dolapo@qrono.co.uk. Enterprise renewals (the second year's invoice) and adding campuses mid-year are still to do.*
4. **Qrono Sales Android app**, with offline lead and activity logging. *Built 7 December 2026 (`apps/sales`). Handed out as an APK download link first (decided 7 Dec 2026), Google Play closed testing later. Push notifications for follow-ups (CRM006) are still to do.*
5. **Commission, 2027:** commission worked out on each payment, monthly statements, payouts marked paid, refunds and Enterprise percentages. *Built 10 December 2026. Commission this month also shows on the CRM dashboard and in the Qrono Sales app.*

---

## 13. Internal Console (Qrono staff)

*Planned 14 December 2026. All four phases are built: sign-in, the audit log, search, the Team, Person, Payments, Operations, Numbers, Data requests and Staff pages, the safe actions, support access and view as customer.*

The Console is Qrono's back office: the place where Qrono's own staff find a customer, see where their account stands, and fix things for them. It runs at **console.qrono.co.uk**, separate from the customer app and from the sales CRM.

### 13.1 Decisions

- **A separate app** at console.qrono.co.uk, not part of the CRM. The CRM is for the sales team, and sales staff never see inside a church's team (12.9). The Console reaches much further, so it gets its own logins and a stricter door.
- **Built in-house** on the existing stack: a React + Vite app, routes under `/api/console` on the same API Worker, and the same D1 database. Off-the-shelf admin tools were ruled out: D1 can't be connected to directly, they're paid per seat, and customer data would leave Cloudflare.
- **The product owner is the only user at launch.** Staff roles are built in from the start, so adding a person later means creating their account, not building anything.
- **Customer content is closed by default.** Staff see account data (plan, members, usage, payments, what was sent). Agendas, chat, comments and broadcasts can only be seen with time-limited support access (13.4).

### 13.2 Staff and roles

Staff have **Console accounts** (StaffUser), separate from customer accounts and from CRM accounts. A person can hold several roles.

| Role | Can |
|---|---|
| **Owner** | Everything below, plus creating and removing staff accounts and changing their roles |
| **Support** | Search and view teams and users; resend emails (verification, invites, set-password links); revoke a user's sign-ins; open support access (13.4) |
| **Billing** | Everything Support can view, plus payments and webhooks; re-check a payment with Paystack; extend a trial or a paid period; give a free plan for a set time; record a refund |
| **Ops** | Webhook, job, email and push health; end a live event that's stuck; re-run a background job |

At launch only the Owner account exists (the product owner, dolapo@qrono.co.uk).

### 13.3 Security

> **For now (decided 14 December 2026):** while the Owner is the only user, Cloudflare Access and two-step sign-in are **switched off**; staff sign in with email and password. Both are built and come back with a setting. **Turn them back on by 14 March 2027, or as soon as 5 staff can sign in, whichever comes first.** The Owner sees this on the Console's Home, and the product owner gets a weekly reminder email from then until both are on.

- **A door before the door.** Cloudflare Access (Zero Trust, free for up to 50 people) sits in front of console.qrono.co.uk, so only listed staff emails ever reach the login page.
- **Two-step sign-in is required:** email and password, then a code from an authenticator app (TOTP). Recovery codes are shown once when it's set up.
- **Short sessions:** sign-ins last 12 hours, and end after 30 minutes without use. Removing a staff account ends its sessions straight away.
- **Every action is recorded** in a staff audit log that can't be edited or deleted from the Console: who, what, on which team or user, the reason they typed, before and after, and when. Viewing a team or user is recorded too.
- **Actions use Qrono's own code paths**, the same functions a customer's click runs (for example, applying a payment or extending a trial), never hand edits to the database. Every action asks for a reason.
- **"View as customer" is read-only.** It shows what a team's Approver would see, with a banner, nothing can be changed, and it's recorded. Staff never sign in as a customer.
- The Console's API routes check the staff session and role on every call; nothing is trusted from the browser.

### 13.4 Support access to customer content

- Seeing inside a team (event agendas, chat, task comments, broadcasts) needs **support access**: the staff member chooses the team, types a reason (for example a support request) and picks how long, **up to 24 hours**.
- It's recorded in the audit log, and the team's **Approvers get an Inbox note** saying Qrono support looked at their team, when and why (see 14, open question 18).
- Access ends by itself when the time is up, and can be ended early.
- Payment card details are never visible: Paystack holds them, not Qrono.
- This follows the **Nigeria Data Protection Act (NDPA)**: access to personal data is limited to what the task needs, has a purpose, and leaves a record.

### 13.5 Screens

| Screen | Shows | Actions |
|---|---|---|
| **Search** | One box for a team name, a person's email or name, an event, a Paystack reference or a payment ID; recent searches | |
| **Team** | Name, type, city, sign-up date and how they heard about Qrono; plan, status (trial, active, past due, read-only), renewal or trial end, payment method; people used out of the limit; members and pending invites; events by status (counts, names and dates only); payments; billing emails sent; the credited sales agent; the audit history for this team | Extend trial or period, give a free plan, resend an invite, view as customer, open support access |
| **User** | Name, email (verified or not), teams and roles, recent sign-ins, devices for push, emails sent to them | Resend verification, send a password-reset link, revoke sign-ins |
| **Payments** | Payments by day; checkouts still pending; payments that didn't match a team; every webhook from Paystack with what Qrono did about it | Re-check a payment with Paystack (and apply it if it went through), record a refund |
| **Operations** | Live events that look stuck (live past their end time, or no activity); when each background job last ran; emails and push notifications that failed | End a stuck event, re-run a job |
| **Numbers** | Sign-ups, trials started and converted, paying teams by plan, monthly recurring revenue, cancellations, from the nightly snapshots | |
| **Staff** *(Owner)* | Staff accounts, roles and last sign-in; the full audit log | Add, change or remove staff |

### 13.6 User stories (Console)

| Code | As a… | I want to… | So that… |
|---|---|---|---|
| CON001 | Staff member | find a team, person, event or payment from one search box | I can help a customer quickly |
| CON002 | Staff member | see a team's plan, status, usage, members, payments and emails on one page | I understand their situation without asking them |
| CON003 | Staff member | see what a team's Approver sees, without changing anything | I can follow what the customer describes |
| CON004 | Support | resend a verification, invite or set-password email, or a password-reset link | a customer who lost an email can get in |
| CON005 | Support | revoke a user's sign-ins | a lost or shared device stops having access |
| CON006 | Support | open time-limited support access to a team's events and chat, with a reason | I can fix a problem inside their program, and they know I looked |
| CON007 | Billing | re-check a payment with Paystack and apply it if it went through | a customer who paid but wasn't upgraded gets access |
| CON008 | Billing | extend a trial or a paid period, or give a free plan for a set time, with a reason | goodwill and special deals are possible and recorded |
| CON009 | Billing | see pending, failed and unmatched payments and every Paystack webhook | nothing gets stuck unnoticed |
| CON010 | Ops | see live events that look stuck and end them | a forgotten event doesn't stay live for days |
| CON011 | Ops | see when each background job last ran and what failed to send | I notice problems before customers do |
| CON012 | Owner | see sign-ups, trial conversion, revenue and cancellations | I know how Qrono is doing |
| CON013 | Owner | add staff, give them roles, and remove them | the right people have the right access |
| CON014 | Owner | see every staff action in an audit log | the team is accountable and customers are protected |
| CON015 | Owner | handle a customer's request to export or delete their data | Qrono meets the NDPA |

### 13.7 Data model (Console)

**StaffUser**: a member of Qrono's own staff.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `first_name`, `last_name` | text | |
| `email` | text, unique | Login; must also be on the Cloudflare Access list |
| `password_hash` | text | |
| `totp_secret` | text, encrypted | For two-step sign-in |
| `recovery_codes_hash` | text | One-time codes, stored as hashes |
| `roles` | set: `owner`, `support`, `billing`, `ops` | |
| `status` | enum: `active`, `removed` | |
| `last_sign_in_at` | timestamp, nullable | |

**StaffSession**: a signed-in Console session (`staff_user_id`, `expires_at`, `last_used_at`, `ip`, `user_agent`).

**StaffAuditLog**: every staff action and view. Never edited or deleted from the Console.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `staff_user_id` | → StaffUser | |
| `action` | text | e.g. `team.view`, `trial.extend`, `payment.recheck`, `support_access.open` |
| `subject_type`, `subject_id` | text | The team, user, event or payment |
| `reason` | text, nullable | Required for every action that changes something |
| `before`, `after` | JSON, nullable | What changed |
| `created_at` | timestamp | |

**SupportAccess**: a time-limited window into one team's content.
| Field | Type | Notes |
|---|---|---|
| `id` | ID | |
| `staff_user_id` | → StaffUser | |
| `team_id` | → Team | |
| `reason` | text | |
| `starts_at`, `ends_at` | timestamp | At most 24 hours apart |
| `ended_early_at` | timestamp, nullable | |

### 13.8 Build order

0. **Foundations:** StaffUser with the Owner account, two-step sign-in, sessions, Cloudflare Access on console.qrono.co.uk, the staff audit log, and the empty Console app deploying from GitHub Actions. *Built 14 December 2026 (`apps/console`, `/api/console`). The Console stays shut until Cloudflare Access is set up (docs/DEPLOYMENT.md).*
1. **Seeing:** search, the Team and User pages, Payments, and Operations (read only). *Built 14 December 2026, with the Staff page. Each page shows only to the roles that use it (Payments: Billing; Operations: Ops; Staff and the audit log: Owners). Every search and every Team or Person page opened is recorded. Background jobs now record each run in `job_runs` for Operations.*
2. **Safe actions:** resend emails, revoke sign-ins, re-check a payment, extend a trial or period, give a free plan, end a stuck event. Each asks for a reason and is recorded. *Built 14 December 2026: resend an invite (with a fresh link), resend verification, send a password-reset link, sign someone out everywhere (Support); extend a trial or paid period, give Starter or Standard free for up to a year, re-check a Paystack reference (Billing); end an event still live an hour after its end (Ops). Not yet: re-running a job, failed-email and push logs (Qrono doesn't keep a send log yet), and recording refunds (still done from the CRM).*
3. **Deeper access:** view as customer, support access (13.4), the Numbers page, and NDPA data export and deletion requests. *Built 14 December 2026.*
   - **Support access** (Support): 1 to 24 hours, with a reason, for the staff member who opened it only. The team's Admins get an Inbox note (and an email, since the web app has no Inbox) saying who, for how long and why. It ends by itself or early; an Owner can end anyone's.
   - **View as customer** is a read-only view inside the Console of the team's events and each program (stages, items, people, comments, broadcasts), with a banner. It needs your own open support access, and every page opened is recorded. Staff never sign in as the customer.
   - **Numbers** (Owners): monthly recurring revenue, paying teams by plan, trial conversion (self sign-ups whose trial ended in the last 90 days), teams leaving, new teams and first payments per week (12 weeks), money in per month, and the CRM's latest pipeline snapshot. Worked out live from accounts and payments.
   - **Data requests** (Owners): from a person's page, download a JSON copy of everything Qrono holds about them, or delete their account (the same deletion as Settings, typing their email to confirm). Each records how they asked. A deletion waits while they're the last Admin of a team with other people. The Data requests page lists them with a 30-day due date.

---

## 14. Open questions & gaps

1. ~~**Admin split**~~: *Resolved.* There is no super admin; the Approver fills that role (see 6.1).
2. ~~**Permissions matrix**~~: *Resolved* (see 6.1).
3. ~~**Personas**~~: *Set aside.* The primary persona is the event coordinator, based on the product owner's own experience (see 4).
4. ~~**Story codes**~~: *Resolved* (QR032–QR037).
5. ~~**One-time upgrade price**~~: *Removed.* Replaced by subscription plans (section 11).
6. ~~**Pricing tiers**~~: *Resolved.* Trial, Starter, Standard and Enterprise (section 11.1).
7. ~~**Broadcasts**~~: *Resolved.* Stories QR038–QR042; Snooze lasts 3 minutes; broadcasts are sent by push; QR039 is in v1.
8. ~~**Unregistered participants**~~: *Resolved.* Notified by email, with access through a personal link to the mobile web view that expires after the event. They can acknowledge or decline there but get no broadcasts (QR044–QR046).
9. ~~**Ideas not yet specified**~~: *Moved to Later* (see section 15).
10. ~~**Platform split**~~: *Resolved.* Creating and editing events, signing up, team management and billing are web only. Approving events works on both web and mobile (see 1.1).
11. ~~**Command centre screen**~~: *Resolved.* It is for people on stage and backstage, not the audience, though the audience may glimpse it (see 1.1).
12. ~~**SMS provider**~~: *Resolved.* Not needed in v1. Invites are by email and shareable link; text invites (QR008) move to Later.
13. ~~**Email in beta**~~: *Resolved.* Keep Cloudflare Email Service for launch, beta and all.
14. **Defaults assumed, to confirm:** monthly and yearly cycles for Starter and Standard; no card for the trial and read-only after it; trial on Standard limits; guests not counted toward user limits; 3-day grace period after a failed renewal. *(Payment provider resolved: **Paystack**, in its own business on the Paystack login; Flutterwave was used until 11 December 2026.)*
15. ~~**Commission**~~: *Resolved (10 December 2026).* The structure for January to December 2027 is in 12.3, and the CRM works it out with monthly statements.
16. ~~**City Lead coverage**~~: *Resolved.* A City Lead can cover several cities; a city has at most one City Lead. City Leads and the Head of Sales can also sell (12.1).
17. ~~**Enterprise campus overview**~~: *Resolved for v1.* No head-office overview yet; it moves to Later, and Qrono sends a reminder when the first Enterprise account is activated (11.6).
18. ~~**Telling a church about support access**~~: *Built as proposed (14 December 2026):* the team's Approvers get an Inbox note and an email saying who looked, for how long and why.
19. **Console domain and access list:** console.qrono.co.uk, with Cloudflare Access allowing only listed staff emails. *(Proposed 14 December 2026.)*

---

## 15. Later (not in v1)

- Screen-only event mode
- Custom countdown video for an event
- Exclusive early access programme
- Multi-stage events: breakouts and parallel programs across several halls (section 8), including broadcasts to one stage
- More complex approval mandates (e.g. "At least 2 to sign", signing order)
- Team invites by text message (QR008), with an SMS provider that delivers well in Nigeria (e.g. Termii)
- Paying commission out from inside Qrono (v1 shows statements; payouts happen outside)
- The commission structure from January 2028
- An Enterprise head-office view across all campuses (to be planned when the first Enterprise account is activated)
- Self-service Enterprise sign-up
- An iPhone version of the Qrono Sales app
- Console: a second staff member's approval for the riskiest actions (deleting a team, refunds over a set amount)
- Console: customer support inbox (tickets) linked to teams

---

## Appendix A — Reference events studied

| Type | Organisation | Tasks |
|---|---|---|
| Exhibition / Virtual | Intermac Consulting (Digital Pay Expo) | 18 (18 participants) |
| Conference | Nigerian Bar Association | 30 |
| Conference | Nigerian Institute of Chartered Arbitrators | 28 |
| Conference | NACADA | 36 |
| AGM | Telkom | 8 |
| Conference | WISCAR, Datafest Africa, JCI, ASA, Nigeria Innovation Summit, NABCA, TEDxOAU | — |
| Virtual conference | Wiley | — |

## Appendix B — Brand inspiration

- "Teach us to live well! Teach us to live wisely and well!" (Psalm 90:12, MSG)
- "There's an opportune time to do things, a right time for everything on the earth" (Ecclesiastes 3:1, MSG)
