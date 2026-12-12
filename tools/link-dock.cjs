// Adapt a locally supplied Worldbook Dock 0.6.16 export. The original stays intact.
const fs = require('node:fs');
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error('Usage: node tools/link-dock.cjs original.json linked.json');
const script = JSON.parse(fs.readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
if (!script.info.includes('v0.6.16') || script.content.includes('if-theatre-change')) throw Error('需要原版侧舷 v0.6.16');
function replace(before, after) {
    if (script.content.split(before).length !== 2) throw Error('脚本版本不匹配 '+before.slice(0,60));
    script.content = script.content.replace(before, () => after);
}
replace('  hostWindow.__WORLD_BOOK_DOCK__ = { destroy, open: openPanel, close: closePanel };', `
  function theatreBook() {
    return hostWindow.IFTheatre?.book?.() || '';
  }
  const theatreButton = hostDocument.createElement('button');
  theatreButton.type = 'button';
  theatreButton.className = 'wbd-button';
  theatreButton.textContent = '小剧场世界书';
  theatreButton.style.cssText = 'font-size:12px;padding:4px 7px;white-space:nowrap';
  root.querySelector('.wbd-title-actions').prepend(theatreButton);
  on(theatreButton, 'click', () => {
    if (!hostWindow.IFTheatre) return toast('请先启用平行剧场扩展', true);
    if (state.dirty || state.busy || state.ai.busy) return toast('请先完成当前编辑和生成', true);
    hostWindow.IFTheatre.settings();
  });
  let lastScope = theatreBook();
  function drawScope() {
    root.querySelector('.wbd-eyebrow').textContent = theatreBook() ? '小剧场 · 独立副本' : 'Worldbook Dock';
  }
  drawScope();
  async function changeScope() {
    const next = theatreBook();
    if (lastScope === next) return;
    if (state.busy || state.ai.busy) {
      hostWindow.clearTimeout(scopeTimer);
      scopeTimer = hostWindow.setTimeout(changeScope, 250);
      return;
    }
    lastScope = next;
    drawScope();
    state.loaded = false;
    if (!refs.panel.hidden || state.dirty) await loadBooks();
  }
  let scopeTimer;
  disposers.push(() => hostWindow.clearTimeout(scopeTimer));
  on(hostWindow, 'if-theatre-change', changeScope);
  hostWindow.__WORLD_BOOK_DOCK__ = {
    destroy, open: openPanel, close: closePanel,
    ifBusy: () => state.dirty || state.busy || state.ai.busy,
    async openTheatre() {
      if (!theatreBook()) throw Error('请先进入剧场');
      if (state.bookName !== theatreBook()) state.loaded = false;
      await openPanel();
    },
  };`);
replace("      const preferred = [state.bookName, settings.bookName].find((name) => state.books.includes(name)) || state.books[0] || '';",
`      const scoped = theatreBook();
      if (scoped) state.books = state.books.filter(name => name === scoped);
      const preferred = scoped || [settings.bookName, hostWindow.IFTheatre?.defaultBook?.(), state.bookName]
        .find(name => state.books.includes(name) && !/^IF-[a-f0-9]{8}-[a-f0-9]{8}$/.test(name))
        || state.books.find(name => !/^IF-[a-f0-9]{8}-[a-f0-9]{8}$/.test(name)) || state.books[0] || '';`);
replace("        renderStatus('没有可读取的世界书', false);","        renderStatus(theatreBook() ? '剧场副本不可用，请点小剧场世界书重新设置' : '没有可读取的世界书', !!theatreBook());");
replace('    saveSettings({ bookName: name });','    if (!theatreBook()) saveSettings({ bookName: name });');
replace("      if (surface && typeof surface[name] === 'function') return surface[name].bind(surface);",`
      if (surface && typeof surface[name] === 'function') {
        const fn = surface[name].bind(surface);
        if (!['updateWorldbookWith', 'createWorldbookEntries', 'deleteWorldbookEntries'].includes(name)) return fn;
        return (book, ...args) => {
          const scoped = theatreBook();
          if (lastScope !== scoped || (scoped && book !== scoped) || (!scoped && /^IF-[a-f0-9]{8}-[a-f0-9]{8}$/.test(book) && state.bookName !== book)) {
            throw Error('当前聊天的世界书已切换，请刷新后重试');
          }
          return fn(book, ...args);
        };
      }`);
script.name = '世界书侧舷 · 平行剧场联动版';
script.id = '8d9f5dd9-360d-4679-8ce5-a60d068114cd';
script.info += ' · IF Theatre 1.0，进入剧场后只编辑专属副本。请停用原版侧舷再启用本脚本。';
new Function(script.content);
fs.writeFileSync(output, JSON.stringify(script,null,2), {flag:'wx'});
