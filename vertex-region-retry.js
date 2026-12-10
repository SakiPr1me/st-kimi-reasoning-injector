// Gemini text models listed for global and both multi-region endpoints.
// https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/locations#multi-region
const MULTI_REGION_GEMINI = new Set([
    'gemini-4-neon',
    'gemini-4-hydrogen',
    'gemini-4-carbon',
    'gemini-4-argon',
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
]);

export const VERTEX_RETRY_AUTO = 'auto';

export const VERTEX_RETRY_LOCATIONS = ['global', 'us', 'eu'];
export const VERTEX_MULTI_REGION_HEADER = 'X-Yuwen-Vertex-Multiregion';

function sameChat(a, b) {
    return a?.chat === b?.chat && a?.chatKey === b?.chatKey;
}

export function ttVertexPvpStatus(text) {
    const notice = /^\s*\[API\s*(?:Error|错误)\]\s*[:：]?\s*(?:\\[ \t]*\r?\n\s*)?Google Vertex AI endpoint failed with status (400|429)\s*:/i.exec(text);
    return notice ? Number(notice[1]) : 0;
}

export async function isVertexRegionRetryError(response) {
    if (response.status === 429) return true;
    const badRequest = response.status === 400;
    if (!badRequest && response.status !== 500) return false;
    // ST forwards an upstream 401 as HTTP 400 to preserve browser authentication.
    if (badRequest && /\b(?:unauthorized|unauthenticated)\b/i.test(response.statusText)) return false;
    try {
        const { error } = await response.clone().json();
        if (badRequest) {
            return error?.code !== 401 && error?.status !== 'UNAUTHENTICATED';
        }
        // Non-streaming errors arrive as HTTP 500 with the original Vertex JSON.
        return error?.code === 400 || (error?.code === 429 && error?.status === 'RESOURCE_EXHAUSTED');
    } catch {
        return badRequest;
    }
}

function supportsVertexRegion(body) {
    return body?.chat_completion_source === 'vertexai' && body.vertexai_auth_mode === 'full'
        && !body.reverse_proxy && MULTI_REGION_GEMINI.has(body.model);
}

export function vertexFixedRegion(body, mode) {
    return VERTEX_RETRY_LOCATIONS.includes(mode) && supportsVertexRegion(body) ? mode : '';
}

export function vertexRetryRequest(body) {
    if (!supportsVertexRegion(body)) return null;
    const region = body.vertexai_region || 'us-central1';
    return { model: body.model, region, connection: body.secret_id ?? null };
}

function sameRequest(a, b) {
    return a?.model === b.model && a.region === b.region && a.connection === b.connection;
}

export function createVertexRegionRetry() {
    let failure;
    let pending;
    let current;
    let retryScope;
    const currentRegion = request => sameRequest(current?.request, request) ? current.region : request.region;
    return {
        reset() {
            failure = pending = current = undefined;
        },
        clearPending() {
            failure = pending = undefined;
        },
        onStart(scope, fromAutoRoll) {
            failure = undefined;
            retryScope = fromAutoRoll ? scope : undefined;
            if (!fromAutoRoll || !pending || !sameChat(scope, pending.scope) || pending.scope.seq + 1 !== scope.seq) pending = undefined;
        },
        isReroll(scope) {
            return scope.seq === retryScope?.seq && sameChat(scope, retryScope);
        },
        currentRegion,
        sent(request, scope, region) {
            failure = undefined;
            current = { request, scope, region };
            return current;
        },
        record(attempt, multiReady) {
            if (attempt !== current) return;
            const { request, scope, region } = attempt;
            const next = multiReady && region === 'global' ? 'us'
                : multiReady && region === 'us' ? 'eu' : 'global';
            if (next !== region) failure = { request, scope, next };
        },
        arm(scope) {
            if (!failure || !sameChat(scope, failure.scope) || scope.seq !== failure.scope.seq) return;
            pending = failure;
            failure = undefined;
        },
        take(request, scope) {
            const plan = pending;
            if (plan && scope.seq === plan.scope.seq + 1 && sameChat(scope, plan.scope)) {
                pending = undefined;
                if (sameRequest(plan.request, request)) return plan.next;
            }
            return currentRegion(request);
        },
    };
}
