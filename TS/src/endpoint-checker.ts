import { Context, Effect, Layer, Schedule } from 'effect';

import {
  AttemptTimedOut,
  type EndpointLocalFailure,
  EndpointNotAllowed,
  type EndpointOutcome,
  type EndpointProbeFailure,
  EndpointRedirectRejected,
  EndpointRejected,
  type EndpointTargetInput,
  ProbeTransportError,
  TransientProbeError,
  WorkflowDeadlineExceeded,
  decodeCheckRequest,
} from './endpoint-contracts.js';
import { type CheckedPolicy, decodeCheckPolicy, defaultCheckPolicy } from './endpoint-policy.js';

const serviceUnavailableStatus = 503;

// What authorization produces: the allowed origin, safe for diagnostics, and
// the transport URL. A decoded request target has no `origin`, so the compiler
// rejects it where a checked target is required.
export interface CheckedEndpointTarget {
  readonly origin: string;
  readonly url: URL;
}

// A probe reports what one request observed: a successful status or a failure.
// Neither names an endpoint, so no probe can attribute a result to another one.
export interface EndpointProbeService {
  readonly head: (target: CheckedEndpointTarget) => Effect.Effect<number, EndpointProbeFailure>;
}

export type FetchLike = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

function classifyResponse(response: Response): Effect.Effect<number, EndpointProbeFailure> {
  if (response.status >= 300 && response.status <= 399) {
    return Effect.fail(new EndpointRedirectRejected({ status: response.status }));
  }

  // HEAD is duplicate-safe here. Only the explicitly selected overload
  // response retries; this is not a universal HTTP retry table.
  if (response.status === serviceUnavailableStatus) {
    return Effect.fail(new TransientProbeError());
  }
  if (!response.ok) {
    return Effect.fail(new EndpointRejected({ status: response.status }));
  }

  return Effect.succeed(response.status);
}

export function makeEndpointProbe(fetcher: FetchLike): EndpointProbeService {
  return {
    head: Effect.fn('project-name/EndpointProbe.head')((target: CheckedEndpointTarget) =>
      Effect.tryPromise({
        try: (signal) =>
          fetcher(target.url, {
            method: 'HEAD',
            redirect: 'manual',
            signal,
          }),
        // Never retain or project the native error: transport and provider
        // errors are untrusted and can embed the request URL.
        catch: () => new ProbeTransportError(),
      }).pipe(Effect.flatMap(classifyResponse)),
    ),
  };
}

export class EndpointProbe extends Context.Service<EndpointProbe, EndpointProbeService>()(
  'project-name/EndpointProbe',
) {
  static readonly layer = Layer.succeed(
    EndpointProbe,
    makeEndpointProbe((input, init) => fetch(input, init)),
  );
}

function authorizeEndpoint(
  target: EndpointTargetInput,
  policy: CheckedPolicy,
): Effect.Effect<CheckedEndpointTarget, EndpointNotAllowed> {
  // Object URLs can share an HTTPS origin, and origins omit credentials.
  const authorized =
    target.url.protocol === 'https:' &&
    target.url.username === '' &&
    target.url.password === '' &&
    policy.allowedOrigins.has(target.url.origin);

  return authorized
    ? Effect.succeed({ origin: target.url.origin, url: target.url })
    : Effect.fail(new EndpointNotAllowed());
}

// A timed-out attempt is not retried: interrupting the Effect attempt does not
// prove the underlying operation stopped, so another attempt could overlap
// signal-ignorant work and exceed the apparent concurrency bound.
function isRetryable(failure: EndpointProbeFailure | AttemptTimedOut): boolean {
  return failure._tag === 'TransientProbeError';
}

export function checkEndpoint(
  probe: EndpointProbeService,
  target: CheckedEndpointTarget,
  policy: CheckedPolicy,
): Effect.Effect<number, EndpointProbeFailure | AttemptTimedOut> {
  const attempt = probe.head(target).pipe(
    Effect.timeoutOrElse({
      duration: policy.attemptTimeout,
      orElse: () => Effect.fail(new AttemptTimedOut()),
    }),
  );

  return attempt.pipe(
    Effect.retry({
      schedule: Schedule.spaced(policy.retryDelay),
      times: policy.retries,
      while: isRetryable,
    }),
  );
}

function projectEndpointOutcome(id: string, failure: EndpointLocalFailure): EndpointOutcome {
  switch (failure._tag) {
    case 'AttemptTimedOut':
      return { _tag: 'EndpointTimedOut', id };
    case 'EndpointNotAllowed':
      return { _tag: 'EndpointNotAllowed', id };
    case 'EndpointRedirectRejected':
      return { _tag: 'EndpointRedirectRejected', id, status: failure.status };
    case 'EndpointRejected':
      return { _tag: 'EndpointRejected', id, status: failure.status };
    case 'ProbeTransportError':
      return { _tag: 'EndpointUnavailable', id, reason: 'transport' };
    case 'TransientProbeError':
      return { _tag: 'EndpointUnavailable', id, reason: 'service-unavailable' };
  }
}

export const checkEndpoints = Effect.fn('project-name/endpoint-checker.check')(function* (
  input: unknown,
  policyInput: unknown = defaultCheckPolicy,
) {
  const policy = yield* decodeCheckPolicy(policyInput);
  const probe = yield* EndpointProbe;
  // Every outcome takes its ID from the request that named the endpoint.
  const checkTarget = (target: EndpointTargetInput): Effect.Effect<EndpointOutcome> =>
    authorizeEndpoint(target, policy).pipe(
      Effect.flatMap((authorized) => checkEndpoint(probe, authorized, policy)),
      Effect.match({
        onFailure: (failure) => projectEndpointOutcome(target.id, failure),
        onSuccess: (status): EndpointOutcome => ({ _tag: 'EndpointHealthy', id: target.id, status }),
      }),
    );

  return yield* decodeCheckRequest(input).pipe(
    Effect.flatMap((request) => Effect.forEach(request.endpoints, checkTarget, { concurrency: policy.concurrency })),
    Effect.timeoutOrElse({
      duration: policy.totalDeadline,
      orElse: () => Effect.fail(new WorkflowDeadlineExceeded({ operation: 'endpoint-check' })),
    }),
  );
});
