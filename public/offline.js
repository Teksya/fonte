// Offline workout: works from the last snapshot saved by the app (localStorage), keeps the sets on the phone and
// uploads them to /api/sync once the network is back.
(() => {
    const SNAPSHOT = 'muscu:snapshot';
    const QUEUE = 'muscu:offline';
    const REST = 'muscu:offline-rest';
    const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
    const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
    const app = document.getElementById('app');
    const status = document.getElementById('status');
    const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const fr = (n) => (n === null || n === undefined || n === '' ? '' : String(n).replace('.', ','));
    const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return v === '' || v === null || !Number.isFinite(n) ? null : n; };
    // Check mark of the "set done" button (Heroicons mini check), drawn as SVG: no text glyph.
    const checkIcon = () => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        for (const [k, v] of Object.entries({ viewBox: '0 0 20 20', width: '20', height: '20', fill: 'currentColor', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('fill-rule', 'evenodd');
        path.setAttribute('clip-rule', 'evenodd');
        path.setAttribute('d', 'M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z');
        svg.append(path);
        return svg;
    };
    const el = (tag, attrs = {}, ...children) => {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (v === null || v === undefined || v === false) continue;
            if (k.startsWith('on')) node.addEventListener(k.slice(2), v); else if (k === 'class') node.className = v; else if (k === 'value') node.value = v; else node.setAttribute(k, v);
        }
        for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Node ? child : String(child));
        return node;
    };

    const snapshot = read(SNAPSHOT, null);
    /** Queue: { user, start, workout: { name, exercises }, sets: { [client_id]: set }, finish } */
    let queue = read(QUEUE, null);

    const workout = () => queue?.workout ?? snapshot?.active ?? null;
    const save = () => { write(QUEUE, queue); render(); };
    const ensureQueue = () => { queue ??= { user: snapshot?.user, start: null, workout: snapshot?.active ? null : null, sets: {}, finish: null }; return queue; };

    function startRoutine(plan) {
        queue = { user: snapshot?.user, start: { routine_id: plan.id, started_at: new Date().toISOString() }, workout: { name: plan.name, exercises: plan.exercises.map((x) => ({ ...x, sets: [] })) }, sets: {}, finish: null };
        save();
    }

    /** Sets of an exercise: the ones already on the server, then the ones logged here, then the planned ones. */
    function rowsOf(ex) {
        const logged = Object.values(queue?.sets ?? {}).filter((s) => s.order === ex.order);
        const rows = [...(ex.sets ?? []).map((s) => ({ ...s, done: true, server: true }))];
        for (const s of logged) {
            const i = rows.findIndex((r) => r.client_id === s.client_id);
            if (i >= 0) rows[i] = { ...rows[i], ...s, done: true }; else rows.push({ ...s, done: true });
        }
        rows.sort((a, b) => a.set_number - b.set_number);
        while (rows.length < ex.target_sets) {
            rows.push({ client_id: uuid(), set_number: (rows.at(-1)?.set_number ?? 0) + 1, weight: rows.at(-1)?.weight ?? ex.last_weight, reps: ex.last_reps ?? ex.rep_max, rpe: null, done: false });
        }
        return rows;
    }

    // ---------- Rest timer ----------
    let restTimer = null;
    function startRest(seconds, label) {
        if (!seconds) return;
        write(REST, { until: Date.now() + seconds * 1000, label, notified: false });
        tickRest();
    }
    function tickRest() {
        const rest = read(REST, null);
        const bar = document.getElementById('rest');
        clearTimeout(restTimer);
        if (!rest) { bar.classList.remove('show'); return; }
        const left = Math.round((rest.until - Date.now()) / 1000);
        if (left < -90) { localStorage.removeItem(REST); bar.classList.remove('show'); return; }
        bar.classList.add('show');
        bar.classList.toggle('over', left <= 0);
        document.getElementById('rest-label').textContent = left > 0 ? `Repos · ${rest.label}` : 'C’est reparti !';
        document.getElementById('rest-clock').textContent = left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '0:00';
        if (left <= 0 && !rest.notified) {
            write(REST, { ...rest, notified: true });
            try { navigator.vibrate?.([300, 120, 300]); } catch {}
            if (Notification?.permission === 'granted') navigator.serviceWorker?.ready.then((r) => r.showNotification('C’est reparti !', { body: 'Ton repos est terminé.', icon: '/icons/icon-192.png', tag: 'rest' }));
        }
        restTimer = setTimeout(tickRest, 500);
    }
    document.getElementById('rest-skip').addEventListener('click', () => { localStorage.removeItem(REST); tickRest(); });

    // ---------- Views ----------
    function render() {
        app.replaceChildren();
        const sub = document.getElementById('subtitle');
        if (!snapshot) {
            sub.textContent = '';
            app.append(el('div', { class: 'empty' }, 'Ouvre l’application une fois avec du réseau : elle préparera ta séance pour pouvoir continuer hors ligne.'));
            return;
        }
        const w = workout();
        if (queue?.finish) {
            sub.textContent = '';
            app.append(el('div', { class: 'card' }, el('h2', {}, 'Séance terminée'), el('div', { class: 'muted' }, 'Elle sera envoyée dès que le réseau revient.')));
            return;
        }
        if (!w) {
            sub.textContent = 'Choisis ta séance.';
            const plans = [...(snapshot.routines ?? [])].sort((a, b) => Number(b.id === snapshot.next_routine_id) - Number(a.id === snapshot.next_routine_id));
            if (!plans.length) app.append(el('div', { class: 'empty' }, 'Aucune séance type enregistrée.'));
            for (const plan of plans) {
                app.append(el('div', { class: 'card' },
                    el('h2', {}, plan.name, plan.id === snapshot.next_routine_id ? ' · prochaine' : ''),
                    el('div', { class: 'muted' }, `${plan.exercises.length} exercices`),
                    el('div', { class: 'row' }, el('button', { class: 'main', type: 'button', onclick: () => startRoutine(plan) }, 'Commencer'))));
            }
            return;
        }
        const done = w.exercises.reduce((n, ex) => n + rowsOf(ex).filter((r) => r.done).length, 0);
        const total = w.exercises.reduce((n, ex) => n + ex.target_sets, 0);
        sub.textContent = `${w.name ?? 'Séance'} · ${done}/${total} séries`;
        for (const ex of w.exercises) {
            const card = el('div', { class: 'card' }, el('h2', {}, ex.name), el('div', { class: 'muted' }, `${ex.rep_min}–${ex.rep_max} reps · repos ${Math.floor(ex.rest / 60)}:${String(ex.rest % 60).padStart(2, '0')}`));
            for (const row of rowsOf(ex)) {
                const kg = el('input', { inputmode: 'decimal', value: fr(row.weight), 'aria-label': 'Kg' });
                const reps = el('input', { inputmode: 'numeric', value: fr(row.reps), 'aria-label': 'Reps' });
                const rpe = el('select', { 'aria-label': 'Effort' }, el('option', { value: '' }, '–'), ...[6, 7, 7.5, 8, 8.5, 9, 9.5, 10].map((v) => el('option', { value: String(v) }, fr(v))));
                rpe.value = row.rpe ? String(Number(row.rpe)) : '';
                const toggle = () => {
                    ensureQueue();
                    if (row.done) {
                        if (row.server) return; // already on the server: edit it online
                        delete queue.sets[row.client_id];
                        save();
                        return;
                    }
                    if (num(reps.value) === null) { reps.focus(); return; }
                    queue.sets[row.client_id] = { client_id: row.client_id, order: ex.order, set_number: row.set_number, weight: ex.kind === 'time' ? null : num(kg.value), reps: num(reps.value), rpe: num(rpe.value) };
                    save();
                    startRest(ex.rest, ex.name);
                    void sync();
                };
                card.append(el('div', { class: 'set' },
                    el('div', { class: 'n' }, row.set_number),
                    el('div', {}, el('label', {}, ex.kind === 'cardio' ? 'Km' : 'Kg'), kg),
                    el('div', {}, el('label', {}, ex.kind === 'cardio' ? 'Min.' : ex.kind === 'time' ? 'Sec.' : 'Reps'), reps),
                    el('div', {}, el('label', {}, 'Effort'), rpe),
                    el('button', { type: 'button', class: `done-btn${row.done ? ' on' : ''}`, onclick: toggle, 'aria-label': row.done ? 'Annuler la série' : 'Valider la série' }, checkIcon())));
            }
            app.append(card);
        }
        const notes = el('textarea', { rows: '2', placeholder: 'Notes (facultatif)' });
        app.append(el('div', { class: 'card' }, notes, el('div', { class: 'row' },
            el('button', { class: 'main', type: 'button', onclick: () => { ensureQueue(); queue.finish = { notes: notes.value || null, ended_at: new Date().toISOString() }; localStorage.removeItem(REST); save(); void sync(); } }, 'Terminer la séance'))));
    }

    // ---------- Upload ----------
    let syncing = false;
    async function sync() {
        if (syncing || !queue || !navigator.onLine) return;
        const sets = Object.values(queue.sets ?? {});
        if (!queue.start && !sets.length && !queue.finish) return;
        syncing = true;
        try {
            const res = await fetch('/api/sync', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Muscu': '1' }, body: JSON.stringify({ user: queue.user, start: queue.start, sets, finish: queue.finish }) });
            if (res.ok) {
                localStorage.removeItem(QUEUE);
                status.className = 'banner ok';
                status.textContent = 'Réseau revenu : tes séries sont enregistrées. Retour à l’application…';
                setTimeout(() => { location.href = '/app/seance'; }, 1200);
            } else if (res.status === 401) {
                status.textContent = 'Réseau revenu, mais tu n’es plus connecté : connecte-toi, tes séries seront envoyées ensuite.';
            } else {
                const body = await res.json().catch(() => ({}));
                status.textContent = `Envoi refusé : ${body.error ?? res.status}. Tes séries restent sur le téléphone.`;
            }
        } catch {
            // still offline
        } finally { syncing = false; }
    }
    window.addEventListener('online', () => void sync());
    setInterval(() => void sync(), 15000);

    render();
    tickRest();
    void sync();
})();
