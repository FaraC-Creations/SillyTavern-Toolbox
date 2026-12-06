/**
 * Reasoning ("thinking") for Toolbox requests. The setting is the Extension Framework's
 * (Extensions → Toolbox → Reasoning, or the framework's default): off where possible, low, or
 * the same as chat. The framework applies it, adds room for models that reason anyway, and asks
 * once more without reasoning when a reply is all reasoning (Extension Framework settings).
 * Each tool can choose its own in its panel.
 */

import { fw } from './fw.js';

/** [{ value: 'off'|'low'|'chat', label }] */
export const REASONING_MODES = [
    { value: 'off', label: 'Off where possible' },
    { value: 'low', label: 'Low' },
    { value: 'chat', label: 'Same as chat' },
];

/** A tool's reasoning choice as a mode (undefined: the Toolbox's setting). */
export function toolReasoning(state) {
    const v = state?.reasoning;
    return REASONING_MODES.some((m) => m.value === v) ? v : undefined;
}

/** The Toolbox's reasoning setting as a mode. */
export const toolboxReasoning = () => fw().settings.get('Toolbox', 'reasoningMode');

/** Whether a tool reasons at all: its own choice, or the Toolbox's setting, isn't Off. */
export const toolReasons = (state) => (toolReasoning(state) ?? toolboxReasoning()) !== 'off';

/** The Toolbox's "Continue unfinished reasoning" (its own, or the framework default). */
export const toolboxContinues = () => Math.max(0, Number(fw().settings.get('Toolbox', 'reasoningContinues')) || 0);

/** A tool's own number of continues (undefined: the Toolbox's setting). */
export function toolContinues(state) {
    const v = state?.continues;
    return Number.isInteger(v) && v >= 0 ? v : undefined;
}
