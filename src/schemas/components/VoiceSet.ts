// "Dicter la série" button of an exercise: speech recognition in the browser, the sentence is understood and logged on
// the server (next set not done of the exercise).
import { Component } from '@navette-js/schemas';

type VoiceHost = { voiceLog(order: number, text: string): Promise<void> };

const STYLE = `
.voice-set{display:flex;flex-direction:column;align-items:stretch;gap:.35rem}
.voice-set button{display:flex;align-items:center;justify-content:center;gap:.5rem;width:100%;padding:.8rem 1rem;border-radius:.9rem;border:1px dashed var(--primary-500);background:color-mix(in oklab,var(--primary-500) 10%,transparent);color:inherit;font:inherit;font-weight:600;cursor:pointer}
.voice-set button.on{border-style:solid;background:#dc2626;border-color:#dc2626;color:#fff;animation:voice-pulse 1.2s infinite}
@keyframes voice-pulse{0%{box-shadow:0 0 0 0 rgb(220 38 38 / .45)}70%{box-shadow:0 0 0 12px rgb(220 38 38 / 0)}100%{box-shadow:0 0 0 0 rgb(220 38 38 / 0)}}
.voice-set p{margin:0;font-size:.78rem;color:var(--gray-500);text-align:center}
.voice-set p.err{color:#dc2626}
`;

export class VoiceSet extends Component {
    private order = 0;

    static make(order: number): VoiceSet {
        const component = new VoiceSet();
        component.order = order;
        return component;
    }

    getExposedMethods(): string[] {
        return ['logSpoken'];
    }

    // The page re-renders after a dictated set: the set shows as done and the rest starts.
    isRenderlessMethod(): boolean {
        return false;
    }

    async logSpoken(text: unknown): Promise<void> {
        const host = this.context().livewire as unknown as VoiceHost;
        if (typeof text === 'string' && text.trim()) await host.voiceLog(this.order, text.trim().slice(0, 300));
    }

    async toHtml(): Promise<string> {
        return `<style>${STYLE}</style>
<div class="voice-set" x-data="{
        ok: !!(window.SpeechRecognition || window.webkitSpeechRecognition),
        on: false, heard: '', err: null, rec: null,
        toggle() {
            if (this.on) { this.rec?.stop(); return }
            const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
            const rec = new Rec();
            rec.lang = 'fr-FR'; rec.interimResults = true; rec.continuous = false;
            let final = '';
            rec.onresult = (event) => {
                let text = '';
                for (const r of event.results) text += r[0].transcript;
                this.heard = text;
                if (event.results[event.results.length - 1].isFinal) final = text;
            };
            rec.onerror = (event) => { this.err = event.error === 'not-allowed' ? 'Micro refusé : autorise-le dans les réglages.' : event.error === 'no-speech' ? 'Rien entendu, recommence.' : 'Dictée indisponible.' };
            rec.onend = async () => {
                this.on = false; this.rec = null;
                const text = final || this.heard;
                if (text && !this.err) await this.$logSpoken({ text });
            };
            this.err = null; this.heard = ''; this.rec = rec; this.on = true;
            try { rec.start() } catch (e) { this.on = false }
        },
    }" x-show="ok" x-cloak>
    <button type="button" :class="on ? 'on' : ''" x-on:click="toggle()" :aria-pressed="on">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/></svg>
        <span x-text="on ? 'Je t\\u2019écoute… (touche pour arrêter)' : 'Dicter la série'"></span>
    </button>
    <p x-show="heard && !err" x-text="'« ' + heard + ' »'"></p>
    <p x-show="!heard && !err && !on">Par exemple : « 80 kilos, 8 reps, effort 8 »</p>
    <p class="err" x-show="err" x-text="err"></p>
</div>`;
    }
}
