// One transaction per user action. The host may reuse its chat array after a chat change.
let host = {}, epoch = 0;
export function connectMessageHost(script) {
    if (host === script) return;
    host = script;
    if (host.event_types?.CHAT_CHANGED) host.eventSource.on(host.event_types.CHAT_CHANGED, () => { epoch++; });
}
const locked = new WeakSet();
const context = () => globalThis.SillyTavern?.getContext?.();
export function captureMessage(ctx, id) {
    const message = ctx?.chat?.[id];
    if (!Number.isInteger(id) || id < 0 || typeof message?.mes !== 'string') return null;
    return { epoch, chat:ctx.chat, chatId:ctx.chatId, character:ctx.characterId, group:ctx.groupId,
        id, message, swipe:message.swipe_id, before:message.mes, user:message.is_user, system:message.is_system };
}
function sameChat(ref, ctx) {
    return !!ref && !!ctx && ref.epoch === epoch && ref.chat === ctx.chat && ref.chatId === ctx.chatId
        && ref.character === ctx.characterId && ref.group === ctx.groupId;
}
export function currentMessage(ref, expected = ref?.before, ctx = context()) {
    if (!sameChat(ref,ctx)) return false;
    const m = ctx.chat[ref.id];
    return m === ref.message && m.swipe_id === ref.swipe && m.is_user === ref.user
        && m.is_system === ref.system && m.mes === expected;
}
export function lockMessages(messages) {
    if (messages.some(m => locked.has(m))) return null;
    for (const m of messages) locked.add(m);
    return () => { for (const m of messages) locked.delete(m); };
}
export function rollbackFields(changes) {
    for (let i=changes.length-1; i>=0; --i) {
        const [obj,key,before,after,owned,exists=true] = changes[i];
        if (obj[key] !== after || (owned && !owned())) continue;
        if (exists) obj[key] = before;
        else delete obj[key];
    }
}
function stage(ref, text, journal, options) {
    const m = ref.message, sid = ref.swipe ?? 0;
    const active = () => m.swipe_id === ref.swipe;
    const owned = () => !active() || m.mes === ref.before;
    const swipes = m.swipes, info = m.swipe_info?.[sid];
    const update = (obj,key,value,own) => {
        if (obj[key] === value) return;
        journal.push([obj,key,obj[key],value,own,Object.prototype.hasOwnProperty.call(obj,key)]);
        obj[key] = value;
    };
    if (Array.isArray(swipes) && Number.isInteger(sid) && sid >= 0 && sid < swipes.length) {
        update(swipes,sid,text,()=>m.swipes===swipes && owned());
    }
    const metadata = (obj, own) => {
        if (!obj) return;
        const next = {...obj.extra};
        for (const k of ['native','reasoning_signature','token_count']) delete next[k];
        if (next.display_text === ref.before) next.display_text = text;
        else if ('bias' in options) delete next.display_text;
        if ('bias' in options) next.bias = options.bias;
        update(obj,'extra',next,()=>own() && owned());
    };
    metadata(m,active);
    if (info && info !== m && typeof info === 'object') metadata(info,()=>m.swipe_info?.[sid]===info);
    // Last field staged is the first restored on failure.
    update(m,'mes',text,active);
}
async function refresh(rows) {
    const byId = new Map(rows.map(r=>[r.ref.id,r]));
    const helper = globalThis.TavernHelper;
    let missed = 0;
    for (const node of document.querySelectorAll('#chat .mes[mesid]')) {
        const row = byId.get(Number(node.getAttribute('mesid')));
        if (!row || !node.isConnected || !currentMessage(row.ref,row.text)) continue;
        if (node.querySelector('.edit_textarea,#curEditTextarea,.yw-dbl-edit-input')) continue;
        try {
            if (typeof helper?.refreshOneMessage === 'function') {
                await helper.refreshOneMessage(row.ref.id);
                // The managed TT surface redraws the whole chat on this call.
                if (globalThis.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.()) break;
            } else if (typeof host.updateMessageBlock === 'function') {
                await host.updateMessageBlock(row.ref.id,row.ref.message);
            } else missed++;
        } catch { missed++; }
    }
    if (missed) globalThis.toastr?.warning?.('部分楼层未刷新，请重新打开聊天核对。');
}
// Returns only rows which still have the committed value. No retry against another chat.
export async function writeMessages(rows, options={}) {
    const ctx = context();
    const warn = text => globalThis.toastr?.warning?.(text);
    const editing = new Set();
    if (options.refresh !== false) {
        for (const el of document.querySelectorAll('#chat .edit_textarea,#chat #curEditTextarea,#chat .yw-dbl-edit-input')) {
            const id = el.closest('.mes[mesid]')?.getAttribute('mesid');
            if (id!=null) editing.add(Number(id));
        }
    }
    const valid = rows.filter(r => currentMessage(r.ref,r.ref?.before,ctx) && !editing.has(r.ref.id) && typeof r.text==='string');
    if (valid.length!==rows.length) warn('已跳过 '+(rows.length-valid.length)+' 个正在编辑或已变化的楼层。');
    if (!valid.length) return [];
    const release = lockMessages(valid.map(r=>r.ref.message));
    if (!release) { warn('上一项修改仍在保存，请稍后重试。'); return []; }
    const journal = [];
    try {
        for (const row of valid) stage(row.ref,row.text,journal,options);
        const save = ctx.saveChat?.bind(ctx) ?? host.saveChatConditional;
        if (!save || (await save()) === false) throw new Error('save declined');
        const first = valid[0].ref;
        if (!sameChat(first,context())) return [];
        // ST can swallow save failures. Read back once per manual transaction when supported.
        if (options.verify !== false && first.chatId && host.getCurrentChatId?.() === first.chatId
            && typeof host.getChatsFromFiles === 'function') {
            const file = String(first.chatId), group = first.group != null && first.group !== '';
            const files = await host.getChatsFromFiles([{file_name:file}],group);
            if (!sameChat(first,context())) return [];
            let disk = files?.[file];
            if (group && disk?.[0]?.chat_metadata) disk=disk.slice(1);
            if (!Array.isArray(disk) || valid.some(({ref,text})=>{
                const saved=disk[ref.id];
                return currentMessage(ref,text) && (saved?.mes!==text ||
                    (ref.message.swipes?.[ref.swipe??0]===text && saved?.swipes?.[ref.swipe??0]!==text));
            })) throw new Error('save not confirmed');
        }
    } catch {
        if (sameChat(valid[0].ref,context())) rollbackFields(journal);
        warn('保存未确认，请核对聊天后重试。');
        return [];
    } finally { release(); }
    if (options.refresh !== false) await refresh(valid);
    const live = context();
    return valid.filter(({ref,text})=>currentMessage(ref,text,live));
}
