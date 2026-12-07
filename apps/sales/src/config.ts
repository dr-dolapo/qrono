/** The sales CRM. Its API lives under /api/crm on the same address. */
const DEFAULT_CRM_URL = "https://crm.qrono.co.uk";

/** Uses the live CRM unless EXPO_PUBLIC_CRM_URL is set (e.g. in apps/sales/.env to point at a local API). */
export const CRM_URL = (process.env.EXPO_PUBLIC_CRM_URL || DEFAULT_CRM_URL).replace(/\/+$/, "");

/** The sign-up page churches use, for sharing an agent code. */
export const SIGNUP_URL = "https://app.qrono.co.uk/signup";
