// Nutrition guide for every level: the basics first, then what helps once they are in place (bulk, cut, recomposition,
// plateaus, performance). Each part opens according to the level of the profile. General information, not medical
// advice: the last section says when to see a professional.
import { Action } from '@navette-js/actions';
import { Page } from '@navette-js/panels';
import { Actions, Callout, Section, Text, UnorderedList, type Schema } from '@navette-js/schemas';
import { getProfile } from '../../profile.ts';

const list = (items: string[]) => UnorderedList.make(items.map((item) => Text.make(item))).columns(1).size('sm');

export class NutritionGuide extends Page {
    static slug = 'nutrition/guide';
    static title = 'Guide nutrition';
    static navigationIcon = 'o-book-open';
    static navigationGroup = 'Nutrition';
    static navigationSort = 2;

    _level: string | null = null;

    async boot(): Promise<void> {
        await super.boot();
        this._level = (await getProfile())?.level ?? null;
    }

    getSubheading(): string {
        return 'Bien manger pour la musculation, de la première séance aux années de salle';
    }

    contentSchema(schema: Schema): Schema {
        const advanced = this._level === 'avance';
        const beginner = this._level === 'debutant' || !this._level;
        // The basics open for beginners and intermediates, the advanced part for intermediates and advanced lifters.
        const section = (title: string, icon: string, description: string, items: string[], part: 'base' | 'plus' = 'base') =>
            Section.make(title).icon(icon).description(description).aside().collapsible()
                .collapsed(part === 'base' ? advanced : beginner)
                .schema([list(items)]);
        return schema.components([
            Callout.make(advanced ? 'Les bases, tu les connais' : beginner ? 'Pas besoin d\'être parfait' : 'Les bases d\'abord, les détails ensuite')
                .description(advanced
                    ? 'Elles restent repliées plus bas. La partie « Pour aller plus loin » est ouverte : prise de masse propre, sèche, plateaux, performance.'
                    : beginner
                        ? 'Bien manger la plupart du temps suffit. Commence par les protéines et la régularité des repas ; compter les calories est utile, pas obligatoire.'
                        : 'Si les protéines, les calories et la régularité sont en place, la partie « Pour aller plus loin » t\'aidera à passer un cap.')
                .icon('o-light-bulb').color('info'),
            section('Les calories', 'o-fire', 'L\'énergie que tu manges, face à celle que tu dépenses.', [
                'Tu manges plus que tu ne dépenses : tu prends du poids. Moins : tu en perds. Autant : il reste stable.',
                'Pour prendre du muscle : un léger surplus, environ 200 à 300 kcal par jour. Vise +0,25 à 0,5 % de ton poids par semaine.',
                'Pour perdre du gras : un déficit modéré, environ 300 à 500 kcal par jour. Vise −0,5 à 1 % de ton poids par semaine, pas plus, pour garder ton muscle.',
                'Le poids varie d\'un jour à l\'autre (eau, sel, digestion) : pèse-toi le matin, plusieurs fois par semaine, et regarde la moyenne sur deux semaines.',
            ]),
            section('Les protéines', 'o-beaker', 'Ce qui construit et répare le muscle : la priorité.', [
                'Vise 1,6 à 2,2 g par kg de poids par jour. Pour 75 kg : 120 à 165 g.',
                'Répartis-les sur 3 ou 4 repas, environ 25 à 40 g à chaque fois.',
                'Sources animales : poulet, dinde, bœuf, poisson, œufs, fromage blanc, skyr, yaourt grec.',
                'Sources végétales : lentilles, pois chiches, haricots, tofu, tempeh, seitan, soja. En végétal, varie les sources au fil de la journée.',
            ]),
            section('Les glucides', 'o-bolt', 'Le carburant de tes séances, à ne pas fuir.', [
                'Ils remplissent tes réserves d\'énergie dans les muscles : sans eux, les séances sont plus dures.',
                'Préfère les féculents complets ou peu transformés : riz, pâtes, pommes de terre, flocons d\'avoine, pain complet, quinoa, légumineuses.',
                'Fruits et légumes à chaque repas : fibres, vitamines, satiété. Vise environ 30 g de fibres par jour.',
                'Les sucreries et boissons sucrées : en petite quantité, elles ne posent pas de problème ; en grande quantité, elles prennent la place du reste.',
            ]),
            section('Les lipides', 'o-sparkles', 'Indispensables : hormones, cerveau, vitamines.', [
                'Ne descends pas sous 0,6 g par kg et par jour, même en perte de gras.',
                'Privilégie huile d\'olive ou de colza, oléagineux (noix, amandes), avocat, poissons gras (sardine, maquereau, saumon) une à deux fois par semaine.',
                'Ils sont très caloriques (9 kcal par gramme, contre 4 pour les protéines et les glucides) : une cuillère d\'huile, c\'est environ 90 kcal.',
            ]),
            section('L\'eau', 'o-beaker', 'Souvent oubliée, elle joue sur la force et la récupération.', [
                'Environ 30 à 35 ml par kg et par jour, plus un demi-litre à un litre par heure de séance.',
                'Un repère simple : des urines claires.',
                'Le café compte aussi, l\'alcool non : il gêne la récupération et le sommeil.',
            ]),
            section('Autour de la séance', 'o-clock', 'Le moment compte moins que le total de la journée, mais il aide.', [
                'Avant : un vrai repas 2 à 3 heures avant, ou une collation légère 1 heure avant (banane, yaourt, pain et miel).',
                'Après : un repas avec des protéines et des glucides dans les heures qui suivent. Pas besoin de se presser dans les 30 minutes.',
                'Séance le matin à jeun : possible si tu te sens bien, mais mange bien ensuite.',
            ]),
            section('Sans balance : la méthode de la main', 'o-hand-raised', 'Pour composer une assiette sans peser. Pour une femme, une portion de chaque ; pour un homme, deux.', [
                'Protéines : la paume de ta main (viande, poisson, œufs, tofu).',
                'Légumes : ton poing.',
                'Féculents : ta main en coupe.',
                'Matières grasses : ton pouce (huile, beurre, fromage, oléagineux).',
                'Ajuste ensuite selon l\'évolution de ton poids.',
            ]),
            section('Les compléments', 'o-shopping-bag', 'Pratiques parfois, jamais indispensables.', [
                'Whey ou protéine végétale en poudre : un aliment pratique pour atteindre tes protéines, rien de plus.',
                'Créatine monohydrate : le complément le mieux étudié pour la force, 3 à 5 g par jour, tous les jours, à n\'importe quelle heure. À éviter en cas de maladie des reins, sauf avis médical.',
                'Vitamine D : souvent basse en hiver en France, mais à prendre après un dosage et l\'avis d\'un médecin.',
                'Brûleurs de graisse, boosters, « détox » : inutiles au mieux, risqués au pire.',
            ]),
            section('Les erreurs fréquentes', 'o-exclamation-triangle', 'Ce qui freine le plus, à tous les niveaux.', [
                'Pas assez de protéines.',
                'Supprimer tous les glucides ou toutes les graisses.',
                'Un déficit trop fort : fatigue, perte de muscle, abandon.',
                'Changer de plan chaque semaine au lieu d\'attendre deux à trois semaines de résultats.',
                'Oublier les boissons (sodas, jus, alcool) dans le calcul.',
                'Manger très bien la semaine et sans limite le week-end : sur 7 jours, ça s\'annule vite.',
            ]),
            Section.make('Pour aller plus loin').icon('o-academic-cap')
                .description('Quand les bases sont en place depuis quelques mois : des réglages plus fins, qui comptent surtout après la première ou la deuxième année.'),
            section('Prise de masse propre', 'o-arrow-trending-up', 'Plus tu es avancé, plus le muscle se construit lentement : le surplus doit suivre.', [
                'Après deux ou trois ans de pratique, un surplus de 100 à 200 kcal (environ +5 %) suffit souvent ; au-delà, c\'est surtout du gras.',
                'Vise +0,25 % de ton poids par semaine au plus, et suis aussi ton tour de taille : s\'il monte vite, réduis le surplus.',
                'Ajuste toutes les deux à trois semaines, par paliers de 100 à 150 kcal, en regardant la moyenne de ton poids.',
            ], 'plus'),
            section('Sèche', 'o-arrow-trending-down', 'Perdre du gras sans perdre ce que tu as construit.', [
                'Déficit qui fait perdre 0,5 à 1 % de ton poids par semaine : plus lent quand tu es déjà sec.',
                'Protéines dans le haut de la fourchette (2 à 2,4 g par kg), et garde tes charges : c\'est le signal qui protège le muscle.',
                'Ta dépense hors salle baisse quand tu manges moins (tu bouges moins sans t\'en rendre compte) : garde un nombre de pas stable.',
                'Sur une longue sèche, une à deux semaines au maintien toutes les 6 à 12 semaines aident à tenir.',
            ], 'plus'),
            section('Recomposition', 'o-arrows-right-left', 'Perdre du gras et prendre du muscle en même temps.', [
                'Elle marche surtout en reprise après une pause, en début de pratique, ou avec du gras à perdre.',
                'Recette : calories au maintien ou un peu en dessous, protéines hautes, entraînement progressif.',
                'La balance bouge peu : juge sur les charges, le tour de taille et les photos.',
            ], 'plus'),
            section('Répartition et timing', 'o-clock', 'Des gains modestes, utiles quand le reste est réglé.', [
                'Environ 0,3 à 0,4 g de protéines par kg à chaque repas, sur 4 repas, couvre bien la journée.',
                'Une portion de protéines lentes avant de dormir (fromage blanc, skyr, caséine : 30 à 40 g) est une option pratique.',
                'Si tu comptes tes macros : plus de glucides les jours de grosse séance, un peu moins les jours de repos, même total sur la semaine.',
            ], 'plus'),
            section('Plateau', 'o-pause', 'Le poids ou les charges ne bougent plus depuis trois semaines.', [
                'Vérifie d\'abord ce que tu notes : huile, sauces, boissons, grignotages et week-ends sont les oublis classiques.',
                'Puis ajuste de 100 à 200 kcal dans le sens voulu, et attends deux à trois semaines avant de juger.',
                'Le sommeil compte autant que l\'assiette : 7 à 9 heures pour récupérer et contrôler la faim.',
            ], 'plus'),
            section('Performance', 'o-bolt', 'Ce qui a un effet mesuré sur l\'entraînement, et ce qui n\'en a pas.', [
                'Caféine : 3 mg par kg environ 30 à 60 minutes avant la séance aident la force et l\'endurance. Pas plus de 400 mg par jour au total (un expresso en contient environ 80), pas en fin de journée, et demande l\'avis d\'un médecin en cas de grossesse ou de problème cardiaque.',
                'Créatine monohydrate : 3 à 5 g par jour, en continu. Inutile de faire une « charge ».',
                'Bêta-alanine : un petit effet sur les séries longues (plus de 60 secondes) ; elle peut faire picoter la peau, c\'est sans danger.',
                'Citrulline, BCAA, « pré-workouts » complexes : peu ou pas de preuves si tes protéines et ta caféine sont déjà là.',
                'Le sel aide à garder l\'eau pendant l\'effort : ne le supprime pas si tu transpires beaucoup.',
            ], 'plus'),
            Section.make('Quand demander l\'avis d\'un professionnel')
                .icon('o-heart').aside()
                .description('Ce guide donne des repères généraux, pas un avis médical.')
                .schema([
                    list([
                        'Maladie (diabète, maladie des reins, troubles digestifs…), traitement ou grossesse : parle-en à ton médecin avant de changer ton alimentation.',
                        'Rapport difficile avec la nourriture, peur de manger, compulsions : un médecin ou un diététicien peut t\'aider, sans jugement.',
                        'Moins de 18 ans : pas de déficit calorique sans suivi.',
                    ]),
                    Actions.make([Action.make('back').label('Mes besoins et mon journal').icon('o-arrow-left').color('gray').url('/app/nutrition')]).key('guideBack'),
                ]),
        ]);
    }
}
