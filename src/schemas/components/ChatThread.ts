// Chat with the AI coach: message bubbles, typing indicator, suggestions. Messages are sent with an exposed method,
// without re-rendering the page.
import Anthropic from '@anthropic-ai/sdk';
import { Component } from '@navette-js/schemas';
import { e, icon, markdownToHtml, sanitizeHtml } from '@navette-js/support';
import { actionsOf, askCoach, resetConversation, takeFirstAsk, type CoachAction } from '../../coach.ts';
import { cancelCoachAction, runCoachAction } from '../../cleanup.ts';
import { AiLimitError } from '../../quota.ts';
import { db, mine, own } from '../../database.ts';
import { reportCoachMessage, reportedCoachMessages } from '../../reports.ts';

// Navette (Heroicons) icons of the chat: no emoji.
const ICONS = {
    coach: icon('o-chat-bubble-left-right', { size: 'md' }), user: icon('o-user', { size: 'md' }), check: icon('m-check', { size: 'sm' }),
    warning: icon('o-exclamation-triangle', { size: 'sm' }), plus: icon('o-plus-circle', { size: 'sm' }), archive: icon('o-archive-box', { size: 'sm' }), stop: icon('m-stop', { size: 'sm' }),
    speaker: icon('o-speaker-wave', { size: 'sm' }), flag: icon('o-flag', { size: 'sm' }), mic: icon('o-microphone', { size: 'sm' }), micButton: icon('o-microphone', { size: 'md' }), idea: icon('o-light-bulb', { size: 'md' }),
};

type Bubble = { id?: number; role: 'user' | 'assistant'; html: string; text: string; events: string[]; time: string; actions: CoachAction[]; reported?: boolean };

const time = (value: string) => new Date(value.replace(' ', 'T') + 'Z').toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: process.env.APP_TIMEZONE ?? 'Europe/Paris' });
const html = (markdown: string) => sanitizeHtml(markdownToHtml(markdown));

export const SUGGESTIONS = [
    'Analyse ma progression du mois',
    'Crée-moi un programme',
    'Un exercice stagne, je fais quoi ?',
    'Mon volume par muscle est-il équilibré ?',
    'Prépare ma séance de demain',
];

