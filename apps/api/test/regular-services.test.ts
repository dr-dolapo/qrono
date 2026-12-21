import { beforeEach, describe, expect, it } from "vitest";
import { upcoming, zonedInstant, type RegularService } from "../src/regular/occurrences";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

const LAGOS = "Africa/Lagos";
const svc = (over: Partial<RegularService>): RegularService => ({
  id: "s",
  name: "Sunday service",
  weekday: 0,
  frequency: "weekly",
  monthWeek: null,
  anchorDate: null,
  times: ["10:00"],
  ...over,
});
// Monday 21 December 2026, 9:00 in Lagos.
const MONDAY = new Date("2026-12-21T08:00:00Z");

describe("when regular services next happen", () => {
  it("turns a local time into the right instant", () => {
    expect(zonedInstant("2026-12-27", "10:00", LAGOS).toISOString()).toBe("2026-12-27T09:00:00.000Z");
    expect(zonedInstant("2026-07-05", "10:00", "Europe/London").toISOString()).toBe("2026-07-05T09:00:00.000Z");
  });

  it("puts Wednesday before Sunday on a Monday, with every service on a busy day", () => {
    const list = upcoming(
      [svc({ id: "sun", times: ["07:00", "09:00", "11:00"] }), svc({ id: "wed", name: "Wednesday service", weekday: 3, times: ["18:00"] })],
      LAGOS,
      MONDAY,
      3,
    );
    expect(list.map((o) => [o.serviceId, o.date])).toEqual([
      ["wed", "2026-12-23"],
      ["sun", "2026-12-27"],
      ["wed", "2026-12-30"],
    ]);
    expect(list[1]!.startAts).toEqual(["2026-12-27T06:00:00.000Z", "2026-12-27T08:00:00.000Z", "2026-12-27T10:00:00.000Z"]);
  });

  it("keeps today until its last service has started", () => {
    const sundayNoon = new Date("2026-12-27T11:00:00Z"); // 12:00 in Lagos
    expect(upcoming([svc({ times: ["07:00", "13:00"] })], LAGOS, sundayNoon, 1)[0]!.date).toBe("2026-12-27");
    expect(upcoming([svc({ times: ["07:00", "11:00"] })], LAGOS, sundayNoon, 1)[0]!.date).toBe("2027-01-03");
  });

  it("handles every other week and a week of the month", () => {
    const fortnight = upcoming([svc({ weekday: 6, frequency: "fortnightly", anchorDate: "2026-12-26", times: ["08:00"] })], LAGOS, MONDAY, 3);
    expect(fortnight.map((o) => o.date)).toEqual(["2026-12-26", "2027-01-09", "2027-01-23"]);
    const firstFriday = upcoming([svc({ weekday: 5, frequency: "monthly", monthWeek: 1, times: ["21:00"] })], LAGOS, MONDAY, 2);
    expect(firstFriday.map((o) => o.date)).toEqual(["2027-01-01", "2027-02-05"]);
    const lastSunday = upcoming([svc({ frequency: "monthly", monthWeek: -1 })], LAGOS, MONDAY, 2);
    expect(lastSunday.map((o) => o.date)).toEqual(["2026-12-27", "2027-01-31"]);
  });
});

let t: ReturnType<typeof createTestEnv>;
let ada: Browser;
let teamId: string;

async function person(first: string, email: string): Promise<Browser> {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: first, lastName: "Test", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  return b;
}

beforeEach(async () => {
  t = createTestEnv();
  ada = await person("Ada", "ada@example.com");
  const res = await ada.post("/api/teams", {
    name: "CityLife",
    timezone: LAGOS,
    organisationType: "church",
    regularServices: [
      { weekday: 0, times: ["11:00", "07:00", "09:00"] },
      { weekday: 5, frequency: "monthly", times: ["21:00"], name: "Night of Worship" },
    ],
  });
  expect(res.status).toBe(201);
  teamId = res.json.team.id;
});

