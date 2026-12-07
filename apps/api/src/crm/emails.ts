import { layout, type OutgoingEmail } from "../mail";

type Email = Omit<OutgoingEmail, "to">;

export const ROLE_NAMES = { fsa: "Field Sales Agent", city_lead: "City Lead", head_of_sales: "Head of Sales" } as const;

function email(subject: string, heading: string, body: string, button: string, link: string, footer: string, details: string[] = []): Email {
  return {
    subject,
    text: [body, ...(details.length ? ["", ...details.map((d) => `- ${d}`)] : []), "", link, "", footer].join("\n"),
    html: layout(heading, body, button, link, footer, details),
  };
}

/** A new sales account: choose a password (link valid 7 days). */
export function salesWelcomeEmail(firstName: string, invitedBy: string, role: keyof typeof ROLE_NAMES, agentCode: string, link: string): Email {
  return email(
    "Your Qrono sales account",
    `Welcome to the Qrono sales team, ${firstName}`,
    `${invitedBy} has made you a Qrono ${ROLE_NAMES[role]}. Choose a password to start using the sales CRM on your phone or computer.`,
    "Choose a password",
    link,
    "This link works for 7 days. If you weren't expecting it, you can ignore this email.",
    [`Your agent code: ${agentCode}`, "Give it to churches when they sign up, so you're credited for them."],
  );
}

export function salesResetEmail(firstName: string, link: string): Email {
  return email(
    "Reset your Qrono sales password",
    "Choose a new password",
    `Hi ${firstName}, use the link below to choose a password for the Qrono sales CRM.`,
    "Choose a password",
    link,
    "This link works for 1 hour. If you didn't ask for it, you can ignore this email; your password won't change.",
  );
}

/** QR (PRD §12.4): an FSA started a trial for the church; its contact sets a password and takes over as Admin. */
export function contactSetupEmail(contactFirst: string, agentName: string, teamName: string, trialEnds: string, link: string): Email {
  return email(
    `${teamName} is ready on Qrono`,
    `Welcome to Qrono, ${contactFirst}`,
    `${agentName} from Qrono has set up ${teamName} for you, with a free 7-day trial until ${trialEnds}. Choose a password to start planning your programs. You'll be the team's Admin.`,
    "Choose a password",
    link,
    "This link works for 7 days. If you weren't expecting this email, you can ignore it.",
  );
}

/** The contact already had a Qrono account: the new team is waiting when they log in. */
export function contactExistingEmail(contactFirst: string, agentName: string, teamName: string, trialEnds: string, link: string): Email {
  return email(
    `${teamName} is ready on Qrono`,
    `${teamName} is ready, ${contactFirst}`,
    `${agentName} from Qrono has set up ${teamName} for you, with a free 7-day trial until ${trialEnds}. Log in with your usual Qrono account: you're the team's Admin.`,
    "Open Qrono",
    link,
    "If you weren't expecting this email, you can ignore it.",
  );
}

export function contactReminderEmail(contactFirst: string, teamName: string, link: string): Email {
  return email(
    `Reminder: choose a password for ${teamName} on Qrono`,
    "Your Qrono team is waiting",
    `Hi ${contactFirst}, ${teamName}'s free Qrono trial has started, but you haven't chosen a password yet. Choose one to start planning.`,
    "Choose a password",
    link,
    "If you weren't expecting this email, you can ignore it.",
  );
}
