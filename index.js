/**
 * Toolbox for SillyTavern: special storytelling prompts (CYOA, Snapshot,
 * Mindview, Fast Forward, ...) behind one button.
 *
 * Built on the Extension Framework (windows, toasts, settings, sending, pictures), which must
 * be installed (decision D3).
 *
 * Other extensions can add tools:
 *   window.Toolbox.registerTool({ id, name, defaultPrompt, ... })
 */

import { loadFramework } from './loader.js';
import { EXT, FRAMEWORK_MAJOR, fw, setFramework, toast } from './fw.js';
import { loadBuiltinTools } from './tools/index.js';
import { registerTool, unregisterTool, getTools, getTool, onToolsChanged } from './registry.js';
import { getSettings, clearSessionValues } from './settings.js';
import { preloadWorldInfo } from './lorebooks.js';
import { installDirectSwipeHook } from './tools/direct.js';
import { installSwipes } from './swipes.js';
import { openToolbox, closeToolbox } from './popup.js';
import { syncToolCommands } from './commands.js';
import { syncCustomTools } from './customtools.js';
import { mountSettingsPanel } from './settings-panel.js';
import { h } from './dom.js';
import { attachQuickBar, closeQuickBar } from './quickbar.js';
import { applyScale } from './windowing.js';
import { registerCharacterButton, registerToolResponseCommand, openToolResponse } from './toolresponse-ui.js';
import { registerTurnResponder } from './toolresponse.js';

const WAND_ID = 'toolbox_wand_button';
const INPUT_ID = 'toolbox_input_button';

let removeInputButton = null;

/** The Toolbox button right of the wand, in the framework's slot (decision D41), when it's switched on. */
function updateInputButton() {
    const show = !!getSettings().showInputButton;
    if (!show) {
        closeQuickBar();
        removeInputButton?.();
        removeInputButton = null;
        return;
    }
    if (removeInputButton) return;
    const button = h('div', {
        id: INPUT_ID,
        class: 'fa-solid fa-toolbox interactable',
        tabindex: '0',
        role: 'button',
        title: 'Toolbox (hover or hold for quick tools)',
        'aria-label': 'Open the Toolbox',
        onclick: () => openToolbox(),
    });
    attachQuickBar(button);
    removeInputButton = fw().entry.addInputButton({ ext: EXT, id: 'toolbox', priority: 40, element: button, label: 'Toolbox' });
}

function registerSlashCommand() {
    const { SlashCommandArgument, ARGUMENT_TYPE } = SillyTavern.getContext();
    fw().entry.registerCommand(EXT, {
        name: 'toolbox',
        helpString: 'Opens the Toolbox. Optionally give a tool id to open it directly, e.g. <code>/toolbox snapshot</code>.',
        unnamedArgumentList: [
            SlashCommandArgument.fromProps({
                description: 'tool id',
                typeList: [ARGUMENT_TYPE.STRING],
                isRequired: false,
                enumProvider: () => getTools().map((t) => ({ value: t.id, description: t.name })),
            }),
        ],
        callback: (_args, value) => {
            const id = String(value ?? '').trim().toLowerCase();
            if (id && !getTool(id)) toast.warning(`No tool called "${id}".`, 'Toolbox');
            openToolbox(getTool(id) ? id : undefined);
            return '';
        },
    });
}

/** Without the framework, the Toolbox doesn't start (decision D3) and says why in its drawer. */
function showMissingFramework(message) {
    console.error('[Toolbox]', message);
    globalThis.toastr?.error?.(message, 'Toolbox', { timeOut: 15000 });
    const column = document.getElementById('extensions_settings') ?? document.getElementById('extensions_settings2');
    if (!column || document.getElementById('toolbox_settings')) return;
    const box = document.createElement('div');
    box.id = 'toolbox_settings';
    box.innerHTML = '<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>Toolbox</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><p></p></div></div>';
    box.querySelector('p').textContent = message;
    column.append(box);
}

jQuery(async () => {
    try {
        setFramework(await loadFramework({ major: FRAMEWORK_MAJOR }));
    } catch (error) {
        showMissingFramework(error.message);
        return;
    }
    try {
        fw().register(EXT, { displayName: 'Toolbox' });
        getSettings();
        for (const tool of await loadBuiltinTools()) registerTool(tool);
        preloadWorldInfo();
        installDirectSwipeHook();
        installSwipes();
        registerTurnResponder();
        const { eventSource, eventTypes } = SillyTavern.getContext();
        eventSource.on(eventTypes.CHAT_CHANGED, clearSessionValues);
        // The interface size is the framework's: follow it everywhere the Toolbox is on screen.
        fw().settings.onSettingsChanged(({ key }) => { if (key === 'scale') applyScale(); });
        fw().entry.addWandItem({ id: WAND_ID, label: 'Toolbox', icon: 'fa-toolbox', onClick: () => openToolbox() });
        updateInputButton();
        mountSettingsPanel({ onInputButtonChange: updateInputButton });
        registerSlashCommand();
        registerToolResponseCommand();
        // The Tool Response button on characters.
        registerCharacterButton();
        syncCustomTools();
        syncToolCommands();
        onToolsChanged(syncToolCommands);

        window.Toolbox = Object.freeze({ registerTool, unregisterTool, getTools, open: openToolbox, close: closeToolbox, openToolResponse });
        console.debug('[Toolbox] ready');
    } catch (err) {
        console.error('[Toolbox] failed to start', err);
        toast.error('Toolbox failed to start. See the browser console for details.', 'Toolbox');
    }
});
