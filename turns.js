/**
 * Holding Tool Responses back while something else decides what a character does.
 *
 * Direct makes a character act in its own voice, following your direction: while it does, that
 * character's Tool Response must not replace the reply. (Kept in its own module, with no
 * imports, so tools can use it without import cycles.)
 */

let holds = 0;

/** Whether Tool Responses are held back right now. */
export const toolResponsesHeld = () => holds > 0;

/**
 * Runs fn with Tool Responses held back (characters reply as usual while it runs).
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function holdToolResponses(fn) {
    holds++;
    try {
        return await fn();
    } finally {
        holds--;
    }
}
