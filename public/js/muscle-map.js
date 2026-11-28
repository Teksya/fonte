// 3D muscle map of the dashboard: a body you can turn, each muscle colored by its weekly working sets.
// Renderer of the MuscleMap JavaScript widget (Navette passes the data computed on the server in props.configuration).
import * as THREE from '/vendor/three/three.module.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';

// Regions of the anatomical model (public/models/muscles.glb, see its LICENSE.md) shown for each muscle of the app.
const REGIONS = {
    pectoraux: ['pec_major_upper', 'pec_major_lower', 'serratus_anterior'],
    epaules: ['anterior_delt', 'lateral_delt', 'posterior_delt', 'rotator_cuff'],
    biceps: ['biceps', 'brachialis'],
    triceps: ['triceps_long', 'triceps_lateral', 'triceps_medial'],
    avant_bras: ['brachioradialis', 'forearm_flexors', 'forearm_extensors', 'hand_muscles'],
    abdos: ['rectus_abdominis', 'obliques', 'transverse_abdominis'],
    dos: ['upper_lats', 'lower_lats', 'upper_traps', 'mid_traps', 'lower_traps', 'rhomboids', 'teres_major'],
    lombaires: ['erector_spinae'],
    fessiers: ['glute_max', 'glute_med'],
    quadriceps: ['rectus_femoris', 'vastus_group', 'hip_flexors', 'adductors'],
    ischios: ['lateral_hamstrings', 'medial_hamstrings'],
    mollets: ['gastrocnemius', 'soleus', 'tibialis_anterior', 'fibularis', 'foot_muscles'],
};
const MUSCLE_KEYS = Object.keys(REGIONS);
const KEY_OF = new Map(MUSCLE_KEYS.flatMap((key) => REGIONS[key].map((region) => [region, key])));
const CONTEXT = { body_context: '#c2c8d1', context_skin: '#c2c8d1', context_bone: '#d9dce1', context_tendon: '#cfd3d9' };

// A muscle that was not trained.
const NEUTRAL = new THREE.Color('#8c95a3');
// Scale by working sets per week, in four clear steps around the 10-20 guideline (no gradient: each color has a
// meaning, named in the legend). The last step is a second hue on purpose: above the guideline is a different message.
const WHITE = new THREE.Color('#ffffff');
const STEPS = [
    { min: 21, color: '#f97316', label: 'Plus de 20', hint: 'au-dessus du repère' },
    { min: 10, color: '#2563eb', label: '10 à 20', hint: 'dans le repère' },
    { min: 0.01, color: '#93c5fd', label: '1 à 9', hint: 'peu' },
    { min: 0, color: '#8c95a3', label: '0', hint: 'pas travaillé' },
];

function heat(sets) {
    const step = STEPS.find((item) => (sets || 0) >= item.min) ?? STEPS[STEPS.length - 1];
    return new THREE.Color(step.color);
}

