import {cardFor,duplicateForRun,verifyCard,rebind} from './cards.js';
import {capture,stripDB,databaseEntry,waitDB,initialize,hasDB,stockDB} from './memory.js';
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
    const record = { id: run.id, title: run.title, mode: run.mode, avatar: run.avatar, parentAvatar:run.parentAvatar,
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
    const seen=new Set();
    const copies = new Set(library().runs.map(r => r.book).filter(Boolean));
    for (const key of ['characterLore','chatLore','globalLore','personaLore']) {
        const entries = groups[key];
        if (!Array.isArray(entries)) continue;
        for (let i = entries.length - 1; i >= 0; i--) {
            const name = entries[i].world;
            if (run?.book && name === run.book) {
                const uid=entries[i].uid;
                if(run.parentAvatar && uid!=null && seen.has(uid)) entries.splice(i,1);
                if(uid!=null) seen.add(uid);
                continue;
            }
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
async function backupRequest(action, body) {
    const response=await fetch('/api/backups/chat/'+action,{
        method:'POST',headers:ctx().getRequestHeaders(),body:JSON.stringify(body)
    });
    if (!response.ok) throw Error('读取 TT 备份失败（'+response.status+'）。');
    return response;
}

async function recoverRun(api, origin, row, load, readOnly) {
    const active=here();
    const prefix='chat_'+row.avatar.replace(/\.[^.]+$/,'')+'_';
    const list=await (await backupRequest('get',{detail:'catalog'})).json();
    if (!Array.isArray(list)) throw Error('TT 没有返回可用的备份列表。');
    const candidates=list.filter(e=>typeof e?.file_name==='string' && e.file_name.startsWith(prefix)
        && /^\d{8}-\d{6}\.jsonl$/i.test(e.file_name.slice(prefix.length)))
        .sort((a,b)=>b.file_name.localeCompare(a.file_name));
    let unreadable=0;
    for (const {file_name:name} of candidates) {
        check(active);
        let data;
        try {
            const text=await (await backupRequest('download',{name})).text();
            const first=JSON.parse(text.split('\n',1)[0].replace(/^\uFEFF/,''));
            if (first?.chat_metadata?.[KEY]?.id!==row.id) continue;
            data=api.jsonlToPayload(text);
        } catch { unreadable++; continue; }
        const metadata=data?.[0]?.chat_metadata;
        const run=metadata?.[KEY];
        if(!run || run.id!==row.id || run.file!==row.file || run.avatar!==origin.avatar ||
            run.main!==row.main || run.book!==row.book || metadata.world_info!==row.book ||
            (run.parentAvatar||'')!==(row.parentAvatar||'') || !!run.archived!==!!row.archived ||
            typeof run.content!=='string' || typeof run.title!=='string') continue;
        check(active);
        const question=readOnly ? '读取这份备份继续操作？不会改动聊天文件。'
            : '恢复到原剧场文件并继续？主线聊天和备份不变。';
        if (!confirm('原剧场聊天缺失。找到匹配备份：'+name+'（'+(data.length-1)+' 条消息）。\n'+question))
            throw Error('已取消读取备份。');
        check(active);
        if(readOnly) return data;
        const recent=await load();
        check(active);
        if(!Array.isArray(recent) || recent.length) throw Error('原文件状态已变化，未写入。请重新打开剧场。');
        await api.saveCharacterChatPayload({...target(origin,row.file),payload:data,force:false});
        const saved=await load();
        check(active);
        if(saved?.[0]?.chat_metadata?.[KEY]?.id!==row.id || saved.length!==data.length)
            throw Error('恢复后核对失败，请检查 TT 聊天列表。');
        return saved;
    }
    throw Error('找不到剧场文件 '+row.file+'.jsonl，未找到归属匹配的备份。请检查是否改名或只同步了设置。'+
        (unreadable?'有 '+unreadable+' 份备份无法读取。':''));
}
export async function readChat(origin, file, readOnly=false) {
    const api = await transport();
    const load=()=>api.loadCharacterChatPayload({...target(origin,file),allowNotFound:true});
    const data=await load();
    if (data?.[0]?.chat_metadata) return data;
    const row=library().runs.find(r=>r.file===file && r.avatar===origin.avatar && file==='IF-'+r.id);
    if (row && Array.isArray(data) && !data.length) return recoverRun(api,origin,row,load,readOnly);
    throw Error('找不到完整聊天文件 '+file+'.jsonl，请检查是否已改名或删除。');
}
export async function openChat(origin, file, expectedId, avatar=origin.avatar) {
    const dest=cardFor(origin,avatar);
    check(origin);
    await waitDB(origin.file,!expectedId);
    check(origin);
    await ctx().saveChat();
    check(origin);
    const data = await readChat(dest, file);
    if (data[0].chat_metadata[KEY]?.id !== expectedId) throw Error('目标聊天归属已变更，已停止切换。');
    const run=data[0].chat_metadata[KEY];
    if(expectedId){
        if(run.avatar!==dest.avatar || run.file!==file || run.archived) throw Error('角色或聊天归属已变更。');
        if(run.acu && !hasDB()) throw Error('本场需要启用龙血玄黄。');
        if(stockDB() && !run.parentAvatar) throw Error('请先创建独立副本。');
        if(run.parentAvatar) await verifyCard(run);
    }
    await waitDB(origin.file,!expectedId);
    check(origin);
    await ctx().openCharacterChat(file, dest.avatar);
    check({ ...dest, file });
    if (current()?.id !== expectedId) throw Error('聊天打开后归属不一致，已停止。');
    if (hasDB()) await waitDB(file,!expectedId && !window.IFTheatreACU && !stockDB());
    check({ ...dest, file });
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
    if (current() || ctx().characters[ctx().characterId]?.data?.extensions?.ifTheatreOwner) throw Error('请先返回原角色的主线聊天。');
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
    if(!!snapshot!==hasDB()) throw Error('数据库加载状态变化，请重新创建。');
    const destination=stockDB() ? await duplicateForRun(origin,run,()=>check(origin)) : origin;
    check(origin);
    await api.saveCharacterChatPayload({ ...target(destination, file), payload: [header, ...messages] });
    remember(run);
    if (run.initializing) pending.set(id,snapshot);
    check(origin);
    await openChat(origin, file, id,run.avatar);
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
    const switching=!!(change.book && run.parentAvatar);
    if(switching) {
        await rebind(run,change.book);
        check(origin);
    }
    Object.assign(run, change);
    c.chatMetadata.world_info = run.book;
    try {
        await c.saveMetadata();
    } catch (error) {
        if (switching) await rebind(run,old.book);
        Object.assign(run, old);
        c.chatMetadata.world_info = previous;
        throw error;
    }
    remember(run);
    check(origin);
}

export async function migrate(origin,row) {
    check(origin);
    if (!stockDB() || current() || row.parentAvatar || origin.avatar!==row.avatar || row.archived)
        throw Error('请从原卡主线创建副本。');
    await waitDB(origin.file);
    const api=await transport();
    const [oldHeader,...messages]=structuredClone(await readChat(origin,row.file));
    const old=oldHeader.chat_metadata[KEY];
    if (old?.id!==row.id || old.avatar!==origin.avatar || old.archived || old.parentAvatar || old.initializing)
        throw Error('原剧场状态不允许复制。');
    check(origin);
    const id=crypto.randomUUID(),file='IF-'+id;
    const book=await copyBook(origin,old.book,id.slice(0,8),old.dbNames);
    const run={...old,id,file,book,acu:true,title:old.title+' · 独立版'};
    const dest=await duplicateForRun(origin,run,()=>check(origin));
    const header={user_name:'unused',character_name:'unused',chat_metadata:{
        integrity:crypto.randomUUID(),[KEY]:run,world_info:book}};
    await api.saveCharacterChatPayload({...target(dest,file),payload:[header,...messages]});
    remember(run);
    check(origin);
    await openChat(origin,file,id,run.avatar);
}
export async function saveAsScript(origin,row) {
    const [head]=await readChat(cardFor(origin,row.avatar),row.file,true);
    check(origin);
    const run=head.chat_metadata[KEY];
    if(!run || run.id!==row.id || run.avatar!==row.avatar) throw Error('无法核实剧场归属。');
    const {title,mode,content,note='',opening='',history=mode==='branch'?'copy':'empty',
        memory=history==='copy'?'inherit':'blank'}=run;
    const scripts=library().scripts;
    const fields={title,mode,content,note,opening,history,memory};
    if(scripts.some(s=>(s.title===title || s.originRun===run.id) &&
        Object.keys(fields).every(k=>k==='title'||s[k]===fields[k]))) return;
    let name=title,n=2;
    while(scripts.some(s=>s.title===name)) name=title+' ('+(n++)+')';
    scripts.unshift({...fields,title:name,id:crypto.randomUUID(),originRun:run.id});
    ctx().saveSettingsDebounced();
}
