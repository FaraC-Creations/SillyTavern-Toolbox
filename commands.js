/**
 * One slash command per tool: its name in lowercase with spaces and symbols removed
 * (/cyoa, /fastforward, /mynewtool). Commands follow the tool list: renamed or
 * deleted custom tools have their old command removed.
 */

import { getTools } from './registry.js';
import { commandName } from './popup.js';
import { launchTool, interfaceFor } from './quick.js';
import { macros } from './generate.js';

/** command name → tool id, for the commands Toolbox owns. */
const owned = new Map();

const parser = () => SillyTavern.getContext().SlashCommandParser;

/** True if a command with this name exists and is not one of ours (or is ours but for another tool). */
export function isCommandTaken(name, toolId = null) {
    if (!name) return true;
    if (name === 'toolbox') return true;
    if (owned.has(name)) return owned.get(name) !== toolId;
    try {
        return !!parser()?.commands?.[name];
    } catch {
        return false;
    }
}

function unregister(name) {
    try {
        const commands = parser()?.commands;
        if (commands && commands[name]) delete commands[name];
    } catch (err) {
        console.warn(`[Toolbox] Could not remove /${name}`, err);
    }
    owned.delete(name);
}

function describe(tool) {
    if (tool.output.kind === 'choices') return 'Shows the options in a pop-up, where you can edit them and post one.';
    if (tool.output.kind === 'custom') return 'Shows the result in a review pop-up before anything is saved.';
    return 'Posts the result to the chat using the tool\'s saved visibility settings.';
}

/** Brings the registered commands in line with the current tool list. */
export function syncToolCommands() {
    let api;
    try {
        api = SillyTavern.getContext();
    } catch {
        return;
    }
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = api;
    const wanted = new Map(getTools().map((t) => [commandName(t), t]).filter(([name]) => name && name !== 'toolbox'));

    for (const [name, toolId] of [...owned]) {
        if (wanted.get(name)?.id !== toolId) unregister(name);
    }
    for (const [name, tool] of wanted) {
        if (owned.get(name) === tool.id) continue;
        if (!owned.has(name) && SlashCommandParser?.commands?.[name]) {
            console.warn(`[Toolbox] /${name} already belongs to something else; ${tool.name} gets no command.`);
            continue;
        }
        try {
            const example = macros(tool.request.placeholder || '');
            SlashCommandParser.addCommandObject(SlashCommand.fromProps({
                name,
                helpString: `${tool.name}: ${tool.summary || tool.description || 'Toolbox tool'}. Text after the command is <i>${tool.request.label}</i>${tool.request.required ? '' : ' (optional)'}. Uses the settings last chosen for this tool in the Toolbox (or opens it, depending on Extensions → Toolbox → Interfaces). ${describe(tool)}${example ? ` Example: <code>/${name} ${example}</code>` : ''}`,
                unnamedArgumentList: [
                    SlashCommandArgument.fromProps({
                        description: tool.request.label,
                        typeList: [ARGUMENT_TYPE.STRING],
                        isRequired: !!tool.request.required,
                    }),
                ],
                callback: async (_args, value) => {
                    const text = Array.isArray(value) ? value.join(' ') : String(value ?? '');
                    // Instant runs finish before the command returns; pop-ups are left open for you.
                    if (interfaceFor('command') === 'instant') await launchTool(tool.id, 'command', text);
                    else launchTool(tool.id, 'command', text);
                    return '';
                },
            }));
            owned.set(name, tool.id);
        } catch (err) {
            console.warn(`[Toolbox] Could not register /${name}`, err);
        }
    }
}
