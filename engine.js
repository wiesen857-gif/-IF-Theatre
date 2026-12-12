import {capture,stripDB,databaseEntry,waitDB,initialize,hasDB} from './memory.js';
const pending = new Map();
export const KEY = 'ifTheatreV1';
export const modes = { branch: 'IF 分支', parallel: '平行世界', fresh: '全新世界' };
export const ctx = () => globalThis.SillyTavern.getContext();
export const current = () => ctx().chatMetadata?.[KEY];
export function library() {
    return ctx().extensionSettings[KEY] ??= { scripts: [], runs: [] };
}
export function remember(run) {
    const list = library().runs;
    const record = { id: run.id, title: run.title, mode: run.mode, avatar: run.avatar,
        file: run.file, main: run.main, archived: run.archived, book: run.book };
    const index = list.findIndex(r => r.id === run.id);
    if (index >= 0 && JSON.stringify(list[index]) === JSON.stringify(record)) return;
    if (index >= 0) list[index] = record;
    else list.unshift(record);
    ctx().saveSettingsDebounced();
}
export function here() {
    const c = ctx();
    const card = c.characters[c.characterId];
    const file = c.getCurrentChatId();
    if (c.groupId || !card?.avatar || !file) throw Error('请先打开一张角色卡的单人聊天。');
    return { avatar: card.avatar, name: card.name, file };
}
export function check(origin) {
    const now = here();
    if (now.file !== origin.file || now.avatar !== origin.avatar) throw Error('聊天已切换，请重新打开剧场。');
}
export function prompt(run) {
    if (!run || run.archived) return '';
    const direction = {
        branch: run.history === 'empty' ? '从剧本指定的分歧点开始演绎。' : '沿用分歧点之前的经历，从最后一幕继续，之后允许新的选择。',
        parallel: '沿用角色和原世界背景，从剧本指定的时间与关系开始。没有写明的主线经历视为未发生。',
        fresh: '保留人物的核心性格、外貌和说话习惯。身份、时代、关系与世界规则以本剧本为准，忽略冲突的原背景。',
    }[run.mode];
    return ctx().substituteParams(['【平行剧场 · '+modes[run.mode]+'】', direction,
        '仅演绎当前剧本，尊重玩家的选择，不替玩家决定行动。直接写剧情，无需解释剧场机制。',
        run.title, run.content, run.note].filter(Boolean).join('\n'));
}
export function filterLore(groups) {
    const run = current();
    const copies = new Set(library().runs.map(r => r.book).filter(Boolean));
    for (const key of ['characterLore','chatLore','globalLore','personaLore']) {
        const entries = groups[key];
        if (!Array.isArray(entries)) continue;
        for (let i = entries.length - 1; i >= 0; i--) {
            const name = entries[i].world;
            if (run?.book && name === run.book) continue;
            if (run && databaseEntry(entries[i],run.dbNames)) { entries.splice(i,1); continue; }
            if (copies.has(name) || (run && (run.onlyBook || name === run.source || key === 'chatLore'))) {
                entries.splice(i, 1);
            }
        }
    }
}
const transport = () => import('/scripts/chat-payload-transport.js');
function target(origin, fileName) {
    return { avatarUrl: origin.avatar, characterName: origin.name, fileName };
}
export async function readChat(origin, file) {
    const api = await transport();
    const data = await api.loadCharacterChatPayload(target(origin, file));
    if (!data?.[0]?.chat_metadata) throw Error('找不到对应聊天，请检查聊天是否被重命名或删除。');
    return data;
}
export async function openChat(origin, file, expectedId) {
    check(origin);
    await waitDB(origin.file,!expectedId);
    check(origin);
    await ctx().saveChat();
    check(origin);
    const data = await readChat(origin, file);
    if (data[0].chat_metadata[KEY]?.id !== expectedId) throw Error('目标聊天归属已变更，已停止切换。');
    if (expectedId && data[0].chat_metadata[KEY].acu && !hasDB()) throw Error('请先启用龙血玄黄与兼容入口。');
    await waitDB(origin.file,!expectedId);
    check(origin);
    await ctx().openCharacterChat(file, origin.avatar);
    check({ ...origin, file });
    if (current()?.id !== expectedId) throw Error('聊天打开后归属不一致，已停止。');
    if (window.IFTheatreACU) await waitDB(file);
    check({ ...origin, file });
}
export async function copyBook(origin, source, id, names = current()?.dbNames) {
    const c = ctx();
    if (source && !c.getWorldInfoNames().includes(source)) throw Error('原书已移除，请重新选择。');
    const data = source ? structuredClone(await c.loadWorldInfo(source)) : { entries: {} };
    if (!data?.entries || typeof data.entries !== 'object') throw Error('无法读取原世界书。');
    for (const [key,entry] of Object.entries(data.entries)) {
        if (databaseEntry(entry,names)) delete data.entries[key];
        else delete entry.world;
    }
    const name = 'IF-' + id + '-' + crypto.randomUUID().slice(0, 8);
    check(origin);
    if (c.getWorldInfoNames().includes(name)) throw Error('副本重名，请重试。');
    await c.saveWorldInfo(name, data, true);
    await c.updateWorldInfoList();
    check(origin);
    if (!ctx().getWorldInfoNames().includes(name)) throw Error('世界书保存后未出现在列表，请刷新后重试。');
    return name;
}
export async function createRun(origin, script) {
    check(origin);
    if (current()) throw Error('请先返回主线。');
    await waitDB(origin.file);
    check(origin);
    const api = await transport();
    await ctx().saveChat();
    check(origin);
    const history = script.history ?? (script.mode === 'branch' ? 'copy' : 'empty');
    const memory = script.memory ?? (history === 'copy' ? 'inherit' : 'blank');
    const messages = history === 'copy' ? structuredClone((await readChat(origin, origin.file)).slice(1)) : [];
    await waitDB(origin.file);
    check(origin);
    const snapshot = capture(memory,history);
    const nativeCopy = memory === 'inherit' && history === 'copy' && messages.length > 0 &&
        (!snapshot || messages.some(m=>Object.keys(m).some(k=>/^TavernDB_ACU_(IsolatedData|IndependentData|Data|NativeSwipeState)$/.test(k))));
    if (!nativeCopy) messages.forEach(stripDB);
    check(origin);
    const id = crypto.randomUUID();
    const file = 'IF-' + id;
    const book = await copyBook(origin, script.source, id.slice(0, 8),snapshot?.custom);
    const run = { ...script, history,memory,acu:!!snapshot,dbNames:snapshot?.custom || [],
        initializing:!!snapshot && !nativeCopy, id, file, main: origin.file, avatar: origin.avatar, book, archived: false };
    const header = { user_name: 'unused', character_name: 'unused',
        chat_metadata: { integrity: crypto.randomUUID(), [KEY]: run, world_info: book } };
    if (script.opening) messages.push({ is_user: false, is_system: false, name: origin.name,
        mes: ctx().substituteParams(script.opening), send_date: new Date().toISOString(), extra: {} });
    if (snapshot && !messages.length) messages.push({is_user:false,is_system:false,name:origin.name,
        mes:'',send_date:new Date().toISOString(),extra:{ifTheatreAnchor:true}});
    await api.saveCharacterChatPayload({ ...target(origin, file), payload: [header, ...messages] });
    remember(run);
    if (run.initializing) pending.set(id,snapshot);
    check(origin);
    await openChat(origin, file, id);
    if (run.initializing) await retryMemory();
}
export async function retryMemory() {
    const origin=here(), run=current();
    const snapshot=pending.get(run?.id);
    if (!run?.initializing || !snapshot) throw Error('初始化快照已失效，请返回主线重新创建。');
    await initialize(run,snapshot,()=>check(origin));
    await updateRun(origin,{initializing:false});
    pending.delete(run.id);
}
export async function updateRun(origin, change) {
    check(origin);
    const c = ctx();
    const run = current();
    if (!run || run.archived) throw Error('当前剧场不可修改。');
    const old = { ...run };
    const previous = c.chatMetadata.world_info;
    Object.assign(run, change);
    c.chatMetadata.world_info = run.book;
    try {
        await c.saveMetadata();
    } catch (error) {
        Object.assign(run, old);
        c.chatMetadata.world_info = previous;
        throw error;
    }
    remember(run);
    check(origin);
}
