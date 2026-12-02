/**
 * Property tests for the policy trust boundary: origins normalize safely and
 * durations decode exactly. A property that finds a counterexample gets
 * pinned as a deterministic example test; random search finds the case, the
 * suite keeps it.
 */
import { expect, test } from 'bun:test';
import { Cause, Duration, Effect, Exit, Option } from 'effect';
import fc from 'fast-check';

import { decodeCheckPolicy, defaultCheckPolicy } from '../src/endpoint-policy.js';

test('valid bounded policies decode with exact durations and normalized unique origins', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        attemptTimeoutMilliseconds: fc.integer({ min: 1, max: 3_600_000 }),
        concurrency: fc.integer({ min: 1, max: 16 }),
        domains: fc.uniqueArray(fc.domain(), { minLength: 1, maxLength: 16 }),
        retries: fc.integer({ min: 0, max: 5 }),
        retryDelayMilliseconds: fc.integer({ min: 0, max: 3_600_000 }),
        totalDeadlineMilliseconds: fc.integer({ min: 1, max: 3_600_000 }),
        // Uppercase hosts prove URL normalization does real work: the policy
        // must store the canonical lowercase origin, not the raw input.
        uppercaseHosts: fc.boolean(),
      }),
      async (input) => {
        const policy = await Effect.runPromise(
          decodeCheckPolicy({
            allowedOrigins: input.domains.map(
              (domain) => `https://${input.uppercaseHosts ? domain.toUpperCase() : domain}`,
            ),
            attemptTimeoutMilliseconds: input.attemptTimeoutMilliseconds,
            concurrency: input.concurrency,
            retries: input.retries,
            retryDelayMilliseconds: input.retryDelayMilliseconds,
            totalDeadlineMilliseconds: input.totalDeadlineMilliseconds,
          }),
        );

        expect(Duration.toMillis(policy.attemptTimeout)).toBe(input.attemptTimeoutMilliseconds);
        expect(Duration.toMillis(policy.retryDelay)).toBe(input.retryDelayMilliseconds);
        expect(Duration.toMillis(policy.totalDeadline)).toBe(input.totalDeadlineMilliseconds);
        expect(policy.concurrency).toBe(input.concurrency);
        expect(policy.retries).toBe(input.retries);
        expect(policy.allowedOrigins.size).toBe(input.domains.length);
        for (const domain of input.domains) {
          expect(policy.allowedOrigins.has(`https://${domain}`)).toBe(true);
        }
      },
    ),
  );
});

test('origins with either credential half, paths, queries, or non-https schemes are rejected', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.domain(),
      fc.constantFrom('username', 'password', 'http', 'path', 'query'),
      async (domain, defect) => {
        const origin =
          defect === 'username'
            ? `https://user@${domain}`
            : defect === 'password'
              ? `https://:secret@${domain}`
              : defect === 'http'
                ? `http://${domain}`
                : defect === 'path'
                  ? `https://${domain}/health`
                  : `https://${domain}?probe=1`;
        const exit = await Effect.runPromiseExit(
          decodeCheckPolicy({ ...defaultCheckPolicy, allowedOrigins: [origin] }),
        );

        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          expect(Option.getOrThrow(Cause.findErrorOption(exit.cause))._tag).toBe('InvalidCheckPolicy');
        }
      },
    ),
  );
});
