import { Hono } from "hono";
import { loadSalesSession, type CrmEnv } from "../../crm/session";
import { crmAuth, crmPeople } from "./accounts";
import { crmPipeline } from "./pipeline";

/** The field sales CRM's API, at /api/crm (PRD §12). Used by crm.qrono.co.uk and the Qrono Sales app. */
export const crm = new Hono<CrmEnv>().use(loadSalesSession).route("/auth", crmAuth).route("/", crmPeople).route("/", crmPipeline);
