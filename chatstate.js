/**
 * Tool settings kept in the chat file (the Extension Framework's per-chat data), so they belong
 * to one chat and travel with it into exports and branches: the request line and the context
 * choice.
 */

import { EXT, fw } from './fw.js';

const ctx = () => SillyTavern.getContext();

/** This chat's stored data for a tool, or null. */
export function chatToolData(toolId, create = false) {
    if (!fw().chat.hasChat()) return null;
    const root = fw().chat.chatData(EXT, { create });
    if (!root.tools || typeof root.tools !== 'object') {
        if (!create) return null;
        root.tools = {};
    }
    if (!root.tools[toolId] || typeof root.tools[toolId] !== 'object') {
        if (!create) return null;
        root.tools[toolId] = {};
    }
    return root.tools[toolId];
}

export function getChatValue(toolId, key) {
    return chatToolData(toolId)?.[key];
}

export function setChatValue(toolId, key, value) {
    const data = chatToolData(toolId, true);
    if (!data) return;
    if (value === undefined) delete data[key];
    else data[key] = value;
    fw().chat.saveChatData();
}
