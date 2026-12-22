// Objection models of the training data.
import { Model } from '@navette-js/database';
import { currentUserId } from '../context.ts';
import { now } from '../gym.ts';

/** Same as searchable() of src/foods.ts (kept here so the models do not import the food module at load time). */
const searchable = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const stampOwner = (row: any) => { if (row.user_id === undefined || row.user_id === null) row.user_id = currentUserId(); };

abstract class Timestamped extends Model {
    $beforeInsert(): void { (this as any).created_at = (this as any).updated_at = now(); stampOwner(this); }
    $beforeUpdate(): void { (this as any).updated_at = now(); }
}

export class Exercise extends Timestamped {
    static tableName = 'exercises';
    declare id: number;
    declare name: string;
    declare muscle: string;
    declare equipment: string;
    declare kind: string;
    declare rest_seconds: number;
    declare rep_min: number;
    declare rep_max: number;
    declare increment_kg: number;
    declare notes: string | null;
    declare is_archived: boolean | number;
    declare image_key: string | null;
    declare level: string;
    declare howto: string | null;
    // Computed by the resource query.
    declare best_e1rm?: number | null;
    declare best_weight?: number | null;
    declare last_done_at?: string | null;
}

export class RoutineExercise extends Model {
    static tableName = 'routine_exercises';
    $beforeInsert(): void { stampOwner(this); }
    declare id: number;
    declare routine_id: number;
    declare exercise_id: number;
    declare sort: number;
    declare sets: number;
    declare rep_min: number | null;
    declare rep_max: number | null;
    declare rest_seconds: number | null;
    declare superset: string | null;
    declare notes: string | null;

    static get relationMappings() {
        return {
            exercise: { relation: Model.BelongsToOneRelation, modelClass: Exercise, join: { from: 'routine_exercises.exercise_id', to: 'exercises.id' } },
        };
    }
}

export class Routine extends Timestamped {
    static tableName = 'routines';
    declare id: number;
    declare name: string;
    declare notes: string | null;
    declare sort: number;
    declare archived_at: string | null;
    declare items?: RoutineExercise[];

    static get relationMappings() {
        return {
            items: { relation: Model.HasManyRelation, modelClass: RoutineExercise, join: { from: 'routines.id', to: 'routine_exercises.routine_id' } },
        };
    }
}

export class WorkoutSet extends Timestamped {
    static tableName = 'workout_sets';
    declare id: number;
    declare workout_id: number;
    declare exercise_id: number;
    declare exercise_order: number;
    declare set_number: number;
    declare weight: number | null;
    declare reps: number | null;
    declare rpe: number | null;
    declare is_warmup: boolean | number;
    declare e1rm: number | null;
    declare client_id: string | null;
    declare done_at: string | null;

    static get relationMappings() {
        return {
            exercise: { relation: Model.BelongsToOneRelation, modelClass: Exercise, join: { from: 'workout_sets.exercise_id', to: 'exercises.id' } },
        };
    }
}

export class Workout extends Timestamped {
    static tableName = 'workouts';
    declare id: number;
    declare routine_id: number | null;
    declare name: string | null;
    declare started_at: string;
    declare ended_at: string | null;
    declare notes: string | null;
    declare archived_at: string | null;
    // Computed by the resource query.
    declare set_count?: number;
    declare volume?: number;

    static get relationMappings() {
        return {
            routine: { relation: Model.BelongsToOneRelation, modelClass: Routine, join: { from: 'workouts.routine_id', to: 'routines.id' } },
            sets: { relation: Model.HasManyRelation, modelClass: WorkoutSet, join: { from: 'workouts.id', to: 'workout_sets.workout_id' } },
        };
    }
}

export class BodyMetric extends Timestamped {
    static tableName = 'body_metrics';
    declare id: number;
    declare date: string;
    declare weight_kg: number | null;
    declare waist_cm: number | null;
    declare body_fat: number | null;
    declare neck_cm: number | null;
    declare shoulders_cm: number | null;
    declare chest_cm: number | null;
    declare arm_cm: number | null;
    declare forearm_cm: number | null;
    declare hips_cm: number | null;
    declare thigh_cm: number | null;
    declare calf_cm: number | null;
    declare photo: string | null;
    declare notes: string | null;
}

/** A line of the food log (src/nutrition.ts). */
export class FoodEntry extends Model {
    static tableName = 'food_entries';
    declare id: number;
    declare date: string;
    declare meal: string | null;
    declare label: string;
    declare kcal: number | null;
    declare protein: number | null;
    declare carbs: number | null;
    declare fat: number | null;
    declare estimated: boolean;
    $beforeInsert(): void { (this as any).created_at ??= now(); stampOwner(this); }
}

/** A food added by the account, values per 100 g. */
export class MyFood extends Timestamped {
    static tableName = 'my_foods';
    declare id: number;
    declare name: string;
    declare search: string;
    declare kcal: number | null;
    declare protein: number | null;
    declare carbs: number | null;
    declare fat: number | null;
    declare portion_label: string | null;
    declare portion_grams: number | null;
    $beforeInsert(): void { super.$beforeInsert(); this.search = searchable(this.name ?? ''); }
    $beforeUpdate(): void { super.$beforeUpdate(); if (this.name !== undefined) this.search = searchable(this.name); }
}

/** An ingredient of a recipe: a food and its quantity; the food's values per 100 g are copied when it is saved. */
export class RecipeItem extends Model {
    static tableName = 'recipe_items';
    declare id: number;
    declare recipe_id: number;
    declare food_ref: string;
    declare name: string;
    declare grams: number;
    declare kcal: number | null;
    declare protein: number | null;
    declare carbs: number | null;
    declare fat: number | null;
    declare sort: number;
    private async copyValues(): Promise<void> {
        if (this.food_ref === undefined) return;
        const { foodChoice } = await import('../foods.ts');
        const choice = this.food_ref.startsWith('recipe:') ? null : await foodChoice(this.food_ref);
        if (!choice) throw new Error('Aliment introuvable dans la recette.');
        Object.assign(this, { name: choice.name.slice(0, 250), ...choice.per100 });
    }
    async $beforeInsert(): Promise<void> { stampOwner(this); await this.copyValues(); }
    async $beforeUpdate(): Promise<void> { await this.copyValues(); }
}

/** A recipe of the account: its ingredients, for a number of servings. */
export class Recipe extends Timestamped {
    static tableName = 'recipes';
    declare id: number;
    declare name: string;
    declare search: string;
    declare servings: number;
    declare notes: string | null;
    declare items?: RecipeItem[];
    // Computed by the resource query.
    declare item_count?: number;
    $beforeInsert(): void { super.$beforeInsert(); this.search = searchable(this.name ?? ''); }
    $beforeUpdate(): void { super.$beforeUpdate(); if (this.name !== undefined) this.search = searchable(this.name); }

    static get relationMappings() {
        return {
            items: { relation: Model.HasManyRelation, modelClass: RecipeItem, join: { from: 'recipes.id', to: 'recipe_items.recipe_id' } },
        };
    }
}