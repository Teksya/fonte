// Understanding a set said out loud: « 80 kilos, 8 reps, effort 8 », « 62,5 kg 10 fois », « 45 secondes ».

const UNITS: Record<string, number> = {
    zero: 0, zéro: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
    onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
};
const TENS: Record<string, number> = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, cent: 100, cents: 100 };

/** Replaces French number words by digits ("quatre-vingt-cinq" -> 85, "soixante-douze" -> 72). */
export function wordsToDigits(text: string): string {
    const isNumberWord = (w: string) => w in UNITS || w in TENS;
    const value = (words: string[]) => {
        let current = 0;
        for (const w of words) {
            if (w === 'cent' || w === 'cents') { current = (current || 1) * 100; continue; }
            if (w === 'vingt' || w === 'vingts') { current = current % 100 === 4 ? current - 4 + 80 : current + 20; continue; }
            current += w in TENS ? TENS[w] : UNITS[w];
        }
        return current;
    };
    const tokens = text.split(/(\s+|[,;.!?])/);
    const out: string[] = [];
    let run: string[] = [];
    let pending: string[] = [];
    const flush = () => {
        if (run.length) out.push(String(value(run)));
        out.push(...pending);
        run = []; pending = [];
    };
    for (const token of tokens) {
        const parts = token.toLowerCase().split('-').filter((w) => w && w !== 'et');
        if (token.trim() && parts.length && parts.every(isNumberWord) && !(run.length === 0 && token.toLowerCase() === 'et')) {
            run.push(...parts); pending = [];
        } else if (run.length && (/^\s+$/.test(token) || token.toLowerCase() === 'et')) {
            pending.push(token);
        } else {
            flush();
            out.push(token);
        }
    }
    flush();
    return out.join('');
}

export type SpokenSet = { weight: number | null; reps: number | null; rpe: number | null };

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;

export function parseSpokenSet(input: string): SpokenSet {
    let text = wordsToDigits(input.toLowerCase())
        .replace(/(\d+)\s*(kilos?|kg)\s+et demi/g, '$1.5 $2')
        .replace(/(\d+)\s*(?:et demi|virgule cinq)/g, '$1.5')
        .replace(/(\d+)\s*virgule\s*(\d+)/g, '$1.$2')
        .replace(/(\d),(\d)/g, '$1.$2');
    const num = (s: string | undefined) => (s === undefined ? null : Number(s.replace(',', '.')));

    let rpe = num(text.match(new RegExp(String.raw`(?:effort|rpe|difficulté|ressenti)\s*(?:de|à|a)?\s*${NUM}`))?.[1]);
    if (rpe !== null) text = text.replace(new RegExp(String.raw`(?:effort|rpe|difficulté|ressenti)\s*(?:de|à|a)?\s*${NUM}`), ' ');
    if (rpe !== null && (rpe < 1 || rpe > 10)) rpe = null;

    let weight = num(text.match(new RegExp(String.raw`${NUM}\s*(?:kilos?|kg|kilogrammes?)\b`))?.[1]);
    let reps = num(text.match(new RegExp(String.raw`${NUM}\s*(?:reps?|répétitions?|repetitions?|fois|secondes?|sec)\b`))?.[1]);
    // « 80 x 8 », « 80 fois 8 » without units: weight then reps.
    const cross = text.match(new RegExp(String.raw`${NUM}\s*(?:x|×|par)\s*${NUM}`));
    if (cross && weight === null && reps === null) { weight = num(cross[1]); reps = num(cross[2]); }
    // Bare numbers fill what is missing, in order: weight, reps.
    const bare = [...text.matchAll(new RegExp(NUM, 'g'))].map((m) => Number(m[1].replace(',', '.')));
    const used = [weight, reps].filter((v) => v !== null);
    const rest = bare.filter((v) => !used.includes(v));
    if (weight === null && reps === null && rest.length >= 2) { weight = rest[0]; reps = rest[1]; }
    else if (weight === null && reps !== null && rest.length) weight = rest[0];
    else if (reps === null && weight !== null && rest.length) reps = rest[0];
    else if (weight === null && reps === null && rest.length === 1) reps = rest[0];
    return { weight, reps: reps === null ? null : Math.round(reps), rpe: rpe === null ? null : Math.round(rpe * 2) / 2 };
}
