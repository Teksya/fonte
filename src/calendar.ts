// Calendar feed (iCalendar, RFC 5545) for Google Calendar, Apple Calendar, Outlook…: the workouts done, and the next ones
// planned on the training days of Réglages, following the rotation of routines.
import { db, mine, own } from './database.ts';
import { TIMEZONE } from './gym.ts';
import { getSchedule } from './settings.ts';

const DAY_INDEX: Record<string, number> = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 };

/** Escapes a text value (backslash, comma, semicolon, new lines). */
const text = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Folds a content line at 73 characters (continuation lines start with a space). */
function fold(line: string): string {
    const out: string[] = [];
    let rest = line;
    while (rest.length > 73) { out.push(rest.slice(0, 73)); rest = ` ${rest.slice(73)}`; }
    out.push(rest);
    return out.join('\r\n');
}

/** UTC timestamp of a database value ("2026-11-26 18:00:00", stored in UTC). */
const utc = (value: string) => `${String(value).replace(/[-:]/g, '').replace(' ', 'T').slice(0, 15)}Z`;
const stamp = () => utc(new Date().toISOString().slice(0, 19).replace('T', ' '));

/** Today's date in the app's time zone, as YYYY-MM-DD. */
const localToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: TIMEZONE });
const shiftDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

type Event = { uid: string; start: string; end: string; summary: string; description: string; local?: boolean };

async function pastEvents(): Promise<Event[]> {
    const since = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
    const workouts: any[] = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').where('started_at', '>=', since).orderBy('started_at');
    const events: Event[] = [];
    for (const w of workouts) {
        const sets: any[] = await mine('workout_sets').join('exercises', 'exercises.id', 'workout_sets.exercise_id')
            .where('workout_id', w.id).where('is_warmup', false).orderBy(['exercise_order', 'set_number']).select('exercises.name', 'weight', 'reps');
        const byExercise = new Map<string, string[]>();
        for (const s of sets) byExercise.set(s.name, [...(byExercise.get(s.name) ?? []), `${s.weight ?? 0}×${s.reps ?? '?'}`]);
        events.push({
            uid: `workout-${w.id}@muscu`,
            start: utc(w.started_at),
            end: utc(w.ended_at),
            summary: `${w.name ?? 'Séance'} · ${sets.length} séries faites`,
            description: [...byExercise].map(([name, list]) => `${name} : ${list.join(', ')}`).join('\n') + (w.notes ? `\n\nNotes : ${w.notes}` : ''),
        });
    }
    return events;
}

async function plannedEvents(weeks = 8): Promise<Event[]> {
    const { days, time, duration } = getSchedule();
    const wanted = days.map((d) => DAY_INDEX[d]).filter((d) => d !== undefined);
    const routines: any[] = await mine('routines').whereNull('archived_at').orderBy(['sort', 'id']).select('id', 'name');
    if (!wanted.length || !routines.length) return [];

    // Next routine of the rotation: the one after the last workout done.
    const last = await mine('workouts').whereNotNull('ended_at').whereNull('archived_at').whereNotNull('routine_id').orderBy('started_at', 'desc').first('routine_id', 'started_at');
    let index = (routines.findIndex((r) => r.id === last?.routine_id) + 1) % routines.length;
    const doneToday = last && new Date(String(last.started_at).replace(' ', 'T') + 'Z').toLocaleDateString('sv-SE', { timeZone: TIMEZONE }) === localToday();
    const exercisesOf = new Map<number, string>();
    for (const r of routines) {
        const rows: any[] = await mine('routine_exercises').join('exercises', 'exercises.id', 'routine_exercises.exercise_id')
            .where('routine_id', r.id).orderBy('routine_exercises.sort').select('exercises.name', 'routine_exercises.sets');
        exercisesOf.set(r.id, rows.map((x) => `${x.name} (${x.sets} séries)`).join('\n'));
    }

    const [hour, minute] = time.split(':').map(Number);
    const endMinutes = hour * 60 + minute + duration;
    const end = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}${String(endMinutes % 60).padStart(2, '0')}00`;
    const events: Event[] = [];
    for (let i = doneToday ? 1 : 0; i < weeks * 7; i++) {
        const day = shiftDays(localToday(), i);
        if (!wanted.includes(weekday(day))) continue;
        const routine = routines[index];
        index = (index + 1) % routines.length;
        const compact = day.replace(/-/g, '');
        events.push({
            uid: `planned-${compact}@muscu`,
            start: `${compact}T${time.replace(':', '')}00`,
            end: `${compact}T${end}`,
            summary: `${routine.name} (prévue)`,
            description: `Séance prévue dans ta rotation.\n\n${exercisesOf.get(routine.id) ?? ''}`,
            local: true,
        });
    }
    return events;
}

/** The whole feed. */
export async function calendarFeed(appUrl: string): Promise<string> {
    const events = [...await pastEvents(), ...await plannedEvents()];
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Fonte//Séances//FR',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'X-WR-CALNAME:Fonte',
        `X-WR-TIMEZONE:${TIMEZONE}`,
        'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
        'X-PUBLISHED-TTL:PT1H',
    ];
    for (const e of events) {
        lines.push(
            'BEGIN:VEVENT',
            `UID:${e.uid}`,
            `DTSTAMP:${stamp()}`,
            e.local ? `DTSTART;TZID=${TIMEZONE}:${e.start}` : `DTSTART:${e.start}`,
            e.local ? `DTEND;TZID=${TIMEZONE}:${e.end}` : `DTEND:${e.end}`,
            `SUMMARY:${text(e.summary)}`,
            `DESCRIPTION:${text(e.description)}`,
            `URL:${appUrl}/app/seance`,
            'END:VEVENT',
        );
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
}