const STYLE = `
.chat{display:flex;flex-direction:column;height:min(74vh,800px);min-height:440px;border-radius:1rem;overflow:hidden;background:var(--gray-50);border:1px solid var(--gray-200);box-shadow:0 1px 3px rgb(0 0 0 / .06)}
.dark .chat{background:var(--gray-950);border-color:var(--gray-800)}
.chat-list{flex:1;overflow-y:auto;padding:1rem;display:flex;flex-direction:column;gap:.9rem;scroll-behavior:smooth}
.chat-row{display:flex;gap:.55rem;align-items:flex-end;max-width:100%}
.chat-row.me{flex-direction:row-reverse}
.chat-avatar{flex:none;width:2rem;height:2rem;border-radius:999px;display:grid;place-items:center;font-size:1rem;background:var(--primary-500);color:#fff}
.chat-row.me .chat-avatar{background:var(--gray-300);color:var(--gray-800)}
.dark .chat-row.me .chat-avatar{background:var(--gray-700);color:var(--gray-100)}
.chat-col{display:flex;flex-direction:column;gap:.3rem;max-width:min(85%,34rem);min-width:0}
.chat-row.me .chat-col{align-items:flex-end}
.chat-bubble{padding:.65rem .9rem;border-radius:1.1rem;line-height:1.5;font-size:.95rem;overflow-wrap:anywhere;background:#fff;color:var(--gray-900);border-bottom-left-radius:.3rem;box-shadow:0 1px 2px rgb(0 0 0 / .06)}
.dark .chat-bubble{background:var(--gray-800);color:var(--gray-100)}
.chat-row.me .chat-bubble{background:var(--primary-500);color:#fff;border-bottom-left-radius:1.1rem;border-bottom-right-radius:.3rem;white-space:pre-wrap}
.chat-bubble p{margin:.35rem 0}.chat-bubble p:first-child{margin-top:0}.chat-bubble p:last-child{margin-bottom:0}
.chat-bubble ul,.chat-bubble ol{margin:.4rem 0;padding-left:1.2rem}.chat-bubble ul{list-style:disc}.chat-bubble ol{list-style:decimal}
.chat-bubble li{margin:.2rem 0}.chat-bubble li::marker{color:var(--primary-500)}
.chat-bubble h1,.chat-bubble h2,.chat-bubble h3,.chat-bubble h4{font-weight:700;font-size:.95rem;margin:.8rem 0 .3rem;color:var(--primary-600)}
.dark .chat-bubble h1,.dark .chat-bubble h2,.dark .chat-bubble h3,.dark .chat-bubble h4{color:var(--primary-400)}
.chat-bubble strong{font-weight:700}
.chat-meta{font-size:.7rem;color:var(--gray-500);padding:0 .3rem}
.chat-events{display:flex;flex-wrap:wrap;gap:.3rem}
.chat-chip{font-size:.72rem;font-weight:600;padding:.15rem .55rem;border-radius:999px;background:color-mix(in oklab,var(--primary-500) 16%,transparent);color:var(--primary-700)}
.dark .chat-chip{color:var(--primary-300)}
.chat-typing{display:inline-flex;gap:.3rem;padding:.85rem 1rem}
.chat-typing span{width:.45rem;height:.45rem;border-radius:999px;background:var(--gray-400);animation:chat-dot 1.2s infinite}
.chat-typing span:nth-child(2){animation-delay:.15s}.chat-typing span:nth-child(3){animation-delay:.3s}
@keyframes chat-dot{0%,60%,100%{transform:translateY(0);opacity:.5}30%{transform:translateY(-4px);opacity:1}}
.chat-empty{margin:auto;text-align:center;color:var(--gray-500);max-width:24rem;padding:1rem}
.chat-empty .big{display:grid;place-items:center}.chat-empty .big svg{width:2.5rem;height:2.5rem}
.chat-ico{display:inline-flex;align-items:center;gap:.25rem}
.chat-sugg{display:flex;flex-wrap:wrap;gap:.4rem;padding:.25rem .75rem .5rem}
.chat-sugg button{font-size:.8rem;padding:.4rem .75rem;border-radius:999px;border:1px solid var(--gray-300);background:#fff;color:inherit;cursor:pointer;text-align:left}
.dark .chat-sugg button{background:var(--gray-900)}
.dark .chat-sugg button{border-color:var(--gray-700)}
.chat-sugg button:hover{border-color:var(--primary-500);color:var(--primary-600)}
.chat-input{display:flex;gap:.35rem;align-items:flex-end;margin:0 .75rem .75rem;padding:.35rem .35rem .35rem .5rem;border-radius:1.6rem;border:1px solid var(--gray-300);background:#fff}
.chat-input:focus-within{border-color:var(--primary-500);box-shadow:0 0 0 3px color-mix(in oklab,var(--primary-500) 20%,transparent)}
.chat-ideas{flex:none;width:2rem;height:2.3rem;border-radius:999px;border:0;background:transparent;color:var(--gray-500);display:grid;place-items:center;cursor:pointer}
.chat-ideas svg,.chat-mic svg{width:1.25rem;height:1.25rem}
.chat-ideas+.chat-mic{margin-left:-.35rem}
.chat-ideas:hover,.chat-mic:hover{color:inherit}
.chat-ideas[aria-pressed=true]{background:color-mix(in oklab,var(--primary-500) 18%,transparent)}
.dark .chat-input{background:var(--gray-900);border-color:var(--gray-700)}
.chat-input textarea{flex:1;resize:none;max-height:9rem;min-height:2.3rem;padding:.45rem .25rem;font:inherit;font-size:16px;line-height:1.4;border:0;background:transparent;color:inherit;outline:none;box-shadow:none}
.chat-mic{flex:none;width:2rem;height:2.3rem;border-radius:999px;border:0;background:transparent;color:var(--gray-500);display:grid;place-items:center;cursor:pointer}
.chat-mic.on{background:#dc2626;color:#fff;animation:chat-pulse 1.2s infinite}
@keyframes chat-pulse{0%{box-shadow:0 0 0 0 rgb(220 38 38 / .5)}70%{box-shadow:0 0 0 10px rgb(220 38 38 / 0)}100%{box-shadow:0 0 0 0 rgb(220 38 38 / 0)}}
.chat-listen{font-size:.72rem;border:0;background:transparent;color:var(--gray-500);cursor:pointer;padding:0 .3rem;text-align:left}
.chat-listen:hover{color:var(--primary-600)}
.chat-tools{display:flex;flex-wrap:wrap;gap:.25rem}.chat-reported{font-size:.72rem;color:var(--gray-500);padding:0 .3rem}
.chat-voice-hint{margin:0 .9rem .35rem;font-size:.75rem;color:#dc2626;font-weight:600}
.chat-send{flex:none;width:2.3rem;height:2.3rem;border-radius:999px;border:0;background:var(--primary-500);color:#fff;display:grid;place-items:center;cursor:pointer}
.chat-send:disabled{opacity:.4;cursor:default}
.chat-error{margin:0 .75rem;font-size:.8rem;color:#dc2626}
.chat-action{border:1px solid var(--gray-300);border-radius:.9rem;padding:.7rem .8rem;background:#fff;font-size:.88rem;display:flex;flex-direction:column;gap:.55rem}
.dark .chat-action{background:var(--gray-900);border-color:var(--gray-700)}
.chat-action.danger{border-color:#f87171}
.chat-action-title{font-weight:700;display:flex;gap:.4rem;align-items:center}
.chat-action-btns{display:flex;gap:.4rem;flex-wrap:wrap}
.chat-action-btns button{font:inherit;font-size:.82rem;font-weight:600;border-radius:999px;padding:.4rem .9rem;cursor:pointer;border:1px solid var(--gray-300);background:transparent;color:inherit}
.chat-action-btns button.ok{background:var(--primary-500);border-color:var(--primary-500);color:#fff}
.chat-action.danger .chat-action-btns button.ok{background:#dc2626;border-color:#dc2626;color:#fff}
.chat-action-btns button:disabled{opacity:.5;cursor:default}
.chat-action-status{font-size:.8rem;font-weight:600}
.chat-action-status.done{color:#16a34a}.chat-action-status.cancelled{color:var(--gray-500)}
`;

