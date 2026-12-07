/**
 * What the Events timeline shows on each card beyond the basics (web and mobile):
 *  - faces: the first few people on the program, for the little stack of avatars;
 *  - myPart: the viewer's own part ("You're on: Keynote"), the next one still to come,
 *    or their first one once everything is done;
 *  - ran: when a finished event actually started and ended, for "Ran 2 h 08 min · 8 min over".
 *
 * One query per kind for the whole list (event ids go in as a JSON array, so there's
 * no limit on how many), rather than one per event.
 */
export interface ListExtras {
  faces: string[];
  myPart: { title: string; count: number } | null;
  ran: { startAt: string; endAt: string } | null;
}

const FACES = 4;

export async function listExtras(db: D1Database, eventIds: string[], userId: string): Promise<Map<string, ListExtras>> {
  const out = new Map<string, ListExtras>(eventIds.map((id) => [id, { faces: [], myPart: null, ran: null }]));
  if (eventIds.length === 0) return out;
  const ids = JSON.stringify(eventIds);

  const [people, mine, ran] = await Promise.all([
    // People in the order they were added, so the faces don't shuffle between visits.
    db
      .prepare(
        `SELECT p.event_id, COALESCE(TRIM(u.first_name || ' ' || u.last_name), p.guest_name) AS name
           FROM event_participants p LEFT JOIN users u ON u.id = p.user_id
          WHERE p.event_id IN (SELECT value FROM json_each(?))
          ORDER BY p.event_id, p.created_at, p.id`,
      )
      .bind(ids)
      .all<{ event_id: string; name: string | null }>(),
    // My parts, unfinished ones first, then in program order.
    db
      .prepare(
        `SELECT k.event_id, k.title
           FROM task_assignments a
           JOIN tasks k ON k.id = a.task_id
           JOIN event_participants p ON p.id = a.participant_id AND p.user_id = ?
          WHERE k.event_id IN (SELECT value FROM json_each(?))
          ORDER BY k.event_id, (k.status IN ('done', 'skipped')), k.planned_start_at, k.sort_order`,
      )
      .bind(userId, ids)
      .all<{ event_id: string; title: string }>(),
    db
      .prepare(
        `SELECT e.id AS event_id, MIN(k.actual_start_at) AS started, MAX(k.actual_end_at) AS ended, e.ended_early_at
           FROM events e JOIN tasks k ON k.event_id = e.id
          WHERE e.id IN (SELECT value FROM json_each(?)) AND e.status = 'past'
          GROUP BY e.id`,
      )
      .bind(ids)
      .all<{ event_id: string; started: string | null; ended: string | null; ended_early_at: string | null }>(),
  ]);

  for (const r of people.results) {
    const x = out.get(r.event_id);
    if (x && r.name && x.faces.length < FACES) x.faces.push(r.name);
  }
  for (const r of mine.results) {
    const x = out.get(r.event_id);
    if (!x) continue;
    if (x.myPart) x.myPart.count++;
    else x.myPart = { title: r.title, count: 1 };
  }
  for (const r of ran.results) {
    const x = out.get(r.event_id);
    const end = [r.ended, r.ended_early_at].filter(Boolean).sort().at(-1);
    if (x && r.started && end && end > r.started) x.ran = { startAt: r.started, endAt: end };
  }
  return out;
}
