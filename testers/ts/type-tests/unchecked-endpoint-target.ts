/**
 * Negative contract: a decoded request target is not a checked target, so a
 * probe cannot receive one that skipped authorization.
 */
import type { EndpointProbeService } from '../src/endpoint-checker.js';
import type { EndpointTargetInput } from '../src/endpoint-contracts.js';

const probeWithoutAuthorization = (probe: EndpointProbeService, target: EndpointTargetInput) => probe.head(target);

export { probeWithoutAuthorization };
