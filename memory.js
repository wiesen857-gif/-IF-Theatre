const host = () => window.SillyTavern.getContext();
const api = () => window.AutoCardUpdaterAPI;
const bridge = () => window.IFTheatreACU;
const clean = id => String(id ?? '').replace(/\.jsonl?$/, '');
const active = () => host().chatMetadata?.ifTheatreV1;
const delay = () => new Promise(resolve => setTimeout(resolve, 100));
const sheets = data => Object.keys(data || {}).filter(k => k.startsWith('sheet_'));
const unavailable = '检测到龙血玄黄，请先安装 2.1.2 兼容入口，或停用数据库并重启 TT。';
export const hasDB = () => !!(api() || bridge());
export function databaseNotice() {
    if (!hasDB()) return '未检测到龙血玄黄。继承仅保留聊天楼层已有的表格。';
    if (!api() || bridge()?.version !== 1) return unavailable;
    return '龙血玄黄 · 仅在创建时复制，之后各自保存。';
}
function assertAdapter() {
    if (hasDB() && (!api() || bridge()?.version !== 1 || !api().getTableHistoryContext ||
        !api().isTableFillInProgress)) throw Error(unavailable);
}
function sameChat(file) {
    return clean(api()?.getTableHistoryContext?.()?.chatId) === clean(file) &&
        clean(bridge()?.ready) === clean(file);
}
export function generationError(run) {
    if (!run) return '';
    if (run.initializing) return '记忆尚未初始化。请打开剧场重试，或返回主线。';
    if (run.acu && !hasDB()) return '本场需要龙血玄黄和兼容入口，请启用后再继续。';
    if (!hasDB()) return '';
    if (!api() || bridge()?.version !== 1) return unavailable;
    if (!sameChat(run.file) || bridge().target() !== run.book) return '数据库尚未就绪，或专属书绑定不一致。';
    return '';
}
export async function waitDB(file, leaving = false) {
    if (!hasDB()) return;
    if (leaving && !bridge()) {
        if (api()?.isTableFillInProgress?.()) throw Error('数据库正在填表，请稍后返回。');
        return;
    }
    assertAdapter();
    for (let i=0;i<200;i++) {
        if (host().getCurrentChatId() !== file) throw Error('聊天已切换，已取消数据库操作。');
        if (!api().isTableFillInProgress() && (leaving || sameChat(file))) return;
        await delay();
    }
    throw Error('数据库仍在填表或加载，请稍后重试。');
}
export function stripDB(message) {
    for (const key of Object.keys(message || {})) {
        if (/^(TavernDB_ACU_|_acu_)/i.test(key)) delete message[key];
    }
    for (const row of message.swipe_info || []) {
        if (row && typeof row === 'object') stripDB(row);
    }
    if (message.extra && typeof message.extra === 'object') stripDB(message.extra);
}
export function databaseEntry(e, custom = []) {
    const name = String(e.comment || e.name || '').replace(/^ACU-\[.*?\]-/, '');
    return /^(TavernDB-ACU-|重要人物条目|小?总结条目|外部导入[-·])/.test(name) || custom.includes(name);
}
export function capture(memory, history) {
    if (!hasDB()) {
        if (memory === 'inherit' && history !== 'copy') throw Error('空白聊天继承记忆需要启用龙血玄黄。');
        return null;
    }
    assertAdapter();
    const db = api();
    const live = structuredClone(db.exportTableAsJson());
    const template = structuredClone(db.getTableTemplate({scope:'chat'}));
    const data = sheets(live).length ? live : template;
    if (!sheets(data).length || !sheets(template).length) throw Error('未获取到数据库模板，请先在主线配置模板。');
    const custom = new Set(bridge().names?.() || []);
    for (const k of sheets(data)) {
        const cfg = data[k].exportConfig;
        if (cfg?.enabled) custom.add(cfg.entryName || data[k].name);
    }
    for (const k of sheets(template)) {
        const sheet = template[k];
        if (!Array.isArray(sheet.content?.[0])) throw Error('无法识别模板表头，已取消创建。');
        sheet.content = sheet.content.slice(0,1);
        delete sheet.seedRows;
    }
    if (memory === 'inherit' && !sheets(live).length && history !== 'copy') throw Error('主线暂无可导出的表格，请选择空白记忆。');
    return {custom:[...custom].filter(Boolean), template, live: memory === 'inherit' ? live : null};
}
export async function initialize(run, snapshot, check) {
    const verify = () => {
        check();
        if (active()?.id !== run.id || !sameChat(run.file) || bridge().target() !== run.book ||
            api().isTableFillInProgress()) throw Error('数据库状态已变化，已停止导入。');
    };
    await waitDB(run.file);
    verify();
    const result = await api().importTemplateFromData(snapshot.template, {scope:'chat',dataMode:'replace'});
    if (!result?.success || result.runtimeReady === false) throw Error(result?.message || '聊天模板初始化失败。');
    verify();
    if (snapshot.live && sheets(snapshot.live).length) {
        const ok = await api().importTableAsJson(JSON.stringify(snapshot.live));
        if (ok !== true) throw Error('记忆导入失败，请检查龙血玄黄的提示。');
        verify();
    }
    const saved = api().exportTableAsJson();
    if (snapshot.live && sheets(snapshot.live).some(k=>!saved?.[k] ||
        saved[k].content?.length !== snapshot.live[k].content?.length))
        throw Error('导入后表格行数与主线快照不符，已暂停本场。');
    if (!snapshot.live && sheets(saved).some(k => saved[k].content?.length > 1 || saved[k].seedRows?.length))
        throw Error('检测到初始数据残留，已暂停本场。');
    await host().saveChat();
    verify();
}
