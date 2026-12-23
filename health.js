export const healthMarkup = `
<details class="yw-mini-grp yw-health" style="min-width:0;margin:6px 0">
  <summary class="yw-mini-hd">健康诊断</summary>
  <p class="kimi-hint">先生成报告，或开始检测后收起面板，点输入框、滚动聊天。30 秒后直接复制报告。刷新概况会保留上次采样，清空或重新检测可替换。切到后台会提前结束。</p>
  <label class="checkbox_label"><input type="checkbox" data-health-addons> 附带已知扩展的识别结果（可选）</label>
  <div style="display:flex;flex-wrap:wrap;gap:6px">
    <button type="button" class="kimi-btn" data-health-run>生成脱敏报告</button>
    <button type="button" class="kimi-btn" data-health-test>开始 30 秒卡顿检测</button>
  </div>
  <p class="kimi-hint" role="status" data-health-status>只在本机统计，仅区分输入框空白或有字，不记录输入内容，不上传。复制前可预览。</p>
  <div data-health-result hidden>
    <textarea class="text_pole" readonly aria-label="脱敏报告" rows="10" style="box-sizing:border-box;width:100%;font-size:14px;line-height:1.5"></textarea>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <button type="button" class="kimi-btn" data-health-copy>复制报告</button>
      <button type="button" class="kimi-btn" data-health-save>导出 TXT</button>
      <button type="button" class="kimi-btn" data-health-clear>清空</button>
    </div>
  </div>
</details>`;

