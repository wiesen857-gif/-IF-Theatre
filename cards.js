// TT 2.5.1 exposes these same character routes on desktop and mobile.
const context = () => window.SillyTavern.getContext();
async function request(action, data) {
    const response=await fetch('/api/characters/'+action,{
        method:'POST',headers:context().getRequestHeaders(),body:JSON.stringify(data)
    });
    if (!response.ok) throw Error('角色副本操作失败（'+action+' / '+response.status+'）。');
    if (action!=='merge-attributes') return response.json();
}
export function cardFor(origin, avatar) {
    if (!avatar || avatar===origin.avatar) return origin;
    const card=context().characters.find(c=>c.avatar===avatar);
    if(!card) throw Error('找不到关联角色卡，请检查角色卡是否更名或删除。');
    return {...origin,avatar,name:card.name};
}
export async function verifyCard(run) {
    if (!run.parentAvatar || run.parentAvatar===run.avatar || run.file!=='IF-'+run.id ||
        !run.book?.startsWith('IF-'+run.id.slice(0,8)+'-') || !context().getWorldInfoNames().includes(run.book))
        throw Error('角色副本的剧场标识或世界书无效。');
    const card=await request('get',{avatar_url:run.avatar});
    const ext=card?.data?.extensions;
    if(card?.avatar!==run.avatar || ext?.ifTheatreOwner!==run.id || ext.world!==run.book)
        throw Error('角色副本与专属书绑定不一致，已停止切换。');
}
export async function duplicateForRun(origin,run,check) {
    const c=context();
    if(!c.getRequestHeaders || !c.getCharacters || !c.getOneCharacter) throw Error('需要支持角色复制的 TT 版本。');
    check();
    const existing=new Set(c.characters.map(card=>card.avatar.toLowerCase()));
    const copy=await request('duplicate',{avatar_url:origin.avatar});
    const avatar=copy?.path;
    if(typeof avatar!=='string' || !avatar || existing.has(avatar.toLowerCase()) || /[\\/]/.test(avatar))
        throw Error('未获得唯一的角色副本，已停止写入。');
    run.parentAvatar=origin.avatar;
    run.avatar=avatar;
    try {
        check();
        await request('merge-attributes',{avatar,chat:run.file,data:{extensions:{
            world:run.book,ifTheatreOwner:run.id
        }}});
        await verifyCard(run);
        check();
        await c.getCharacters();
        check();
        await context().getOneCharacter(avatar);
        check();
        const card=cardFor(origin,avatar);
        const ext=context().characters.find(x=>x.avatar===avatar)?.data?.extensions;
        if(ext?.world!==run.book || ext?.ifTheatreOwner!==run.id) throw Error('副本未正确加载。');
        return card;
    } catch(e) {
        throw Error(e.message+' 已创建的角色副本 '+avatar+' 和世界书 '+run.book+' 已保留，请检查。');
    }
}
export async function rebind(run,book) {
    await verifyCard(run);
    if(context().getCurrentChatId()!==run.file || context().characters[context().characterId]?.avatar!==run.avatar)
        throw Error('当前角色已变化。');
    await request('merge-attributes',{avatar:run.avatar,data:{extensions:{world:book}}});
    await context().getOneCharacter(run.avatar);
    await verifyCard({...run,book});
}