export class ChatThread extends Component {
    static make(): ChatThread {
        return new ChatThread();
    }

    getExposedMethods(): string[] {
        return ['send', 'reset', 'confirmAction', 'cancelAction', 'report'];
    }

    isRenderlessMethod(method: string): boolean {
        return method !== 'reset';
    }

    async send(text: unknown): Promise<{ ok: boolean; bubble?: Bubble; error?: string }> {
        const message = typeof text === 'string' ? text.trim().slice(0, 4000) : '';
        if (!message) return { ok: false, error: 'Message vide.' };
        try {
            const reply = await askCoach(message);
            const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
            const saved = await mine('coach_messages').where('role', 'assistant').orderBy('id', 'desc').first('id');
            return { ok: true, bubble: { id: saved ? Number(saved.id) : undefined, role: 'assistant', html: html(reply.answer), text: reply.answer, events: reply.events, time: time(now), actions: reply.actions } };
        } catch (error) {
            console.error('Coach IA :', error);
            const reason = error instanceof AiLimitError ? error.message
                : error instanceof Anthropic.AuthenticationError ? 'Clé API Claude refusée : vérifie COACH_API_KEY dans .env.'
                : error instanceof Anthropic.RateLimitError ? 'Trop de requêtes : réessaie dans une minute.'
                : error instanceof Anthropic.APIError ? `Erreur de l'API Claude (${error.status ?? 'réseau'}). Réessaie.`
                : 'Le coach n\'a pas pu répondre. Réessaie.';
            return { ok: false, error: reason };
        }
    }

    async confirmAction(id: unknown): Promise<{ status: string; result: string }> {
        try { return await runCoachAction(Number(id)); } catch (error) { console.error('Action du coach :', error); return { status: 'error', result: 'Échec : rien n\'a été modifié.' }; }
    }

    async cancelAction(id: unknown): Promise<{ status: string; result: string }> {
        return cancelCoachAction(Number(id));
    }

    /** Reports an answer of the coach to the administrators (src/reports.ts). */
    async report(id: unknown, text: unknown): Promise<{ ok: boolean }> {
        return { ok: await reportCoachMessage(Number(id), 'autre', typeof text === 'string' ? text : null) };
    }

    async reset(): Promise<void> {
        await resetConversation();
    }