// Session-only aggregates. Never retain targets, input values, raw entries or errors.
let sample;
export function measureStart() { return sample ? performance.now() : 0; }
export function measureEnd(label, start) {
    if (!sample || !start || start < sample.start) return;
    const ms = performance.now() - start;
    const m = sample.modules[label] ||= {count:0, sum:0, max:0};
    m.count++;
    m.sum += ms;
    m.max = Math.max(m.max, ms);
}
const round = Math.round;
const heap = () => performance.memory?.usedJSHeapSize;
function record(done, master) {
    const start = performance.now(), base = heap();
    const data = sample = {start, modules:Object.create(null)};
    let frames=0, slow=0, gap=0, prev=start, resizes=0, changes=0, errors=0;
    let tasks=0, longest=0, severe=0, inputCount=0, lag=0, focus=0, paint=0;
    let frame, timer, observer, long, pressed, focused, inputFrame;
    const listeners=[];
    const timeline=[];
    let windows=0, blur=0, attrs=0, gapAt=0, loaf, longFrames=0, maxRenderTail=0, blocked=0;
    let viewportFrame=0, nextViewport=0, viewportSamples=0;
    const pending=new Map(), firstResize=new Map();
    const costs=[0,0,0], forced=[0,0,0];
    let hasForced=false;
    const ownDir=new URL('.',import.meta.url).href;
    // Only keep fixed labels and timings, never a URL, stack, handler name or message.
    const pageRoot=new URL('/',import.meta.url).href;
    const sources=new Map(), kinds=new Map(), faults=new Map(), worst=[];
    const inc=(map,k,v=1)=>map.set(k,(map.get(k)||0)+v);
    function source(url) {
        if(!url)return '来源缺失';
        if(url.startsWith(ownDir))return '工具箱';
        if(!url.startsWith(pageRoot))return '非本站或内联';
        const p=url.slice(pageRoot.length).split(/[?#]/,1)[0];
        if(p.startsWith('scripts/extensions/third-party/'))return '其他第三方';
        if(p.startsWith('scripts/extensions/'))return '内置扩展';
        if(p==='script.js')return '宿主主脚本';
        if(p==='scripts/browser-fixes.js')return '宿主浏览器适配';
        if(p==='scripts/power-user.js')return '宿主高级设置';
        if(p==='scripts/RossAscends-mods.js')return '宿主界面';
        if(p.startsWith('scripts/'))return '宿主其他脚本';
        if(!p||p==='index.html')return '宿主页面入口';
        if(p==='lib.js')return '宿主公共库打包文件';
        if(p.startsWith('lib/'))return p.includes('jquery')?'jQuery':'公共库';
        return '本站其他';
    }
    function kind(s) {
        if(s.invokerType==='event-listener')return /(?:^|[. :]|on)resize$/i.test(s.invoker||'')?'尺寸事件':'其他事件';
        if(s.invokerType==='user-callback'){
            const name=s.invoker||'';
            if(name.includes('requestAnimationFrame'))return '动画回调';
            if(name.includes('MutationObserver'))return '节点观察';
            if(name.includes('ResizeObserver'))return '尺寸观察';
            if(name.includes('setTimeout')||name.includes('setInterval'))return '定时回调';
            return '其他回调';
        }
        return s.invokerType==='resolve-promise'||s.invokerType==='reject-promise'?'异步回调':'其他调用';
    }
    const totals=map=>Array.from(map).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+' '+round(v)).join(' ｜ ');
    let afterResize=0, secondFrame=0, resizeAt=0, maxBefore=0;
    let lastSizeKind='', lastSizeTime=0;
    function mark(kind, now=performance.now()) {
        if (timeline.length<24) timeline.push(round(now-start)+' '+kind);
    }
    function keyboard(kind) {
        lastSizeKind='';
        const now=performance.now();
        if(kind==='聚焦')pending.delete('失焦');
        else pending.clear();
        pending.set(kind,now);
        mark(kind,now);
    }
    // Android can hide the keyboard without blurring the textarea. Prefer
    // visualViewport dimensions so resize sampling never forces a synchronous
    // layout flush after ST writes --doc-height on window.resize.
    const readViewportSize = () => {
        const vv = window.visualViewport;
        if (vv && Number.isFinite(vv.height) && Number.isFinite(vv.width)) {
            const s = Number.isFinite(vv.scale) && vv.scale > 0 ? vv.scale : 1;
            return { h: round(vv.height * s), w: round(vv.width * s) };
        }
        return { h: window.innerHeight, w: window.innerWidth };
    };
    let { h: height, w: width } = readViewportSize();
    const directions=new Map(), resizeMarks=[];
    const boxes=new Map(), boxTimeline=[];
    let boxObserver;
    function trackHeight(now) {
        const { h, w } = readViewportSize();
        const dy=h-height, sameWidth=w===width;
        height=h; width=w;
        if(!sameWidth || !dy)return '';
        const key=dy>0?'变高':'变矮';
        const d=directions.get(key)||{n:0,before:0,after:0,done:0};
        directions.set(key,d);
        d.n++;
        // Record presence only. Never retain the draft, its length or a node.
        const input=document.getElementById('send_textarea');
        const draft=typeof input?.textLength!=='number'?'未知':input.textLength?'有字':'空白';
        d.drafts ||= new Map();
        const group=d.drafts.get(draft)||{count:0,long:0,max:0};
        d.drafts.set(draft,group);
        group.count++;
        if(resizeMarks.length>=64)resizeMarks.shift();
        resizeMarks.push({now,key,group});
        d.before=Math.max(d.before,now-prev);
        if(!d.frame) {
            d.frame=requestAnimationFrame(()=>{
                d.frame=requestAnimationFrame(()=>{
                    d.frame=0;
                    d.done++;
                    d.after=Math.max(d.after,performance.now()-now);
                });
            });
        }
        return key;
    }
    function viewport(kind) {
        const now=performance.now();
        // Window and visualViewport may both fire. Consume the input once so
        // closing the keyboard cannot inflate the earlier opening interval.
        let ref='';
        for(const [event,at] of pending){
            const elapsed=now-at;
            if(elapsed>2000)continue;
            const stats=firstResize.get(event)||{n:0,max:0};
            stats.n++;
            stats.max=Math.max(stats.max,elapsed);
            firstResize.set(event,stats);
            ref='('+event+'+'+round(elapsed)+')';
        }
        pending.clear();
        const direction=kind==='窗口'?trackHeight(now):'';
        if (lastSizeKind!==kind || now-lastSizeTime>120) {
            mark(kind+direction+ref,now);
            lastSizeKind=kind;
            lastSizeTime=now;
        }
        if (!viewportFrame) viewportFrame=requestAnimationFrame(()=>{
            viewportFrame=0;
            viewportSamples++;
            nextViewport=Math.max(nextViewport,performance.now()-now);
        });
        if (!secondFrame) {
            resizeAt=now;
            maxBefore=Math.max(maxBefore,now-prev);
            secondFrame=requestAnimationFrame(()=>{
                secondFrame=requestAnimationFrame(()=>{
                    secondFrame=0;
                    afterResize=Math.max(afterResize,performance.now()-resizeAt);
                });
            });
        }
    }
    function collectFrames(entries) {
        for(const e of entries) {
            if(e.startTime<start)continue;
            longFrames++;
            blocked+=e.blockingDuration||0;
            if(e.styleAndLayoutStart>0)maxRenderTail=Math.max(maxRenderTail,e.startTime+e.duration-e.styleAndLayoutStart);
            // Correlation only. Count each long frame once, and skip frames
            // containing opposing size changes rather than assigning blame.
            const same=resizeMarks.filter(r=>r.now>=e.startTime && r.now<e.startTime+e.duration);
            const dir=same.length && same.every(r=>r.key===same[0].key) ? directions.get(same[0].key) : null;
            if(dir) {
                dir.long=(dir.long||0)+1;
                if(same.every(r=>r.group===same[0].group)){
                    const group=same[0].group;
                    group.long++;
                    group.max=Math.max(group.max,e.duration);
                }
                dir.max=Math.max(dir.max||0,e.duration);
                dir.sources ||= new Map();
            }
            let major=0, label='无可归类的强制布局';
            for(const script of e.scripts||[]) {
                const url=script.sourceURL||'';
                const bucket=url.startsWith(ownDir)?0:url.includes('/extensions/third-party/')?1:2;
                costs[bucket]+=script.duration||0;
                if (Number.isFinite(script.forcedStyleAndLayoutDuration)) {
                    forced[bucket]+=script.forcedStyleAndLayoutDuration;
                    hasForced=true;
                    const ms=script.forcedStyleAndLayoutDuration;
                    if(ms>0){
                        const src=source(url), call=kind(script);
                        inc(sources,src,ms);
                        if(dir)inc(dir.sources,src,ms);
                        inc(kinds,call,ms);
                        if(ms>major){major=ms;label=src+' / '+call+' '+round(ms)+'ms';}
                    }
                }
            }
            worst.push({at:e.startTime-start,ms:e.duration,label});
            worst.sort((a,b)=>b.ms-a.ms);
            if(worst.length>3)worst.pop();
        }
    }
    try {
        if(globalThis.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame')){
            loaf=new PerformanceObserver(list=>collectFrames(list.getEntries()));
            loaf.observe({entryTypes:['long-animation-frame']});
        }
    } catch { loaf=undefined; }
    function on(target,type,fn) {
        if (!target) return;
        target.addEventListener(type,fn,{capture:true,passive:true});
        listeners.push(()=>target.removeEventListener(type,fn,true));
    }
    const collect = entries => {
        for (const e of entries) {
            if (e.startTime < start) continue;
            tasks++;
            longest=Math.max(longest,e.duration);
            if (e.duration>=200) severe++;
        }
    };
    try {
        if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
            long=new PerformanceObserver(list=>collect(list.getEntries()));
            long.observe({entryTypes:['longtask']});
        }
    } catch { long=undefined; }
    const chat=document.getElementById('chat');
    if (chat) {
        observer=new MutationObserver(records=>{for(const r of records)if(r.type==='attributes')attrs++;else changes++;});
        observer.observe(chat,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','open','hidden']});
    }
    // Read sizes from delivered entries only. No textarea value, layout
    // query, chat scroll writes, or observer outside the diagnostic window.
    if(typeof ResizeObserver==='function'){
        try {
            boxObserver=new ResizeObserver(entries=>{
                if(sample!==data)return;
                for(const {target,contentRect} of entries){
                    const key=target===chat?'聊天区':'输入框';
                    const h=round(contentRect.height);
                    const b=boxes.get(key)||{last:h,min:h,max:h,n:0};
                    boxes.set(key,b);
                    if(h===b.last)continue;
                    const dy=h-b.last;
                    b.last=h;b.min=Math.min(b.min,h);b.max=Math.max(b.max,h);b.n++;
                    if(boxTimeline.length<16)boxTimeline.push(round(performance.now()-start)+' '+key+(dy>0?'+':'')+dy);
                }
            });
            const input=document.getElementById('send_textarea');
            if(input)boxObserver.observe(input);
            if(chat)boxObserver.observe(chat);
        } catch {boxObserver?.disconnect();}
    }
    on(window.visualViewport,'resize',()=>{resizes++;viewport('视口');});
    on(window,'resize',()=>{windows++;viewport('窗口');});
    on(document,'focusout',e=>{if(e.target?.id==='send_textarea'){pressed=undefined;blur++;keyboard('失焦');}});
    on(window,'error',e=>{
        if(e.target!==window)return;
        errors++;
        inc(faults,/^ResizeObserver loop/.test(e.message||'')?'尺寸观察循环':'脚本异常·'+source(e.filename));
    });
    on(window,'unhandledrejection',()=>{errors++;inc(faults,'异步异常');});
    on(document,'pointerdown',e=>{
        pressed=undefined;
        if(e.target?.id!=='send_textarea')return;
        inputCount++;keyboard('点按');
        const now=performance.now();
        pressed=e.timeStamp>0 && e.timeStamp<=now ? e.timeStamp : now;
        lag=Math.max(lag,now-pressed);
    });
    on(document,'focusin',e=>{
        if(e.target?.id!=='send_textarea')return;
        keyboard('聚焦');
        if(pressed===undefined || performance.now()-pressed>5000)return;
        focused=true;
        const t=pressed;
        pressed=undefined;
        focus=Math.max(focus,performance.now()-t);
        cancelAnimationFrame(inputFrame);
        inputFrame=requestAnimationFrame(()=>{paint=Math.max(paint,performance.now()-t);});
    });
    function tick(){
        const now=performance.now(), dt=now-prev;
        if(dt>gap){gap=dt;gapAt=prev-start;}
        if(dt>50)slow++;
        frames++; prev=now;
        frame=requestAnimationFrame(tick);
    }
    function stop(reason){
        if(sample!==data)return;
        sample=undefined;
        const elapsed=Math.max(1,performance.now()-start);
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        cancelAnimationFrame(inputFrame);
        for(const off of listeners)off();
        cancelAnimationFrame(viewportFrame);
        cancelAnimationFrame(secondFrame);
        for(const d of directions.values())if(d.frame)cancelAnimationFrame(d.frame);
        observer?.disconnect();
        boxObserver?.disconnect();
        if(loaf){collectFrames(loaf.takeRecords());loaf.disconnect();}
        if(long){collect(long.takeRecords());long.disconnect();}
        if(!reason)return;
        const lines=[
            '【页面采样 · '+(elapsed/1000).toFixed(1)+' 秒 · '+reason+'】',
            '平均帧率 '+round(frames*1000/elapsed)+' ｜ 超 50ms 帧间隔 '+slow+' ｜ 最长间隔 '+round(gap)+'ms',
            long ? '长任务 '+tasks+' ｜ ≥200ms '+severe+' ｜ 最长 '+round(longest)+'ms' : '长任务统计不可用，请参考帧间隔',
            '视口尺寸变化 '+resizes+' ｜ 窗口变化 '+windows+' ｜ 聊天属性变化 '+attrs+' ｜ 聊天 DOM 变动记录 '+changes+' ｜ 页面异常 '+errors,
            '输入框点击 '+inputCount+(inputCount?' ｜ 最长派发等待 '+round(lag)+'ms':''),
            focused?'点击至聚焦最长 '+round(focus)+'ms ｜ 至下一帧回调 '+(paint?round(paint)+'ms':'未采到'):'未采到点击后新聚焦',
        ];
        lines.push('采样开始时总开关 '+(master?'开':'关')+' ｜ 失焦 '+blur+' ｜ 最长帧间隔起点 +'+round(gapAt)+'ms');
        if(windows+resizes){
            const timings=Array.from(firstResize,([event,s])=>event+' '+s.n+' 次 / '+round(s.max)+'ms');
            lines.push('输入后 2 秒内首次尺寸变化（次数 / 最长） '+(timings.join(' ｜ ')||'未采到')+' ｜ 尺寸变化至帧回调最长 '+(viewportSamples?round(nextViewport)+'ms':'未采到'));
        }
        if(windows+resizes)lines.push('上一帧回调至尺寸事件最长 '+round(maxBefore)+'ms ｜ 尺寸事件至第二帧回调最长 '+(afterResize?round(afterResize)+'ms':'未采到')+'（不代表上屏时间）');
        for(const [key,d] of directions){
            lines.push('同宽窗口'+key+' '+d.n+' 次 ｜ 前一帧回调至事件最长 '+round(d.before)+'ms ｜ 事件至第二帧回调最长 '+(d.done?round(d.after)+'ms':'未采到'));
            for(const [draft,g] of d.drafts){
                lines.push('窗口'+key+' · 输入框'+draft+' ｜ 尺寸事件 '+g.count+' 次 ｜ 同帧长帧 '+g.long+' 次'+(g.long?' ｜ 最长 '+round(g.max)+'ms':''));
            }
            if(d.long)lines.push('窗口'+key+'同帧长帧 '+d.long+' 次 ｜ 最长 '+round(d.max)+'ms ｜ 同帧强制布局（ms） '+(totals(d.sources)||'未归类'));
        }
        if(boxes.size)lines.push('内容区高度（变化次数 / 范围） '+Array.from(boxes,([key,b])=>key+' '+b.n+' / '+b.min+'–'+b.max+'px').join(' ｜ '));
        if(boxTimeline.length)lines.push('高度变化（相对毫秒、变化像素，前 16 项） '+boxTimeline.join(' · '));
        if(faults.size)lines.push('异常分类（次） '+totals(faults));
        if(timeline.length)lines.push('事件时间线（相对毫秒，前 24 项） '+timeline.join(' · '));
        if(loaf){
            lines.push('长动画帧 '+longFrames+' ｜ 累计阻塞 '+round(blocked)+'ms ｜ 样式布局开始至帧末最长 '+round(maxRenderTail)+'ms（含后续渲染）');
            lines.push('长帧已归类脚本累计（工具箱 / 其他第三方 / 其余或未知） '+costs.map(round).join(' / ')+' ms');
            if (hasForced) lines.push('其中强制样式与布局耗时（工具箱 / 其他第三方 / 其余或未知） '+forced.map(round).join(' / ')+' ms');
            if(sources.size)lines.push('强制布局按脚本来源（ms） '+totals(sources),'强制布局按调用方式（ms） '+totals(kinds));
            if(worst.length)lines.push('最长帧（起点→时长，单次最大强制布局） '+worst.map(w=>'+'+round(w.at)+'→'+round(w.ms)+'ms '+w.label).join(' ｜ '));
        }else lines.push('浏览器未提供长动画帧统计');
        const end=heap();
        if(Number.isFinite(base)&&Number.isFinite(end)) lines.push('页面 JS 堆估算 '+round(base/1048576)+' → '+round(end/1048576)+' MiB');
        lines.push('【工具箱同步耗时 · 次数 / 累计 / 单次最长】');
        const rows=Object.entries(data.modules).sort((a,b)=>b[1].max-a[1].max);
        for(const [label,m] of rows)lines.push(label+' '+m.count+' / '+round(m.sum)+'ms / '+round(m.max)+'ms');
        if(!rows.length)lines.push('未触发已监测模块');
        if(Math.max(gap,longest,lag,focus)>=200)lines.push('检测到明显延迟，建议对照同一聊天、相同操作次数的开关两份报告。');
        lines.push('页面数据包含其他扩展。模块耗时可能嵌套，聚焦耗时不含键盘完全展开时间。');
        done(lines);
    }
    on(document,'visibilitychange',()=>{if(document.hidden)stop('转入后台');});
    on(window,'pagehide',()=>stop('离开页面'));
    frame=requestAnimationFrame(tick);
    timer=setTimeout(()=>stop('自动结束'),30000);
    return stop;
}

export function bindHealth(scope, snapshot, enabled) {
    const root=scope.panel.querySelector('.yw-health');
    if(!root)return;
    const get=k=>root.querySelector('[data-health-'+k+']');
    const result=get('result'), area=result.querySelector('textarea'), test=get('test'), run=get('run');
    const status=get('status'), addons=get('addons');
    let finish, initial, last=[];
    function clear(){
        last=[];area.value='';result.hidden=true;run.textContent='生成脱敏报告';
        status.textContent='仅本机预览，不会自动上传。';
    }
    function report(lines=last){
        if(!scope.alive())return;
        try {
            area.value=[...snapshot(addons.checked),...lines].join('\n');
            result.hidden=false;
            if(lines.length)run.textContent='刷新概况（保留上次检测）';
            status.textContent=lines.length?'检测完成，可直接复制。采样属于上次检测，概况为当前状态。':'报告已生成，请确认内容后再分享。';
        } catch {clear(); status.textContent='读取状态失败，请等聊天加载完成再试。';}
    }
    run.onclick=()=>report();
    get('clear').onclick=clear;
    addons.onchange=()=>{if(!result.hidden)report();};
    test.onclick=()=>{
        if(finish){finish('手动结束');return;}
        clear();
        initial=test.textContent;
        run.disabled=addons.disabled=true;
        test.textContent='结束检测并查看';
        status.textContent='正在检测，可以收起面板并操作聊天。';
        const before=enabled();
        finish=record(lines=>{
            finish=undefined;
            run.disabled=addons.disabled=false;
            test.textContent=initial;
            if(before!==enabled())lines.push('检测开始和结束时总开关状态不同，请分开测量。');
            last=lines;
            report();
        },before);
    };
    scope.own(()=>{finish?.();clear();});
    get('copy').onclick=async()=>{
        try{await navigator.clipboard.writeText(area.value);status.textContent='已复制脱敏报告。';}
        catch{area.focus();area.select();status.textContent='请长按选择复制。';}
    };
    get('save').onclick=()=>{
        const url=URL.createObjectURL(new Blob(['\uFEFF',area.value],{type:'text/plain;charset=utf-8'}));
        const a=document.createElement('a');
        a.href=url;a.download='余温健康诊断.txt';a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1500);
    };
}
