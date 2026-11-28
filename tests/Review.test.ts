// Coach reviews as structured data: parsing, visual rendering, Markdown for the chat, and the older text reviews.
import './setup.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Color, ColorManager } from '@navette-js/support';
import { useColorManager } from '@navette-js/support/ui';
import { parseReview, reviewHtml, reviewMarkdown } from '../src/review.ts';

// Outside a page render, the callout and badge components need their colors given by hand.
useColorManager(new ColorManager().register({ primary: Color.Blue }));

const saved = JSON.stringify({
    verdict: 'progres',
    headline: 'Bonne séance, le développé couché repart',
    highlights: [
        { exercise: 'Développé couché', detail: '82,5 kg × 8, +2,5 kg', trend: 'up' },
        { exercise: 'Rowing barre', detail: '70 kg × 8, comme la dernière fois', trend: 'flat' },
        { exercise: '<script>alert(1)</script>', detail: 'x', trend: 'sideways' },
    ],
    attention: 'Rowing bloqué depuis 3 séances',
    next: [{ exercise: 'Développé couché', target: '85 kg × 6 à 8' }],
    sessions: [],
});

test('a structured review is read back, with unknown values made safe', () => {
    const review = parseReview(saved)!;
    assert.equal(review.verdict, 'progres');
    assert.equal(review.highlights.length, 3);
    assert.equal(review.highlights[2].trend, 'flat');
    assert.equal(parseReview('### Bilan\nDu texte'), null);
    assert.equal(parseReview('{ pas du json'), null);
    assert.equal(parseReview(null), null);
});

test('it is shown as a verdict, figures, rows per exercise and targets, with everything escaped', () => {
    const html = reviewHtml(saved, [{ label: 'Durée', value: '52 min' }, { label: 'Volume', value: '8 450 kg' }]);
    for (const part of ['En progrès', 'Bonne séance, le développé couché repart', '52 min', '8 450 kg', 'Ce qui a bougé', '82,5 kg × 8, +2,5 kg', 'Progrès', 'Rowing bloqué depuis 3 séances', 'À viser la prochaine fois', '85 kg × 6 à 8']) {
        assert.ok(html.includes(part) || html.includes(part.replace('&#39;', '\'')), `missing: ${part}`);
    }
    assert.ok(!html.includes('<script>alert'), 'the exercise name is escaped');
    assert.ok(!html.includes('Séances de la semaine prochaine'), 'no empty block');
});

test('an older Markdown review is still shown as text, and an empty one as nothing', () => {
    assert.match(reviewHtml('### Bilan\nTu as **progressé**.'), /<strong>progressé<\/strong>/);
    assert.equal(reviewHtml(null), '');
});

test('the chat gets the same review as Markdown', () => {
    const weekly = JSON.stringify({ ...JSON.parse(saved), sessions: ['Push', 'Pull', 'Jambes'] });
    const markdown = reviewMarkdown(weekly);
    assert.match(markdown, /\*\*En progrès\*\* · Bonne séance/);
    assert.match(markdown, /\*\*Semaine prochaine\*\* : Push, Pull, Jambes/);
    assert.match(markdown, /- Développé couché : 85 kg × 6 à 8/);
    assert.equal(reviewMarkdown('texte libre'), 'texte libre');
});

test('the model is named for the users', async () => {
    const { modelName } = await import('../src/coach.ts');
    assert.equal(modelName('claude-opus-5-5'), 'Claude Opus 5.5');
    assert.equal(modelName('claude-sonnet-4-5-20250929'), 'Claude Sonnet 4.5');
    assert.equal(modelName('claude-fable-5-2'), 'Claude Fable 5.2');
    assert.equal(modelName('autre-modele'), 'autre-modele');
});
