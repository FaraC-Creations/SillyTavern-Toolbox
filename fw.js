/**
 * The Extension Framework, once loaded (index.js loads it before anything else runs).
 */
export const EXT = 'Toolbox';
export const FRAMEWORK_MAJOR = 2;

let framework = null;

export function setFramework(fw) {
    framework = fw;
}

/** The framework. Throws if used before index.js loaded it. */
export function fw() {
    if (!framework) throw new Error('Toolbox: the Extension Framework is not loaded yet.');
    return framework;
}

/**
 * Toasts through the framework (its durations and size). toast.info(message, title?).
 * A title other than the extension's name is shown as given.
 */
const send = (type) => (message, title = null, o = {}) => {
    try {
        return fw().toast.toast(EXT, type, message, { title: title && title !== 'Toolbox' ? title : null, ...o });
    } catch {
        globalThis.toastr?.[type]?.(String(message ?? ''), 'Toolbox');
        return null;
    }
};
/** A toast that stays until the work ends; toast.clear(handle) closes it. */
const progress = (message, title = null) => {
    try {
        return fw().toast.progress(EXT, message, { title: title && title !== 'Toolbox' ? title : null });
    } catch {
        return { update() {}, done() {} };
    }
};
export const toast = {
    info: send('info'), success: send('success'), warning: send('warning'), error: send('error'),
    progress, clear: (handle) => handle?.done?.(),
};

/**
 * The framework's reasoning box: hidden until the model reasons, starts collapsed.
 * @param {{ label?: string, className?: string }} [o]
 */
export const reasoningBox = (o) => fw().dom.reasoningBox(o);

/** Status text for a continue of unfinished reasoning. */
export const continueText = (r) => fw().generation.continueText(r);

/**
 * The framework's Answer now button: shown only while the AI is thinking.
 * @param {{ className?: string, iconOnly?: boolean }} [o]
 */
export const answerNowButton = (o) => fw().dom.answerNowButton(o);