    async toHtml(): Promise<string> {
        const rows: any[] = await mine('coach_messages').orderBy('id');
        const actionRows: any[] = await mine('coach_actions').whereNotNull('message_id').select('id', 'message_id');
        const actionsByMessage = new Map<number, CoachAction[]>();
        for (const action of await actionsOf(actionRows.map((r) => r.id))) {
            const messageId = actionRows.find((r) => r.id === action.id)!.message_id;
            actionsByMessage.set(messageId, [...(actionsByMessage.get(messageId) ?? []), action]);
        }
        const reported = await reportedCoachMessages();
        const bubbles: Bubble[] = rows.map((row) => ({
            id: row.id, reported: reported.has(Number(row.id)), role: row.role, text: row.role === 'user' ? row.content : '', html: row.role === 'assistant' ? html(row.content) : '',
            events: row.events ? JSON.parse(row.events) : [], time: time(row.created_at), actions: actionsByMessage.get(row.id) ?? [],
        }));
        // The message asked at the end of the onboarding: sent by the browser right away, like a typed one.
        const firstAsk = await takeFirstAsk();
        const state = JSON.stringify({ messages: bubbles, suggestions: SUGGESTIONS, firstAsk });
        return `<style>${STYLE}</style>
<div class="chat" x-data="{
        ...${e(state)},
        draft: '', busy: false, error: null, ideas: false,
        scroll() { this.$nextTick(() => { const l = this.$refs.list; l.scrollTop = l.scrollHeight }) },
        grow(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 144) + 'px' },
        acting: null,
        // Dictation: Web Speech API (Safari on iPhone, Chrome). French, live transcript in the input.
        canDictate: !!(window.SpeechRecognition || window.webkitSpeechRecognition),
        listening: false, rec: null, base: '',
        toggleMic() {
            if (this.listening) { this.rec?.stop(); return }
            const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (!Rec) return;
            const rec = new Rec();
            rec.lang = 'fr-FR'; rec.interimResults = true; rec.continuous = false;
            this.base = this.draft ? this.draft.trim() + ' ' : '';
            rec.onresult = (event) => {
                let text = '';
                for (const result of event.results) text += result[0].transcript;
                this.draft = this.base + text;
                this.$nextTick(() => this.grow(this.$refs.input));
            };
            rec.onerror = (event) => {
                this.error = event.error === 'not-allowed' || event.error === 'service-not-allowed'
                    ? 'Micro refusé : autorise-le dans les réglages du navigateur.'
                    : event.error === 'no-speech' ? 'Rien entendu, recommence.' : 'Dictée indisponible pour le moment.';
            };
            rec.onend = () => { this.listening = false; this.rec = null; this.$refs.input.focus() };
            this.error = null; this.rec = rec; this.listening = true;
            try { rec.start() } catch (e) { this.listening = false }
        },
        // Reading the coach's answers aloud (speech synthesis of the device).
        speaking: null,
        speak(i) {
            const synth = window.speechSynthesis;
            if (!synth) return;
            if (this.speaking === i) { synth.cancel(); this.speaking = null; return }
            synth.cancel();
            const text = new DOMParser().parseFromString(this.messages[i].html, 'text/html').body.innerText;
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'fr-FR'; u.rate = 1.05;
            const voice = synth.getVoices().find((v) => v.lang?.startsWith('fr'));
            if (voice) u.voice = voice;
            u.onend = () => { if (this.speaking === i) this.speaking = null };
            this.speaking = i;
            synth.speak(u);
        },
        async decide(m, a, ok) {
            if (this.acting) return;
            this.acting = a.id;
            let res;
            try { res = ok ? await this.$confirmAction({ id: a.id }) : await this.$cancelAction({ id: a.id }) }
            catch (e) { res = { status: 'pending', result: 'Connexion perdue : réessaie.' } }
            m.actions = m.actions.map((x) => x.id === a.id ? { ...x, status: res.status, result: res.result } : x);
            this.acting = null;
        },
        async flag(m) {
            const why = window.prompt('Signaler cette réponse du coach aux administrateurs. Qu’est-ce qui ne va pas ? (facultatif)');
            if (why === null) return;
            try { const res = await this.$report({ id: m.id, text: why }); if (res?.ok) m.reported = true; else this.error = 'Signalement impossible.' }
            catch (e) { this.error = 'Connexion perdue : réessaie.' }
        },
        async ask(text) {
            text = (text ?? this.draft).trim();
            if (!text || this.busy) return;
            this.rec?.stop(); this.error = null; this.busy = true; this.draft = ''; this.ideas = false;
            this.$nextTick(() => this.grow(this.$refs.input));
            this.messages.push({ role: 'user', text, html: '', events: [], time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) });
            this.scroll();
            try {
                const res = await this.$send({ text });
                if (res?.ok) this.messages.push(res.bubble);
                else { this.error = res?.error ?? 'Erreur inconnue.'; this.messages.pop(); this.draft = text }
            } catch (e) { this.error = 'Connexion perdue : réessaie.'; this.messages.pop(); this.draft = text }
            this.busy = false; this.scroll();
        },
    }" x-init="scroll(); if (firstAsk) ask(firstAsk)">
    <div class="chat-list" x-ref="list" aria-live="polite">
        <template x-if="!messages.length && !busy">
            <div class="chat-empty"><div class="big">${ICONS.coach}</div><p><strong>Salut, je suis ton coach.</strong></p><p>Je connais tes séances, tes charges et tes records. Pose-moi une question ou choisis une suggestion en bas.</p></div>
        </template>
        <template x-for="(m, i) in messages" :key="i">
            <div class="chat-row" :class="m.role === 'user' ? 'me' : ''">
                <div class="chat-avatar"><span x-show="m.role === 'user'">${ICONS.user}</span><span x-show="m.role !== 'user'">${ICONS.coach}</span></div>
                <div class="chat-col">
                    <div class="chat-events" x-show="m.events?.length"><template x-for="ev in m.events"><span class="chat-chip chat-ico">${ICONS.check}<span x-text="ev"></span></span></template></div>
                    <div class="chat-bubble" x-show="m.role === 'user'" x-text="m.text"></div>
                    <div class="chat-bubble" x-show="m.role !== 'user'" x-html="m.html"></div>
                    <template x-for="a in (m.actions ?? [])" :key="a.id">
                        <div class="chat-action" :class="a.danger ? 'danger' : ''">
                            <div class="chat-action-title chat-ico"><span x-show="a.danger">${ICONS.warning}</span><span x-show="a.added">${ICONS.plus}</span><span x-show="!a.danger && !a.added">${ICONS.archive}</span><span x-text="a.title"></span></div>
                            <div x-text="a.summary"></div>
                            <div class="chat-action-btns" x-show="a.status === 'pending'">
                                <button type="button" class="ok" :disabled="acting !== null" x-on:click="decide(m, a, true)" x-text="a.danger ? 'Supprimer' : 'Confirmer'"></button>
                                <button type="button" :disabled="acting !== null" x-on:click="decide(m, a, false)">Annuler</button>
                            </div>
                            <div class="chat-action-status chat-ico" :class="a.status" x-show="a.status !== 'pending'"><span x-show="a.status === 'done'">${ICONS.check}</span><span x-text="a.result ?? ''"></span></div>
                        </div>
                    </template>
                    <div class="chat-meta" x-text="(m.role === 'user' ? 'Toi' : 'Coach') + ' · ' + m.time"></div>
                    <div class="chat-tools" x-show="m.role !== 'user'">
                        <button type="button" class="chat-listen" x-show="window.speechSynthesis" x-on:click="speak(i)"><span class="chat-ico" x-show="speaking === i">${ICONS.stop}Arrêter la lecture</span><span class="chat-ico" x-show="speaking !== i">${ICONS.speaker}Écouter</span></button>
                        <button type="button" class="chat-listen" x-show="m.id && !m.reported" x-on:click="flag(m)"><span class="chat-ico">${ICONS.flag}Signaler</span></button>
                        <span class="chat-reported chat-ico" x-show="m.reported" x-cloak>${ICONS.flag}Signalée</span>
                    </div>
                </div>
            </div>
        </template>
        <div class="chat-row" x-show="busy" x-cloak>
            <div class="chat-avatar">${ICONS.coach}</div>
            <div class="chat-col"><div class="chat-bubble chat-typing" aria-label="Le coach écrit"><span></span><span></span><span></span></div><div class="chat-meta">Le coach analyse tes données…</div></div>
        </div>
    </div>
    <p class="chat-error" x-show="error" x-text="error" x-cloak></p>
    <div class="chat-sugg" x-show="ideas || (!messages.length && !busy)" x-transition><template x-for="s in suggestions"><button type="button" x-text="s" :disabled="busy" x-on:click="ask(s)"></button></template></div>
    <p class="chat-voice-hint chat-ico" x-show="listening" x-cloak>${ICONS.mic}Je t'écoute… parle, puis touche le micro pour arrêter.</p>
    <form class="chat-input" x-on:submit.prevent="ask()">
        <button class="chat-ideas" type="button" title="Idées de questions" aria-label="Idées de questions" :aria-pressed="ideas" x-on:click="ideas = !ideas">${ICONS.idea}</button>
        <button class="chat-mic" type="button" x-show="canDictate" :class="listening ? 'on' : ''" :aria-pressed="listening" :title="listening ? 'Arrêter la dictée' : 'Dicter au coach'" aria-label="Dicter au coach" x-on:click="toggleMic()">
            ${ICONS.micButton}
        </button>
        <textarea x-ref="input" rows="1" x-model="draft" :placeholder="listening ? 'Parle…' : (canDictate ? 'Écris ou dicte au coach…' : 'Écris au coach…')" aria-label="Message au coach" x-on:input="grow($el)" x-on:keydown.enter="if (!$event.shiftKey && !$event.isComposing) { $event.preventDefault(); ask() }"></textarea>
        <button class="chat-send" type="submit" :disabled="busy || !draft.trim()" aria-label="Envoyer">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
        </button>
    </form>
</div>`;
    }
}
