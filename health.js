export const healthMarkup = `
<details class="yw-mini-grp yw-health" style="min-width:0;margin:6px 0">
  <summary class="yw-mini-hd">健康诊断</summary>
  <p class="kimi-hint">先生成报告，或开始检测后收起面板，点输入框、滚动聊天。30 秒后回这里查看。切到后台会提前结束。</p>
  <label class="checkbox_label"><input type="checkbox" data-health-addons> 附带已知扩展的识别结果（可选）</label>
  <div style="display:flex;flex-wrap:wrap;gap:6px">
    <button type="button" class="kimi-btn" data-health-run>生成脱敏报告</button>
    <button type="button" class="kimi-btn" data-health-test>开始 30 秒卡顿检测</button>
  </div>
  <p class="kimi-hint" role="status" data-health-status>只在本机统计，不读取输入框文字，不上传。复制前可预览。</p>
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
function record(done) {
    const start = performance.now(), base = heap();
    const data = sample = {start, modules:Object.create(null)};
    let frames=0, slow=0, gap=0, prev=start, resizes=0, changes=0, errors=0;
    let tasks=0, longest=0, severe=0, inputCount=0, lag=0, focus=0, paint=0;
    let frame, timer, observer, long, pressed, focused, inputFrame;
    const listeners=[];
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
        observer=new MutationObserver(records=>{changes+=records.length;});
        observer.observe(chat,{subtree:true,childList:true,characterData:true});
    }
    on(window.visualViewport || window,'resize',()=>resizes++);
    on(window,'error',e=>{if(e.target===window)errors++;});
    on(window,'unhandledrejection',()=>errors++);
    on(document,'pointerdown',e=>{
        pressed=undefined;
        if(e.target?.id!=='send_textarea')return;
        inputCount++;
        const now=performance.now();
        pressed=e.timeStamp>0 && e.timeStamp<=now ? e.timeStamp : now;
        lag=Math.max(lag,now-pressed);
    });
    on(document,'focusin',e=>{
        if(e.target?.id!=='send_textarea' || pressed===undefined)return;
        focused=true;
        const t=pressed;
        pressed=undefined;
        focus=Math.max(focus,performance.now()-t);
        cancelAnimationFrame(inputFrame);
        inputFrame=requestAnimationFrame(()=>{paint=Math.max(paint,performance.now()-t);});
    });
    function tick(){
        const now=performance.now(), dt=now-prev;
        gap=Math.max(gap,dt);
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
        observer?.disconnect();
        if(long){collect(long.takeRecords());long.disconnect();}
        if(!reason)return;
        const lines=[
            '【页面采样 · '+(elapsed/1000).toFixed(1)+' 秒 · '+reason+'】',
            '平均帧率 '+round(frames*1000/elapsed)+' ｜ 超 50ms 帧间隔 '+slow+' ｜ 最长间隔 '+round(gap)+'ms',
            long ? '长任务 '+tasks+' ｜ ≥200ms '+severe+' ｜ 最长 '+round(longest)+'ms' : '长任务统计不可用，请参考帧间隔',
            '视口尺寸变化 '+resizes+' ｜ 聊天 DOM 变动记录 '+changes+' ｜ 页面异常 '+errors,
            '输入框点击 '+inputCount+(inputCount?' ｜ 最长派发等待 '+round(lag)+'ms':''),
            focused?'点击至聚焦最长 '+round(focus)+'ms ｜ 至下一帧回调 '+(paint?round(paint)+'ms':'未采到'):'未采到点击后新聚焦',
        ];
        const end=heap();
        if(Number.isFinite(base)&&Number.isFinite(end)) lines.push('页面 JS 堆估算 '+round(base/1048576)+' → '+round(end/1048576)+' MiB');
        lines.push('【工具箱同步耗时 · 次数 / 累计 / 单次最长】');
        const rows=Object.entries(data.modules).sort((a,b)=>b[1].max-a[1].max);
        for(const [label,m] of rows)lines.push(label+' '+m.count+' / '+round(m.sum)+'ms / '+round(m.max)+'ms');
        if(!rows.length)lines.push('未触发已监测模块');
        if(Math.max(gap,longest,lag,focus)>=200)lines.push('发现明显延迟，建议在同一聊天关闭总开关后再测一次。');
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
    let finish, initial;
    function clear(){
        area.value='';result.hidden=true;
        status.textContent='仅本机预览，不会自动上传。';
    }
    function report(lines=[]){
        if(!scope.alive())return;
        try {
            area.value=[...snapshot(addons.checked),...lines].join('\n');
            result.hidden=false;
            status.textContent='报告已生成，请确认内容后再分享。';
        } catch {clear(); status.textContent='读取状态失败，请等聊天加载完成再试。';}
    }
    run.onclick=()=>report();
    get('clear').onclick=addons.onchange=clear;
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
            report(lines);
        });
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
