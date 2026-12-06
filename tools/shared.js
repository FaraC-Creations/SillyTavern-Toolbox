/** Pieces shared by several tools. */

export const DETAIL_CHOICES = Object.freeze([
    { value: 'brief', label: 'Brief', prompt: 'Keep it brief: one to three sentences.' },
    { value: 'moderate', label: 'Moderate', prompt: 'Write one well-developed paragraph.' },
    { value: 'detailed', label: 'Detailed', prompt: 'Write two or three rich, specific paragraphs.' },
    { value: 'exhaustive', label: 'Exhaustive', prompt: 'Be thorough: several paragraphs that cover every notable detail.' },
]);

/**
 * A "level of detail" drop-down whose text fills {{detail}}.
 * @param {string} [defaultValue]
 */
export function detailOption(defaultValue = 'moderate') {
    return {
        id: 'detail',
        type: 'select',
        label: 'Level of detail',
        default: defaultValue,
        choices: DETAIL_CHOICES,
    };
}

/** Opening line that keeps the model from continuing the roleplay. */
export const PAUSE = '[Pause the roleplay. This is a separate task: do not continue the story, and do not write as any character.]';

/** Rounds to the nearest 5, never below 5. */
export const round5 = (n) => Math.max(5, Math.round(Number(n) / 5) * 5);

/** The 85–115% range around a word target, rounded to the nearest 5. */
export function wordRange(target) {
    const n = Number(target);
    return [round5(n * 0.85), round5(n * 1.15)];
}

/**
 * "Word target: between 85 and 115 words in total." for a target, or '' for none.
 * @param {number|string} target
 * @param {string} [scope] e.g. 'in total', 'for each option'
 * @param {string} [unit] 'words' or 'tags'
 */
export function wordText(target, scope = 'in total', unit = 'words') {
    const n = Number(target);
    if (target === '' || target === null || target === undefined || !Number.isFinite(n) || n <= 0) return '';
    const [low, high] = wordRange(n);
    return `Word target: between ${low} and ${high} ${unit} ${scope}. This takes priority over any other length guidance.`.replace(/\s+\./, '.');
}

/**
 * Optional word target. Fills {{words}}; if the prompt has no {{words}}, the
 * text is added to the end of the prompt. Empty means no target.
 * @param {{ scope?: string, unit?: string, multiplier?: (values: object) => number }} [opts]
 */
export function wordOption({ scope = 'in total', unit = 'words', multiplier = () => 1 } = {}) {
    return {
        id: 'words',
        type: 'number',
        allowEmpty: true,
        min: 5,
        step: 5,
        default: '',
        label: 'Word target',
        placeholder: 'Any length',
        hint: `Optional. The AI aims for 85–115% of this many ${unit} ${scope}.`.replace(/\s+\./, '.'),
        appendIfMissing: true,
        format: (value) => wordText(value, scope, unit),
        /** Tokens to allow for the answer. */
        tokens: (value, values) => Math.round(Number(value) * 1.15 * 2 * (multiplier(values) || 1)) + 150,
    };
}
