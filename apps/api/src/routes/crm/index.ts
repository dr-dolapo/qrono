import { Hono } from "hono";
import { loadSalesSession, type CrmEnv } from "../../crm/session";
import { crmAuth, crmPeople } from "./accounts";
import { crmClaims } from "./claims";
import { crmCommission } from "./commission";
import { crmEnterprise } from "./enterprise";
import { crmPipeline } from "./pipeline";
import { crmReports } from "./reports";

/** The field sales CRM's API, at /api/crm (PRD §12). Used by crm.qrono.co.uk and the Qrono Sales app. */
export const crm = new Hono<CrmEnv>()
  .use(loadSalesSession)
  .route("/auth", crmAuth)
  .route("/", crmPeople)
  .route("/", crmPipeline)
  .route("/", crmClaims)
  .route("/", crmReports)
  .route("/", crmEnterprise)
  .route("/", crmCommission);
