import {cardFor} from './cards.js';
import {mountDock} from './dock.js';
import { KEY, modes, ctx, current, library, remember, here, check, prompt, filterLore,
    readChat, openChat, copyBook, createRun, updateRun, retryMemory, migrate, saveAsScript } from './engine.js';
import {databaseNotice,generationError,waitDB,hasDB,databaseEntry,stockDB,changedChat} from './memory.js';

const node = (tag, text = '', cls = '') => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
};
const dialog = node('dialog', '', 'ift');
const bar = node('div', '', 'ift-bar');
const entry = node('div', '', 'list-group-item flex-container flexGap5 interactable');
entry.innerHTML = '<i class="fa-solid fa-masks-theater extensionsMenuExtensionButton"></i><span>平行剧场</span>';
entry.tabIndex = 0;
entry.setAttribute('role', 'button');
document.body.append(dialog);
let busy = false;
let generating = false;
let errorBox;
function report(error) {
    const detail=[error?.message,error?.error?.message,error?.error,error?.detail,error?.reason,error?.code,error]
        .find(value=>typeof value==='string' && value.trim() && value!=='[object Object]');
    const message=detail || 'TT 读写失败，请检查聊天文件、世界书与数据库状态。';
    if (dialog.open && errorBox) errorBox.textContent = message;
    else if (globalThis.toastr) globalThis.toastr.error(message, '平行剧场');
    else window.alert(message);
}
async function act(callback) {
    if (busy) return;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    if (errorBox) errorBox.textContent = '';
    try { await callback(); }
    catch (error) { report(error); }
    finally { busy = false; dialog.removeAttribute('aria-busy'); }
}
function button(label, callback, cls = '') {
    const el = node('button', label, cls);
    el.type = 'button';
    el.onclick = () => act(callback);
    return el;
}
function page(title, back) {
    const head = node('header');
    if (back) head.append(button('‹ 返回', back));
    head.append(node('strong', title), button('关闭', () => dialog.close()));
    const body = node('section');
    errorBox = node('div', '', 'ift-error');
    errorBox.setAttribute('role', 'alert');
    dialog.replaceChildren(head, body, errorBox);
    if (!dialog.open) dialog.showModal();
    return body;
}
function field(body, label, input) {
    const row = node('label', label);
    row.append(input);
    body.append(row);
    return input;
}
function select(options, value) {
    const el = node('select');
    for (const [key, label] of Object.entries(options)) el.add(new Option(label, key));
    if (Object.hasOwn(options, value)) el.value = value;
    return el;
}
function bookSelect(body, origin, selected) {
    const c = ctx();
    const primary = c.characters[c.characterId].data?.extensions?.world;
    const chat = current()?.source || (!current() && c.chatMetadata.world_info);
    const names = c.getWorldInfoNames();
    const choices = Object.fromEntries([['','新建空白书'], ...names.map(n =>
        [n, (n === primary ? '角色 · ' : n === chat ? '聊天 · ' : '') + n])]);
    check(origin);
    return field(body, '复制世界书', select(choices, selected ?? (chat || primary || '')));
}
function isolation(body, value) {
    return field(body, '世界书范围', select({all:'专属书 + 其他启用书（排除原书）',only:'只使用专属书'}, value ? 'only' : 'all'));
}
function ensureIdle() {
    if (generating || busyDock()) throw Error('请先完成生成、保存侧舷编辑，再切换。');
    if (document.querySelector('#send_textarea')?.value.trim()) throw Error('请先处理输入框里的草稿，再切换聊天。');
}
function busyDock() {
    return window.__WORLD_BOOK_DOCK__?.ifBusy?.();
}
async function openDock() {
    const dock=mountDock();
    dialog.close();
    if (current()) await dock.openTheatre();
    else await dock.open();
}
function dockStatus() {
    const run=current();
    if (!run) return {label:'主线',book:'',blocked:''};
    const filling=window.AutoCardUpdaterAPI?.isTableFillInProgress?.();
    const blocked=run.archived ? '本场已归档。' :
        ctx().chatMetadata.world_info!==run.book || !ctx().getWorldInfoNames().includes(run.book) ? '专属书绑定已变更。' :
        filling ? '数据库正在填表，请稍后再保存。' : generationError(run);
    return {book:run.book,blocked,label:blocked ? (filling?'正在填表':'暂停写入') : hasDB()?'记忆就绪':'独立副本'};
}
function refresh() {
    const run = current();
    if (run) remember(run);
    ctx().setExtensionPrompt(KEY, prompt(run), 1, 0, false, 0);
    bar.hidden = !run;
    bar.replaceChildren();
    if (run) {
        if (run.initializing) bar.append(node('small','记忆初始化中，失败后可在「剧场」重试。'));
        bar.append(node('span', '🎭 '+run.title), button('世界书', books),
            button('剧场', () => home()), button('返回主线', () => leave(false)));
    }
    window.dispatchEvent(new Event('if-theatre-change'));
}
function attach() {
    const menu = document.querySelector('#extensionsMenu');
    if (menu && !menu.contains(entry)) menu.append(entry);
    const form = document.querySelector('#send_form');
    if (form && bar.parentElement !== form.parentElement) form.before(bar);
}
async function leave(archive) {
    ensureIdle();
    const origin = here(), run = current();
    if (!run) return;
    if (archive && !confirm('结束并归档本场？归档后可以回看，无法继续演绎。')) return;
    if (archive) {
        await readChat(cardFor(origin,run.parentAvatar), run.main);
        await updateRun(origin, { archived: true });
    }
    await openChat(origin, run.main,undefined,run.parentAvatar);
    dialog.close();
    refresh();
}
function home(tab = '我的剧场') {
    const origin = here(), run = current();
    const body = page('平行剧场');
    const tabs = node('nav');
    for (const name of ['我的剧场','剧本库','归档']) tabs.append(button(name, () => home(name), name === tab ? 'primary' : ''));
    body.append(tabs);
    if (!run && tab==='我的剧场') body.append(button('打开世界书侧舷',openDock));
    const scripts = tab === '剧本库';
    const archived = tab === '归档';
    if (scripts || (!run && !archived)) body.append(button(scripts ? '＋ 新建剧本' : '＋ 创建剧场', () => editor({}, scripts), 'primary'));
    const rows = scripts ? library().scripts : library().runs.filter(r => (r.parentAvatar || r.avatar) === (run?.parentAvatar || origin.avatar) && !!r.archived === archived);
    if (!rows.length) body.append(node('p', scripts ? '保存剧本后，可在其他角色卡中使用。' : archived ? '暂无归档。' : '这张角色卡还没有剧场。'));
    for (const row of rows) {
        const card = node('article');
        const active = run?.id === row.id;
        card.append(node('strong', row.title), node('small', modes[row.mode] + (scripts ? '' : ' · '+(archived?'已归档':active?'进行中':'已暂停')+' · '+row.main)));
        const controls = node('nav');
        if (scripts) {
            controls.append(button('使用', () => editor(row)), button('编辑', () => editor(row,true)),
                button('复制', () => editor({...row,id:undefined,title:row.title+' 副本'},true)),
                button('删除', () => {
                    if (!confirm('删除这个剧本模板？')) return;
                    library().scripts = library().scripts.filter(s => s.id !== row.id);
                    ctx().saveSettingsDebounced();
                    home(tab);
                }));
        } else if (archived) {
            controls.append(button('回看', async () => {
                const [header,...messages] = await readChat(cardFor(origin,row.avatar),row.file,true);
                check(origin);
                if (header.chat_metadata[KEY]?.id !== row.id) throw Error('归档与聊天不匹配。');
                const pane = page(row.title, () => home(tab));
                for (const m of messages) {
                    const item = node('article');
                    item.append(node('strong',m.name),node('div',m.mes,'ift-text'));
                    pane.append(item);
                }
                if (!messages.length) pane.append(node('p','本场没有消息。'));
            }));
        } else if (active) {
            card.append(node('small',run.history ? (run.history==='copy'?'继承聊天':'空白聊天')+' · '+(run.memory==='inherit'?'继承记忆':'空白记忆') : '旧版剧场'));
            if (run.initializing) controls.append(button('重试记忆初始化',async()=>{await retryMemory();home();}));
            else if (hasDB()) controls.append(button('查看数据库',async()=>{
                const error=generationError(run);
                if(error) throw Error(error);
                dialog.close();
                await window.AutoCardUpdaterAPI.openVisualizer();
            }));
            controls.append(button('世界书',books),button('暂停并返回',()=>leave(false)),button('结束',()=>leave(true)));
        } else if (stockDB() && !row.parentAvatar) {
            if(!run) controls.append(button('创建独立副本',async()=>{
                ensureIdle();
                if(!confirm('将复制这场的角色卡、聊天楼层和世界书。原存档保留，独立存储的向量和聊天级设置不会迁移。继续？')) return;
                await migrate(origin,row);
                dialog.close();
                refresh();
            }));
            else card.append(node('small','请返回主线后复制旧剧场。'));
        } else {
            controls.append(button('继续演绎',async()=>{
                ensureIdle();
                await openChat(origin,row.file,row.id,row.avatar);
                dialog.close();
                refresh();
            }));
        }
        if(!scripts) controls.append(button('存入剧本库',async()=>{
            await saveAsScript(origin,row);
            home('剧本库');
        }));
        if(row.parentAvatar) card.append(node('small','独立角色卡 · '+row.avatar));
        card.append(controls);
        body.append(card);
    }
}
function editor(script, template = false) {
    const origin = here();
    const back = () => home(template ? '剧本库' : '我的剧场');
    const body = page(template?'编辑剧本':'创建剧场',back);
    const title = field(body,'名称',node('input'));
    title.value = script.title || '';
    const mode = field(body,'模式',select(modes,script.mode || 'parallel'));
    const hint = node('small');
    body.append(hint);
    const content = field(body,'剧本内容',node('textarea'));
    content.rows = 6;
    content.placeholder = '背景、身份、关系和开场情境，可使用 {{user}}、{{char}}';
    content.value = script.content || '';
    const note = field(body,'补充要求（选填）',node('textarea'));
    note.value = script.note || '';
    const opening = field(body,'角色开场白（选填）',node('textarea'));
    opening.value = script.opening || '';
    const source = template ? null : bookSelect(body,origin);
    const scope = template ? null : isolation(body,false);
    const history = field(body,'聊天记录',select({empty:'新建空白聊天',copy:'继承当前聊天记录'}));
    const memory = field(body,'数据库记忆',select({blank:'从空白记忆开始',inherit:'继承当前记忆'}));
    const warning=node('small');
    body.append(warning);
    const explain=()=>{
        warning.textContent=(history.value==='copy' && memory.value==='blank'?'正文仍含主线经历，自动填表可能重新提取。':'')+
            (history.value==='empty' && hasDB() && !template?'不填开场白时会保留一条空白楼层供数据库存档。':'')+
            (template?'剧本仅保存选择，使用时再读取数据。':databaseNotice());
    };
    history.onchange=memory.onchange=explain;
    const initialSource=source?.value;
    mode.onchange = () => {
        hint.textContent = {branch:'从分歧点开始另一种发展。',parallel:'沿用人物与世界背景，从新剧情开始。',fresh:'保留角色特点，按剧本重新设定世界和身份。'}[mode.value];
        history.value=mode.value==='branch'?'copy':'empty';
        memory.value=mode.value==='branch'?'inherit':'blank';
        explain();
        if (scope) scope.value = mode.value === 'fresh' ? 'only' : 'all';
        if (source) source.value = mode.value === 'fresh' ? '' : initialSource;
    };
    mode.onchange();
    if (script.history) history.value=script.history;
    if (script.memory) memory.value=script.memory;
    explain();
    function values() {
        if (!title.value.trim() || !content.value.trim()) throw Error('请填写名称和剧本内容。');
        return {title:title.value.trim(),mode:mode.value,history:history.value,memory:memory.value,content:content.value.trim(),note:note.value.trim(),opening:opening.value.trim()};
    }
    const footer = node('nav');
    footer.append(button(template?'保存剧本':'另存为剧本',()=>{
        const saved = { ...values(), id: (template && script.id) || crypto.randomUUID() };
        const list = library().scripts;
        const i = list.findIndex(row=>row.id===saved.id);
        if (i < 0) list.unshift(saved);
        else list[i] = saved;
        ctx().saveSettingsDebounced();
        if (template) home('剧本库');
        else footer.firstChild.textContent = '已保存到剧本库';
        footer.firstChild.disabled = !template;
    }));
    if (!template) footer.append(button('进入剧场',async()=>{
        ensureIdle();
        if(stockDB() && !confirm('使用原版龙血玄黄将新增一张独立角色卡并绑定专属书。请保留该卡，数据库注入目标使用默认的角色主书。是否创建？')) return;
        await createRun(origin,{...values(),source:source.value,onlyBook:scope.value==='only'});
        dialog.close();
        refresh();
    },'primary'));
    body.append(footer);
}
function books() {
    const origin = here(), run = current();
    if (!run || run.archived) return home();
    const body = page('小剧场世界书',()=>home());
    const status=dockStatus();
    body.append(node('strong',run.title),node('small','当前副本 · '+run.book),node('small','来源 · '+(run.source||'空白书')),
        node('small','侧舷 '+(window.__WORLD_BOOK_DOCK__?.ifVersion || (window.__WORLD_BOOK_DOCK__?.openTheatre?'1.0':'未连接'))+' · '+status.label));
    if(status.blocked) body.append(node('small',status.blocked));
    body.append(button('在世界书侧舷中编辑',async()=>{
        check(origin);
        await openDock();
    },'primary'));
    const scope = isolation(body,run.onlyBook);
    body.append(button('保存范围',async()=>{
        ensureIdle();
        await updateRun(origin,{onlyBook:scope.value==='only'});
        refresh();
        dialog.close();
    }));
    const source = bookSelect(body,origin,run.source);
    body.append(button('新建并切换副本',async()=>{
        ensureIdle();
        if (!confirm('当前副本将保留在 TT 世界书列表中。切换到新副本？')) return;
        await waitDB(origin.file);
        const book = await copyBook(origin,source.value,run.id.slice(0,8));
        await waitDB(origin.file);
        await updateRun(origin,{book,source:source.value,onlyBook:scope.value==='only'});
        refresh();
        books();
        if (run.acu && !generationError(run)) {
            try { await window.AutoCardUpdaterAPI.refreshDataAndWorldbook(); }
            catch {throw Error('已切换副本，数据库同步失败。请在数据库中重新同步世界书。');}
        }
    }));
}
window.IFTheatre = {
    version:'1.3.1',
    openDock:()=>act(openDock),
    dockStatus,
    isMemoryEntry:entry=>databaseEntry(entry,current()?.dbNames),
    book: () => current()?.book || '',
    defaultBook: () => ctx().chatMetadata?.world_info || ctx().characters[ctx().characterId]?.data?.extensions?.world,
    settings: () => act(books),
    open: () => act(()=>home()),
};
window.ifTheatreGuard = async (_messages,_size,abort) => {
    const run = current();
    const problem=generationError(run);
    if(problem){abort(true);report(Error(problem));return;}
    if (busy || run?.archived || (run && (ctx().chatMetadata.world_info !== run.book ||
        !ctx().getWorldInfoNames().includes(run.book)))) {
        abort(true);
        report(Error(busy ? '请等待剧场操作完成。' : run?.archived ? '此场已归档，请返回主线。' : '专属书已改名、移除或解绑，请在剧场中重新设置。'));
        return;
    }
    ctx().setExtensionPrompt(KEY,prompt(run),1,0,false,0);
};
entry.onclick = window.IFTheatre.open;
entry.onkeydown = e => { if (['Enter',' '].includes(e.key)) entry.click(); };
dialog.oncancel = e => { if (busy) e.preventDefault(); };
const {eventSource:events,eventTypes:types} = ctx();
events.on(types.CHAT_CHANGED,()=>{ changedChat(); dialog.close(); generating=false; attach(); refresh(); });
events.on(types.WORLDINFO_ENTRIES_LOADED,filterLore);
events.on(types.GENERATION_STARTED,(_type,_options,dry)=>{ if (!dry) generating=true; });
for (const type of [types.GENERATION_ENDED,types.GENERATION_STOPPED]) events.on(type,()=>{ generating=false; });
events.on(types.APP_READY,()=>{ changedChat(); attach(); refresh(); });
attach();
refresh();
try { mountDock(); } catch (error) { report(error); }
if (!entry.isConnected) {
    import('/scripts/extensions.js').then(async api => {
        await api.ensureExtensionsUiReady();
        attach();
        api.showHideExtensionsMenu();
    }).catch(report);
}
