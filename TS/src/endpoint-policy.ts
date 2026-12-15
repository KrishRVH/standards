import { Duration, Effect, Result, Schema } from 'effect';

import { EndpointListInput, InvalidCheckPolicy, maximumEndpoints } from './endpoint-contracts.js';

const maximumPolicyMilliseconds = 3_600_000;
const maximumRetries = 5;

const PolicyMilliseconds = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maximumPolicyMilliseconds }));
const RetryDelayMilliseconds = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maximumPolicyMilliseconds }));

const CheckPolicyInput = Schema.Struct({
  allowedOrigins: EndpointListInput.pipe(Schema.decodeTo(Schema.NonEmptyArray(Schema.String))),
  attemptTimeoutMilliseconds: PolicyMilliseconds,
  concurrency: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maximumEndpoints })),
  retries: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maximumRetries })),
  retryDelayMilliseconds: RetryDelayMilliseconds,
  totalDeadlineMilliseconds: PolicyMilliseconds,
});

type CheckPolicyInput = typeof CheckPolicyInput.Type;

export interface CheckedPolicy {
  readonly allowedOrigins: ReadonlySet<string>;
  readonly attemptTimeout: Duration.Duration;
  readonly concurrency: number;
  readonly retries: number;
  readonly retryDelay: Duration.Duration;
  readonly totalDeadline: Duration.Duration;
}

export const defaultCheckPolicy: CheckPolicyInput = {
  allowedOrigins: ['https://example.com'],
  attemptTimeoutMilliseconds: 2_000,
  concurrency: 4,
  retries: 2,
  retryDelayMilliseconds: 100,
  totalDeadlineMilliseconds: 7_000,
};

function normalizeAllowedOrigin(input: string): string | undefined {
  const url = URL.parse(input);
  if (url === null) {
    return undefined;
  }

  // The serialized URL preserves empty query and fragment delimiters that
  // the search and hash getters omit.
  return url.protocol === 'https:' && url.href === `${url.origin}/` ? url.origin : undefined;
}

// This is a total plain-TypeScript calculation. Effect begins when its result
// enters the typed failure channel below.
function normalizePolicy(input: CheckPolicyInput): Result.Result<CheckedPolicy, string> {
  const origins = new Set<string>();
  for (const inputOrigin of input.allowedOrigins) {
    const origin = normalizeAllowedOrigin(inputOrigin);
    if (origin === undefined) {
      return Result.fail('allowedOrigins must contain only HTTPS origin values without credentials');
    }

    origins.add(origin);
  }

  if (origins.size !== input.allowedOrigins.length) {
    return Result.fail('allowedOrigins must be unique after normalization');
  }

  return Result.succeed({
    allowedOrigins: origins,
    attemptTimeout: Duration.millis(input.attemptTimeoutMilliseconds),
    concurrency: input.concurrency,
    retries: input.retries,
    retryDelay: Duration.millis(input.retryDelayMilliseconds),
    totalDeadline: Duration.millis(input.totalDeadlineMilliseconds),
  });
}

const decodePolicyInput = Schema.decodeUnknownEffect(CheckPolicyInput, { onExcessProperty: 'error' });

export const decodeCheckPolicy = Effect.fn('project-name/endpoint-checker.decode-policy')(function* (input: unknown) {
  const decoded = yield* decodePolicyInput(input).pipe(
    Effect.mapError(
      () => new InvalidCheckPolicy({ reason: 'policy input does not match the bounded configuration schema' }),
    ),
  );
  const normalized = normalizePolicy(decoded);
  if (Result.isFailure(normalized)) {
    return yield* new InvalidCheckPolicy({ reason: normalized.failure });
  }

  return normalized.success;
});