export default function mountMuscleMap({ host, props: initialProps, utilities }) {
    host.replaceChildren();
    const root = document.createElement('div');
    root.className = 'mm';
    const stage = document.createElement('div');
    stage.className = 'mm-stage';
    const tip = document.createElement('div');
    tip.className = 'mm-tip';
    const hint = document.createElement('div');
    hint.className = 'mm-hint';
    hint.textContent = 'Fais glisser pour tourner';
    const side = document.createElement('div');
    side.className = 'mm-side';
    const periods = document.createElement('div');
    periods.className = 'mm-periods';
    const list = document.createElement('div');
    list.className = 'mm-list';
    const legend = document.createElement('div');
    legend.className = 'mm-legend';
    // A bar in four segments (not a gradient: each color is one step), with what each step means under it.
    for (const step of [...STEPS].reverse()) {
        const item = document.createElement('div');
        item.className = 'mm-step';
        const bar = document.createElement('span');
        bar.className = 'mm-step-bar';
        bar.style.background = step.color;
        const range = document.createElement('span');
        range.className = 'mm-step-range';
        range.textContent = step.label;
        const hint = document.createElement('span');
        hint.className = 'mm-step-hint';
        hint.textContent = step.hint;
        item.append(bar, range, hint);
        legend.append(item);
    }
    const heading = document.createElement('div');
    heading.className = 'mm-heading';
    heading.textContent = initialProps.configuration.heading;
    const description = document.createElement('div');
    description.className = 'mm-description';
    description.textContent = initialProps.configuration.description;
    const credit = document.createElement('div');
    credit.className = 'mm-credit';
    credit.textContent = 'Modèle 3D : Z-Anatomy / BodyParts3D, adapté par Gymmetry (CC BY-SA 4.0).';
    side.append(heading, description, periods, list, legend, credit);
    stage.append(tip, hint);
    root.append(stage, side);
    host.append(root);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    stage.prepend(renderer.domElement);

    let selected = null, hovered = null;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 30);
    scene.add(new THREE.HemisphereLight('#ffffff', '#1e293b', 1.0));
    const key = new THREE.DirectionalLight('#ffffff', 2.4); key.position.set(2.5, 3.5, 4); scene.add(key);
    const rim = new THREE.DirectionalLight('#93c5fd', 1.6); rim.position.set(-3, 2.5, -4); scene.add(rim);
    const fill = new THREE.DirectionalLight('#dbeafe', 0.5); fill.position.set(-3, 1, 3); scene.add(fill);

    // The anatomical model: one material per muscle of the app, shared by its regions.
    const pivot = new THREE.Group();
    scene.add(pivot);
    const materials = new Map(MUSCLE_KEYS.map((key) => [key, new THREE.MeshStandardMaterial({ color: NEUTRAL.clone(), roughness: 0.48, metalness: 0.06, side: THREE.DoubleSide })]));
    const pickable = [];
    const loading = document.createElement('div');
    loading.className = 'mm-loading';
    loading.textContent = 'Chargement du modèle…';
    stage.append(loading);
    new GLTFLoader().load(`/models/muscles.glb`, (gltf) => {
        gltf.scene.traverse((object) => {
            if (!object.isMesh) return;
            let name = object.name, node = object;
            while (node && !KEY_OF.has(node.name) && !(node.name in CONTEXT)) node = node.parent;
            name = node?.name ?? name;
            const key = KEY_OF.get(name);
            if (key) { object.material = materials.get(key); object.userData.muscle = key; pickable.push(object); }
            else object.material = new THREE.MeshStandardMaterial({ color: CONTEXT[name] ?? '#9aa3b0', roughness: 0.7, metalness: 0.02, side: THREE.DoubleSide });
        });
        pivot.add(gltf.scene);
        loading.remove();
    }, undefined, () => { loading.textContent = 'Modèle 3D indisponible.'; });
    // Soft shadow on the floor.
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 128;
    const g = shadowCanvas.getContext('2d');
    const gradient = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(0,0,0,.45)'); gradient.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gradient; g.fillRect(0, 0, 128, 128);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = -0.915;
    pivot.add(shadow);

    let yaw = 0.5, pitch = 0.06, distance = 4.35, auto = true, data = new Map(), frame = 0, visible = true;
    const targets = new Map();

    const place = () => {
        camera.position.set(0, Math.sin(pitch) * distance, Math.cos(pitch) * distance);
        camera.lookAt(0, -0.06, 0);
        pivot.rotation.y = yaw;
    };
    const resize = () => {
        const width = stage.clientWidth || 300, height = stage.clientHeight || 420;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.fov = width / height < 0.75 ? 30 : 26;
        camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    seen.observe(stage);

    const label = (key) => { const m = data.get(key); return m ? `${m.label} · ${m.perWeek ? `${String(m.perWeek).replace('.', ',')} série${m.perWeek >= 2 ? 's' : ''} / semaine` : 'pas travaillé'}` : ''; };
    const highlight = () => {
        for (const [key, material] of materials) {
            const on = key === selected || key === hovered;
            material.emissive.set(on ? '#ffffff' : '#000000');
            material.emissiveIntensity = on ? 0.25 : 0;
        }
        for (const row of list.children) row.classList.toggle('is-on', row.dataset.key === selected);
        const shown = hovered ?? selected;
        tip.textContent = shown ? label(shown) : '';
        tip.classList.toggle('is-on', Boolean(shown));
    };

    const update = ({ configuration }) => {
        data = new Map(configuration.muscles.map((m) => [m.key, m]));
        for (const key of MUSCLE_KEYS) targets.set(key, heat(data.get(key)?.perWeek ?? 0));
        periods.replaceChildren(...configuration.periods.map((p) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = p.label;
            button.className = `mm-period${p.key === configuration.period ? ' is-on' : ''}`;
            button.onclick = () => utilities.$wire.$call('setPeriod', p.key);
            return button;
        }));
        list.replaceChildren(...configuration.muscles.map((m) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'mm-row';
            row.dataset.key = m.key;
            const dot = document.createElement('span');
            dot.className = 'mm-dot';
            dot.style.background = `#${heat(m.perWeek).getHexString()}`;
            const name = document.createElement('span');
            name.className = 'mm-name';
            name.textContent = m.label;
            const count = document.createElement('span');
            count.className = 'mm-count';
            count.textContent = String(m.perWeek).replace('.', ',');
            row.append(dot, name, count);
            row.onclick = () => {
                selected = selected === m.key ? null : m.key;
                // Turn the body to show the muscle: back muscles from behind.
                if (selected && MUSCLE_KEYS.includes(selected)) { auto = false; goal = m.back ? Math.PI + 0.45 : 0.45; }
                highlight();
            };
            return row;
        }));
        highlight();
    };

    // Pointer: drag turns the body (vertical drag still scrolls the page on a phone), a tap selects a muscle.
    let goal = null, drag = null;
    const ray = new THREE.Raycaster();
    const pick = (event) => {
        const rect = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
        return ray.intersectObjects(pickable, false)[0]?.object.userData.muscle ?? null;
    };
    const canvas = renderer.domElement;
    canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('pointerdown', (event) => { drag = { x: event.clientX, y: event.clientY, yaw, pitch, moved: false }; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener('pointermove', (event) => {
        if (drag) {
            const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
            if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; auto = false; goal = null; hint.classList.add('is-off'); }
            yaw = drag.yaw + dx * 0.011;
            if (event.pointerType === 'mouse') pitch = Math.max(-0.5, Math.min(0.7, drag.pitch + dy * 0.006));
        } else if (event.pointerType === 'mouse') {
            const key = pick(event);
            if (key !== hovered) { hovered = key; canvas.style.cursor = key ? 'pointer' : 'grab'; highlight(); }
        }
    });
    const release = (event) => {
        if (drag && !drag.moved) { const key = pick(event); selected = key === selected ? null : key; auto = false; highlight(); }
        drag = null;
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', () => { drag = null; });
    canvas.addEventListener('pointerleave', () => { if (hovered) { hovered = null; highlight(); } });
    canvas.addEventListener('wheel', (event) => {
        if (!event.ctrlKey) return; // plain wheel scrolls the page
        event.preventDefault();
        distance = Math.max(2.6, Math.min(6, distance + event.deltaY * 0.004));
    }, { passive: false });

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last = performance.now();
    const tick = (time) => {
        frame = requestAnimationFrame(tick);
        const dt = Math.min(0.05, (time - last) / 1000);
        last = time;
        if (!visible) return;
        if (auto && !drag && !still) yaw += dt * 0.35;
        if (goal !== null) {
            const delta = Math.atan2(Math.sin(goal - yaw), Math.cos(goal - yaw));
            yaw += delta * Math.min(1, dt * 5);
            if (Math.abs(delta) < 0.01) goal = null;
        }
        for (const [key, material] of materials) material.color.lerp(targets.get(key) ?? NEUTRAL, Math.min(1, dt * 4));
        place();
        renderer.render(scene, camera);
    };

    update(initialProps);
    resize();
    frame = requestAnimationFrame(tick);

    return {
        update,
        destroy() {
            cancelAnimationFrame(frame);
            observer.disconnect();
            seen.disconnect();
            renderer.dispose();
            host.replaceChildren();
        },
    };
}
