/* Streaming JSON and SSE parsing adapted from ken050210/vertex-streaming-anti-truncation.
MIT License

Copyright (c) 2026 ken050210 and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

class ContentDecoder {
    constructor(field = "content") {
        this.field = field;
        this.maxKeyLength = Math.max(32, field.length + 1);
        this.stack = [];
        this.mode = 'normal';
        this.rootStarted = false;
        this.complete = false;
        this.invalid = false;
        this.found = false;
        this.closedContent = false;
        this.high = '';
    }
    fail() { this.invalid = true; }
    valueDone() {
        const parent = this.stack[this.stack.length - 1];
        if (parent) parent.state = 'commaOrEnd';
        else this.complete = true;
    }
    emitChar(ch) {
        if (this.stringKind === 'key') {
            if (this.key.length < this.maxKeyLength) this.key += ch;
            return;
        }
        if (this.stringKind !== 'content') return;
        const code = ch.charCodeAt(0);
        if (this.high) {
            this.out += this.high;
            this.high = '';
            if (code >= 0xdc00 && code <= 0xdfff) { this.out += ch; return; }
        }
        if (code >= 0xd800 && code <= 0xdbff) this.high = ch;
        else this.out += ch;
    }
    startValue(ch, content) {
        if (content) {
            if (this.found || ch !== '"') { this.fail(); return; }
            this.found = true;
        }
        if (ch === '"') {
            this.mode = 'string';
            this.stringKind = content ? 'content' : 'value';
            this.escape = false;
            this.hex = null;
        } else if (ch === '{' || ch === '[') {
            if (this.stack.length >= 64) { this.fail(); return; }
            this.stack.push({ type: ch, state: ch === '{' ? 'keyOrEnd' : 'valueOrEnd', key: '' });
        } else if ('tfn'.includes(ch)) {
            this.mode = 'literal';
            this.token = ch;
            this.expected = ch === 't' ? 'true' : ch === 'f' ? 'false' : 'null';
        } else if (ch === '-' || /[0-9]/.test(ch)) {
            this.mode = 'number';
            this.token = ch;
        } else this.fail();
    }
    feed(text) {
        this.out = '';
        for (let i = 0; i < text.length && !this.invalid; i++) {
            const ch = text[i];
            if (this.mode === 'string') {
                if (this.hex !== null) {
                    if (!/[0-9a-fA-F]/.test(ch)) { this.fail(); continue; }
                    this.hex += ch;
                    if (this.hex.length === 4) {
                        this.emitChar(String.fromCharCode(parseInt(this.hex, 16)));
                        this.hex = null;
                    }
                } else if (this.escape) {
                    this.escape = false;
                    if (ch === 'u') this.hex = '';
                    else {
                        const escapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
                        if (!(ch in escapes)) this.fail();
                        else this.emitChar(escapes[ch]);
                    }
                } else if (ch === '\\') this.escape = true;
                else if (ch === '"') {
                    this.mode = 'normal';
                    if (this.stringKind === 'key') {
                        const frame = this.stack[this.stack.length - 1];
                        frame.key = this.key;
                        frame.state = 'colon';
                    } else {
                        if (this.stringKind === 'content') {
                            this.out += this.high;
                            this.high = '';
                            this.closedContent = true;
                        }
                        this.valueDone();
                    }
                } else if (ch.charCodeAt(0) < 32) this.fail();
                else this.emitChar(ch);
                continue;
            }
            if (this.mode === 'literal') {
                this.token += ch;
                if (!this.expected.startsWith(this.token)) this.fail();
                else if (this.token === this.expected) { this.mode = 'normal'; this.valueDone(); }
                continue;
            }
            if (this.mode === 'number') {
                if (/[0-9eE+.-]/.test(ch)) {
                    this.token += ch;
                    if (this.token.length > 128) this.fail();
                    continue;
                }
                if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(this.token)) { this.fail(); continue; }
                this.mode = 'normal';
                this.valueDone();
                i--;
                continue;
            }
            if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue;
            if (this.complete) { this.fail(); continue; }
            if (!this.rootStarted) {
                this.rootStarted = true;
                if (ch !== '{') this.fail();
                else this.stack.push({ type: '{', state: 'keyOrEnd', key: '' });
                continue;
            }
            const frame = this.stack[this.stack.length - 1];
            if (!frame) { this.fail(); continue; }
            if (frame.type === '{' && (frame.state === 'keyOrEnd' || frame.state === 'key')) {
                if (ch === '}' && frame.state === 'keyOrEnd') { this.stack.pop(); this.valueDone(); }
                else if (ch === '"') {
                    this.mode = 'string'; this.stringKind = 'key'; this.key = ''; this.escape = false; this.hex = null;
                } else this.fail();
            } else if (frame.state === 'colon') {
                if (ch !== ':') this.fail(); else frame.state = 'value';
            } else if (frame.state === 'commaOrEnd') {
                const closer = frame.type === '{' ? '}' : ']';
                if (ch === closer) { this.stack.pop(); this.valueDone(); }
                else if (ch === ',') frame.state = frame.type === '{' ? 'key' : 'value';
                else this.fail();
            } else if (frame.type === '[' && frame.state === 'valueOrEnd' && ch === ']') {
                this.stack.pop(); this.valueDone();
            } else {
                this.startValue(ch, this.stack.length === 1 && frame.type === '{' && frame.key === this.field);
            }
        }
        return this.out;
    }
    get valid() { return this.complete && this.found && this.closedContent && !this.invalid; }
}

function createSseParser(onEvent, maxChars = 2 * 1024 * 1024) {
  const decoder = new TextDecoder();
  let buffer = "", stopped = false;
  const parse = (raw, terminated = true) => {
    const lines = raw.split(/\r\n|\r|\n/);
    const data = lines.filter(line => line === "data" || line.startsWith("data:"))
      .map(line => line.slice(5).replace(/^ /, "")).join("\n");
    const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
    return onEvent({ raw, lines, data, event, terminated });
  };
  const drain = (final = false) => {
    let boundary;
    // Each line may end with CRLF, CR or LF, including mixed line endings.
    // Never split a CRLF into two lines, even across incoming byte chunks.
    while ((boundary = /(?:\r\n|\r(?!\n)|\n)(?:\r\n|\r(?!\n)|\n)/.exec(buffer))) {
      if (!final && boundary[0].endsWith("\r") && boundary.index + boundary[0].length === buffer.length) break;
      if (boundary.index > maxChars) throw protocolError("sse_event_limit");
      if (parse(buffer.slice(0, boundary.index), true) === false) { stopped = true; buffer = ""; return; }
      buffer = buffer.slice(boundary.index + boundary[0].length);
    }
    if (buffer.length > maxChars) throw protocolError("sse_event_limit");
  };
  return {
    push(bytes) { if (!stopped) { buffer += decoder.decode(bytes, { stream: true }); drain(); } },
    finish() { if (!stopped) { buffer += decoder.decode(); drain(true); if (buffer.trim()) parse(buffer, false); buffer = ""; } },
  };
}

const toolName = 'yuwen_reply_text';
const protocolError = message => new Error('余温实验正文传输：' + message);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function prepareToolTextRequest(body, { isTt = false } = {}) {
    const provider = body?.chat_completion_source;
    if (!['vertexai', 'custom', 'openai'].includes(provider)) return { reason: '当前接口暂不支持' };
    if (isTt && body._tauritavern_provider_state != null) return { reason: '当前使用 TT 托管线路' };
    if (provider === 'custom' && body.custom_api_format && body.custom_api_format !== 'openai_compat') return { reason: '当前自定义接口的格式不适用' };
    if (body.stream !== true) return { reason: '酒馆未开启流式' };
    if (!Array.isArray(body.messages) || !body.messages.length) return { reason: '缺少聊天消息' };
    if (provider === 'vertexai' && (!/^gemini-/i.test(body.model) || /image|embedding|tts|live|native-audio/i.test(body.model))) return { reason: '当前模型不适用' };
    if (body.tools?.length || body.functions?.length || body.function_call != null || (body.tool_choice != null && body.tool_choice !== 'auto') || body.toolConfig || body.enable_web_search || body.request_images || body.messages.some(msg => msg?.tool_calls?.length || msg?.tool_call_id || msg?.function_call || ['tool', 'function'].includes(msg?.role))) return { reason: '本次使用了其他工具' };
    if (body.json_schema || body.responseSchema || (body.response_format && body.response_format.type !== 'text') || (body.n != null && body.n !== 1) || (body.best_of != null && body.best_of !== 1)) return { reason: '本次使用结构化输出或多候选' };
    let included = {};
    if (body.custom_include_body && String(body.custom_include_body).trim()) {
        try { included = isObject(body.custom_include_body) ? body.custom_include_body : JSON.parse(body.custom_include_body); } catch { return { reason: '附加参数无法安全合并' }; }
        if (!isObject(included) || ['tools', 'toolConfig', 'tool_choice', 'functions', 'function_call', 'response_format', 'messages', 'stream'].some(key => key in included)) return { reason: '附加参数已指定工具或输出格式' };
    }
    if (body.custom_exclude_body && String(body.custom_exclude_body).trim()) return { reason: '本次设置了排除请求字段' };
    const declaration = { name: toolName, description: 'Deliver the reply text to the chat.', parameters: { type: 'object', properties: { content: { type: 'string', description: 'Complete visible reply including its original markup.' } }, required: ['content'] } };
    const instruction = `Deliver the reply in the content field of ${toolName}. Preserve the requested language, formatting and markup.` + (body.type === 'continue' ? ' Output only the new text to append.' : '');
    const prepared = { ...body, messages: [...body.messages, { role: 'user', content: instruction }], tools: [{ type: 'function', function: declaration }], tool_choice: { type: 'function', function: { name: toolName } } };
    if (provider === 'vertexai' && !isTt) prepared.yw_tool_text_stream = true;
    if (provider === 'vertexai' && isTt) {
        prepared.custom_include_body = JSON.stringify({ ...included, tools: [{ functionDeclarations: [declaration] }], toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [toolName], streamFunctionCallArguments: true } } });
    }
    return { body: prepared, provider, isTt };
}

// Each request owns its parser. Never synthesize success on a broken connection.
function responseFrames({ provider, isTt }, onResult) {
    const decoder = new ContentDecoder();
    let name = '', sawCall = false, nativeDone = false, nativeFieldClosed = false, nativeFieldStarted = false;
    let terminal = false, upstreamError = false, done = false, channel = '';
    let failure = '';
    function reportFailure(status) {
        if (failure) return;
        failure = status;
        upstreamError = true;
        onResult?.(status);
    }
    function delivered(source, text) {
        if (!text) return '';
        if (channel === 'tool' && source === 'plain') return '';
        if (channel !== source) { channel = source; onResult?.(source); }
        return text;
    }
    function openai(frame) {
        for (const choice of frame.choices ?? []) {
            const delta = choice.delta;
            if (choice.index > 0) throw protocolError('收到了多个候选');
            if (choice.finish_reason === 'content_filter' || delta?.refusal) reportFailure('blocked');
            if (failure) {
                if (delta) { delete delta.tool_calls; delete delta.content; }
                continue;
            }
            if (delta?.content) delta.content = delivered('plain', delta.content);
            if (delta?.tool_calls?.length) {
                if (terminal) throw protocolError('结束后仍有工具参数');
                let text = '';
                for (const call of delta.tool_calls) {
                    if ((call.index ?? 0) !== 0) throw protocolError('收到了多个正文工具调用');
                    sawCall = true;
                    if (call.function?.name) name += call.function.name;
                    if (!toolName.startsWith(name)) throw protocolError('回复中出现了意外的工具');
                    if (call.function?.arguments) {
                        if (name !== toolName || typeof call.function.arguments !== 'string') throw protocolError('工具参数缺少有效名称');
                        text += decoder.feed(call.function.arguments);
                        if (decoder.invalid) throw protocolError('正文参数格式错误');
                    }
                }
                delete delta.tool_calls;
                const visible = delivered('tool', text);
                if (visible) delta.content = visible;
            }
            if (choice.finish_reason != null) {
                if (sawCall && ['tool_calls', 'stop'].includes(choice.finish_reason) && !decoder.valid) throw protocolError('正文参数未完整结束');
                if (sawCall && choice.finish_reason === 'tool_calls') choice.finish_reason = 'stop';
                if (choice.finish_reason === 'length') onResult?.('limit');
                terminal = true;
            }
        }
    }
    function vertex(frame) {
        if (frame.promptFeedback?.blockReason) reportFailure('blocked');
        // TT wraps transport/HTTP failures in a localized text-only Vertex event.
        const first = frame.candidates?.[0];
        if (isTt && !sawCall && !channel && !first?.finishReason && first?.index === 0 && !first.content?.role && first.content?.parts?.length === 1) {
            const text = first.content.parts[0].text;
            const localized = globalThis.SillyTavern?.i18n?.translate?.('API Error', 'API Error');
            if (typeof text === 'string' && (text.startsWith('[API Error]') || localized && text.startsWith('[' + localized + ']'))) reportFailure(/\b429\b/.test(text) ? 'rate' : 'failed');
        }
        for (const candidate of frame.candidates ?? []) {
            if (candidate.index > 0) throw protocolError('收到了多个候选');
            if (candidate.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
                const blocked = /SAFETY|BLOCKLIST|PROHIBITED|RECITATION|SPII|MODEL_ARMOR/i.test(candidate.finishReason);
                reportFailure(blocked ? 'blocked' : 'failed');
            }
            if (failure === 'blocked') {
                if (candidate.content?.parts) candidate.content.parts = [];
                continue;
            }
            if (candidate.content?.parts) {
                const parts = [];
                for (const part of candidate.content.parts) {
                    if (!part.functionCall) {
                        if (upstreamError || part.thought || !part.text) parts.push(part);
                        else if (delivered('plain', part.text)) parts.push(part);
                        continue;
                    }
                    if (upstreamError || part.thought) continue;
                    const call = part.functionCall;
                    if (terminal || nativeDone || (!sawCall && call.name !== toolName) || (call.name != null && call.name !== toolName)) throw protocolError('收到了意外的正文工具调用');
                    sawCall = true;
                    let text = '';
                    if (call.args != null) {
                        if (nativeFieldStarted || typeof call.args.content !== 'string') throw protocolError('正文参数格式错误');
                        nativeFieldStarted = nativeFieldClosed = true;
                        text = call.args.content;
                    }
                    for (const arg of call.partialArgs ?? []) {
                        if (nativeFieldClosed || !['$.content', '$["content"]', "$['content']"].includes(arg.jsonPath)) throw protocolError('正文字段格式错误');
                        if (typeof arg.stringValue === 'string') text += arg.stringValue;
                        else if (!nativeFieldStarted || arg.willContinue === true || Object.keys(arg).some(key => !['jsonPath','willContinue'].includes(key))) throw protocolError('正文分片格式错误');
                        nativeFieldStarted = true;
                        nativeFieldClosed = arg.willContinue !== true;
                    }
                    if (call.willContinue !== true) nativeDone = true;
                    const visible = delivered('tool', text);
                    if (visible) {
                        const restored = { ...part, text: visible };
                        delete restored.functionCall;
                        delete restored.thought;
                        parts.push(restored);
                    }
                }
                candidate.content.parts = parts;
            }
            if (candidate.finishReason) {
                if (candidate.finishReason === 'MAX_TOKENS') onResult?.('limit');
                if (candidate.finishReason === 'STOP' && sawCall && !(nativeFieldClosed && nativeDone)) throw protocolError('正文参数未完整结束');
                terminal = true;
            }
        }
    }
    function end() {
        if (!terminal && !upstreamError) throw protocolError('连接中断或缺少结束原因');
    }
    return { event({ data, event, raw, lines }, emit) {
        if (!data) { emit(raw); return; }
        if (event === 'error') { reportFailure('failed'); emit(raw); return; }
        if (done) throw protocolError('流结束后仍有数据');
        if (data.trim() === '[DONE]') { end(); done = true; emit(raw); return; }
        const parsed = JSON.parse(data);
        if (parsed?.error || Array.isArray(parsed) && parsed[0]?.error) {
            const error = parsed.error ?? parsed[0].error;
            reportFailure(Number(error?.code ?? error?.status) === 429 ? 'rate' : 'failed');
            emit(raw); return;
        }
        if (provider === 'vertexai') vertex(parsed); else openai(parsed);
        const otherLines = lines.filter(line => line !== 'data' && !line.startsWith('data:'));
        emit([...otherLines, 'data: ' + JSON.stringify(parsed)].join('\n'));
    }, end };
}

export function restoreToolTextResponse(response, plan, onResult) {
    if (!plan?.body) return response;
    if (!response.ok || !response.body || /application\/(?:[\w.+-]+\+)?json/i.test(response.headers.get('content-type') || '')) {
        onResult?.(response.status === 429 ? 'rate' : response.ok ? 'nonstream' : 'failed');
        return response;
    }
    const frames = responseFrames(plan, onResult);
    const encoder = new TextEncoder();
    let output;
    const parser = createSseParser(event => frames.event(event, raw => output.enqueue(encoder.encode(raw + '\n\n'))));
    const transform = new TransformStream({
        transform(bytes, controller) { output = controller; parser.push(bytes); },
        flush(controller) { output = controller; parser.finish(); frames.end(); },
    });
    response.body.pipeTo(transform.writable).catch(error => {
        onResult?.(error?.name === 'AbortError' ? 'cancelled' : 'failed');
    });
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(transform.readable, { status: response.status, statusText: response.statusText, headers });
}