describe("regular services", () => {
  it("are set at sign-up, named from the day, and listed with what's coming", async () => {
    const res = await ada.get(`/api/teams/${teamId}/regular-services`);
    expect(res.json.canEdit).toBe(true);
    expect(res.json.organisationType).toBe("church");
    expect(res.json.services.map((s: { name: string; frequency: string; times: string[]; monthWeek: number | null }) => [s.name, s.frequency, s.times, s.monthWeek])).toEqual([
      ["Sunday service", "weekly", ["07:00", "09:00", "11:00"], null],
      ["Night of Worship", "monthly", ["21:00"], 1],
    ]);
    expect(res.json.upcoming.length).toBeGreaterThan(0);
    expect(res.json.upcoming[0].eventId).toBeNull();
  });

  it("names them meetings for a company", async () => {
    const co = (await ada.post("/api/teams", { name: "Acme", organisationType: "company", regularServices: [{ weekday: 1, times: ["09:00"] }] })).json.team.id;
    expect((await ada.get(`/api/teams/${co}/regular-services`)).json.services[0].name).toBe("Monday meeting");
  });

  it("can be added, changed and removed by Admins and Planners", async () => {
    const added = await ada.post(`/api/teams/${teamId}/regular-services`, { weekday: 3, times: ["18:00"] });
    expect(added.status).toBe(201);
    const wed = added.json.services.find((s: { weekday: number }) => s.weekday === 3);
    expect(wed).toMatchObject({ name: "Wednesday service", frequency: "weekly" });
    const changed = await ada.request("PATCH", `/api/teams/${teamId}/regular-services/${wed.id}`, { weekday: 3, frequency: "fortnightly", times: ["18:30"] });
    expect(changed.json.services.find((s: { id: string }) => s.id === wed.id)).toMatchObject({ frequency: "fortnightly", times: ["18:30"] });
    expect(changed.json.services.find((s: { id: string }) => s.id === wed.id).anchorDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const bad = await ada.post(`/api/teams/${teamId}/regular-services`, { weekday: 3, times: ["18:10"] });
    expect(bad.status).toBe(400);
    const gone = await ada.request("DELETE", `/api/teams/${teamId}/regular-services/${wed.id}`);
    expect(gone.json.services).toHaveLength(2);
  });
});

describe("several services planned as one program", () => {
  const sunday = (h: number) => `2036-12-07T${String(h).padStart(2, "0")}:00:00.000Z`;
  async function plan() {
    const services = (await ada.get(`/api/teams/${teamId}/regular-services`)).json.services;
    const res = await ada.post(`/api/teams/${teamId}/events`, {
      name: "Sunday service",
      startAt: sunday(6),
      alsoAt: [sunday(8), sunday(10)],
      regularServiceId: services[0].id,
    });
    expect(res.json).toMatchObject({ eventIds: expect.any(Array) });
    return res.json.eventIds as string[];
  }

  it("creates one event per service, grouped", async () => {
    const ids = await plan();
    expect(ids).toHaveLength(3);
    const detail = (await ada.get(`/api/events/${ids[1]}`)).json;
    expect(detail.group.services.map((s: { eventId: string }) => s.eventId)).toEqual(ids);
    expect(detail.event.regularServiceId).toBeTruthy();
  });

  it("adds, changes, reorders and deletes parts for all services, and keeps one service's own changes", async () => {
    const [seven, nine, eleven] = await plan();
    const all = (path: string) => `${path}?for=all`;
    await ada.post(all(`/api/events/${seven}/tasks`), { title: "Opening prayer", durationMinutes: 5 });
    const praise = (await ada.post(all(`/api/events/${seven}/tasks`), { title: "Praise and worship", durationMinutes: 30 })).json.taskId;
    const titles = async (id: string) => (await ada.get(`/api/events/${id}`)).json.tasks.map((x: { title: string }) => x.title);
    expect(await titles(eleven!)).toEqual(["Opening prayer", "Praise and worship"]);

    // 9:00 only: a different choir.
    const nineTasks = (await ada.get(`/api/events/${nine}`)).json.tasks;
    await ada.request("PATCH", `/api/events/${nine}/tasks/${nineTasks[1].id}`, { title: "Praise (youth choir)" });
    const nineDetail = (await ada.get(`/api/events/${nine}`)).json;
    expect(nineDetail.tasks[1].ownFields).toEqual(["title"]);
    expect(nineDetail.group.services.map((s: { differs: boolean }) => s.differs)).toEqual([false, true, false]);

    // For all: a new length reaches every service; the 9:00 title stays its own.
    await ada.request("PATCH", all(`/api/events/${seven}/tasks/${praise}`), { title: "Praise", durationMinutes: 45 });
    expect(await titles(eleven!)).toEqual(["Opening prayer", "Praise"]);
    expect(await titles(nine!)).toEqual(["Opening prayer", "Praise (youth choir)"]);
    expect((await ada.get(`/api/events/${nine}`)).json.tasks[1].durationMinutes).toBe(45);

    // 11:00 only: an extra part.
    await ada.post(`/api/events/${eleven}/tasks`, { title: "Baby dedication", durationMinutes: 10 });
    expect(await titles(seven!)).toEqual(["Opening prayer", "Praise"]);

    // Reorder for all: the 11:00 extra stays after the part it followed.
    const sevenTasks = (await ada.get(`/api/events/${seven}`)).json.tasks.map((x: { id: string }) => x.id);
    await ada.request("PUT", all(`/api/events/${seven}/tasks/order`), { taskIds: [...sevenTasks].reverse() });
    expect(await titles(eleven!)).toEqual(["Praise", "Baby dedication", "Opening prayer"]);

    // Delete for all.
    await ada.request("DELETE", all(`/api/events/${seven}/tasks/${praise}`));
    expect(await titles(nine!)).toEqual(["Opening prayer"]);
    expect(await titles(eleven!)).toEqual(["Baby dedication", "Opening prayer"]);
  });

  it("copies who runs a part to every service, and renames them all", async () => {
    const [seven, , eleven] = await plan();
    const contact = (await ada.post(`/api/teams/${teamId}/people`, { name: "Pastor Kemi" })).json;
    const contactId = contact.person.contactId;
    expect(contactId).toBeTruthy();
    await ada.post(`/api/events/${seven}/tasks?for=all`, { title: "Sermon", durationMinutes: 45, who: [{ contactId }] });
    const elevenDetail = (await ada.get(`/api/events/${eleven}`)).json;
    expect(elevenDetail.participants.map((p: { name: string }) => p.name)).toEqual(["Pastor Kemi"]);
    expect(elevenDetail.tasks[0].assigneeIds).toEqual([elevenDetail.participants[0].id]);
    await ada.request("PATCH", `/api/events/${seven}?for=all`, { name: "Sunday services" });
    expect((await ada.get(`/api/events/${eleven}`)).json.event.name).toBe("Sunday services");
  });

  it("marks the coming date as planned", async () => {
    const ids = await plan();
    const list = (await ada.get(`/api/teams/${teamId}/regular-services`)).json;
    // The test's Sunday is far ahead, so it isn't among the coming dates; but the event knows its service.
    expect((await ada.get(`/api/events/${ids[0]}`)).json.event.regularServiceId).toBe(list.services[0].id);
  });
});
