import { layout, type OutgoingEmail } from "../mail";

type Email = Omit<OutgoingEmail, "to">;

/** ₦4,500 */
export function naira(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

/** "Monday 14 December 2026" in the team's time zone. */
export function longDate(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** "Starter: up to 4 people, ₦4,500 a month or ₦49,850 a year" */
export function planLine(p: { name: string; user_limit: number; monthly_price_kobo: number | null; annual_price_kobo: number | null }): string {
  return `${p.name}: up to ${p.user_limit} people, ${naira(p.monthly_price_kobo ?? 0)} a month or ${naira(p.annual_price_kobo ?? 0)} a year`;
}

const cycleWord = (cycle: "monthly" | "annual") => (cycle === "monthly" ? "monthly" : "yearly");
const FOOTER = "You're getting this because you're an Admin of this team on Qrono.";

function email(subject: string, heading: string, body: string, button: string, link: string, details: string[] = []): Email {
  return {
    subject,
    text: [body, ...(details.length ? ["", ...details.map((d) => `- ${d}`)] : []), "", link, "", FOOTER].join("\n"),
    html: layout(heading, body, button, link, FOOTER, details),
  };
}

/** QR049: two days before, and on the last day of, the trial. */
export function trialEndingEmail(teamName: string, endsOn: string, lastDay: boolean, link: string, planLines: string[]): Email {
  const body = lastDay
    ? `Today is the last day of ${teamName}'s free Qrono trial. Choose a plan to keep planning events without a break. Everything you've made stays.`
    : `${teamName}'s free Qrono trial ends on ${endsOn}. Choose a plan before then to keep planning events without a break.`;
  return email(
    lastDay ? `Last day of your Qrono trial` : `Your Qrono trial ends on ${endsOn}`,
    lastDay ? "Your trial ends today" : "Your trial ends soon",
    body,
    "Choose a plan",
    link,
    planLines,
  );
}

export function trialEndedEmail(teamName: string, link: string): Email {
  return email(
    `Your Qrono trial has ended`,
    "Your trial has ended",
    `${teamName}'s free trial has ended, so the team is read-only for now: you can still see everything, but not plan or run new events. Choose a plan to carry on where you left off.`,
    "Choose a plan",
    link,
  );
}

/** Pay-by-link teams: 7 days before each renewal. */
export function renewalDueEmail(teamName: string, planName: string, cycle: "monthly" | "annual", amountKobo: number, dueOn: string, link: string): Email {
  return email(
    `Qrono renewal due on ${dueOn}`,
    "Your renewal is coming up",
    `${teamName}'s Qrono ${planName} plan (${cycleWord(cycle)}) renews on ${dueOn}. Pay ${naira(amountKobo)} by card, bank transfer or USSD from the Billing page.`,
    "Pay now",
    link,
  );
}

/** QR057: a renewal wasn't paid. */
export function paymentOverdueEmail(teamName: string, readOnlyOn: string, link: string): Email {
  return email(
    `Action needed: ${teamName}'s Qrono payment`,
    "We didn't receive your renewal",
    `${teamName}'s Qrono renewal hasn't been paid. Pay by ${readOnlyOn} to keep planning events; after that the team becomes read-only until it's paid. Nothing is deleted.`,
    "Pay now",
    link,
  );
}

export function receiptEmail(teamName: string, planName: string, cycle: "monthly" | "annual", amountKobo: number, paidOn: string, nextDate: string, link: string): Email {
  return email(
    `Receipt: Qrono ${planName} for ${teamName}`,
    "Thank you for your payment",
    `We've received ${naira(amountKobo)} for ${teamName}'s Qrono ${planName} plan (${cycleWord(cycle)}).`,
    "View billing",
    link,
    [`Paid on ${paidOn}`, `Paid up until ${nextDate}`, "Tend Technologies Limited, trading as Qrono"],
  );
}
