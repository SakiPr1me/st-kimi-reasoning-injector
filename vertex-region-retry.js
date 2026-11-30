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

export async function isVertex429(response) {
    if (response.status === 429) return true;
    // ST returns HTTP 500 with the original Vertex JSON for non-streaming errors.
    if (response.status !== 500) return false;
    try {
        const { error } = await response.clone().json();
        return error?.code === 429 && error?.status === 'RESOURCE_EXHAUSTED';
    } catch {
        return false;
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
    return { model: body.model, region, fallback: region === 'global' ? 'us' : 'global', connection: body.secret_id ?? null };
}

export function createVertexRegionRetry() {
    let failure;
    let pending;
    let used = false;
    return {
        reset() {
            failure = pending = undefined;
            used = false;
        },
        onStart(scope, fromAutoRoll) {
            failure = undefined;
            if (!fromAutoRoll) used = false;
            if (!fromAutoRoll || !pending || !sameChat(scope, pending.scope) || pending.scope.seq + 1 !== scope.seq) pending = undefined;
        },
        record(request, scope) {
            if (!used) failure = { request, scope };
        },
        arm(scope) {
            if (used || !failure || !sameChat(scope, failure.scope) || scope.seq !== failure.scope.seq) return;
            pending = failure;
            failure = undefined;
        },
        take(request, scope) {
            const plan = pending;
            if (!plan || scope.seq !== plan.scope.seq + 1 || !sameChat(scope, plan.scope)) return '';
            pending = undefined;
            if (!request || Object.keys(plan.request).some(key => request[key] !== plan.request[key])) return '';
            used = true;
            return request.fallback;
        },
    };
}
